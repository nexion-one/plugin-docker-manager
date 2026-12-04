// Docker Manager 2.0
//
// A web panel (ui/) for the local Docker daemon, plus the 1.0 commands.
// On a Nexion without web panels the toolbar button opens the 1.0
// terminal table instead.
//
// Nothing runs while no panel is open. With one or more open, a single
// `docker events` stream (polling every 10 s when it cannot run) keeps
// one shared container list fresh; each panel then has at most a log
// stream and a stats stream, for the container it shows, and every one
// of them stops when the panel closes.

"use strict";

var PANEL = "containers";
var POLL_MS = 10000;
var EVENT_DEBOUNCE_MS = 300;
var LOG_TAIL = 500;

// Small helpers
function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function isContainerID(s) {
  return typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(s);
}

// Runs docker, collects its output, and calls back once with
// `{ code, stdout, stderr }`. Never blocks the plugin.
function docker(args, done) {
  var out = "", err = "";
  var handle = nexion.process.start("docker", args, {
    onStdout: function (s) { out += s; },
    onStderr: function (s) { err += s; },
    onExit: function (code) { if (done) done({ code: code, stdout: out, stderr: err }); }
  });
  if (!handle && done) done({ code: -1, stdout: "", stderr: "Too many Docker commands running; try again." });
  return handle;
}

function exitOf(status) {
  var m = /^Exited \((-?\d+)\)/.exec(status || "");
  return m ? m[1] : "";
}

// Calls `fn` for each complete line of a stream, holding a partial one.
function lineSplitter(fn) {
  var rest = "";
  return function (chunk) {
    var text = rest + chunk;
    var lines = text.split("\n");
    rest = lines.pop();
    for (var i = 0; i < lines.length; i++) if (lines[i]) fn(lines[i]);
  };
}

function parseLabels(raw) {
  var labels = {};
  if (!raw) return labels;
  String(raw).split(",").forEach(function (pair) {
    var eq = pair.indexOf("=");
    if (eq > 0) labels[pair.slice(0, eq)] = pair.slice(eq + 1);
  });
  return labels;
}

// "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp, 9000/tcp" →
// [{ host: 8080, container: 80, proto: "tcp", ip: "0.0.0.0" }, { container: 9000, proto: "tcp" }]
function parsePorts(raw) {
  var seen = {}, ports = [];
  if (!raw) return ports;
  String(raw).split(",").forEach(function (chunk) {
    chunk = chunk.trim();
    if (!chunk) return;
    var m = chunk.match(/^(.*):(\d+)(?:-\d+)?->(\d+)(?:-\d+)?\/(\w+)$/);
    var port;
    if (m) {
      var ip = m[1].replace(/^\[|\]$/g, "");
      port = { ip: ip, host: Number(m[2]), container: Number(m[3]), proto: m[4] };
    } else {
      var p = chunk.match(/^(\d+)(?:-\d+)?\/(\w+)$/);
      if (!p) return;
      port = { container: Number(p[1]), proto: p[2] };
    }
    // Same mapping on IPv4 and IPv6: show it once.
    var key = (port.host || "") + ">" + port.container + "/" + port.proto;
    if (seen[key]) return;
    seen[key] = true;
    ports.push(port);
  });
  return ports;
}

function containerFromPs(row) {
  var labels = parseLabels(row.Labels);
  return {
    id: row.ID,
    name: row.Names,
    image: row.Image,
    state: row.State,
    status: row.Status,
    health: row.HealthStatus && row.HealthStatus !== "none" ? row.HealthStatus : null,
    created: row.CreatedAt,
    runningFor: row.RunningFor,
    ports: parsePorts(row.Ports),
    networks: row.Networks ? String(row.Networks).split(",") : [],
    compose: labels["com.docker.compose.project"] ? {
      project: labels["com.docker.compose.project"],
      service: labels["com.docker.compose.service"] || null,
      workingDir: labels["com.docker.compose.project.working_dir"] || null,
      configFiles: labels["com.docker.compose.project.config_files"] || null
    } : null
  };
}

// The shared container list
var service = {
  status: "idle",      // idle | loading | ready | missing | down
  error: null,
  containers: [],
  updatedAt: 0,
  events: null,        // the `docker events` handle while it runs
  pollTimer: null,
  debounceTimer: null,
  refreshing: false,
  refreshAgain: false,

  snapshot: function () {
    return { type: "list", status: this.status, error: this.error,
             containers: this.containers, updatedAt: this.updatedAt };
  },

  publish: function () {
    if (nexion.ui.broadcastWebPanel) nexion.ui.broadcastWebPanel(PANEL, this.snapshot());
  },

  // First panel opened: start watching.
  start: function () {
    if (this.status !== "idle") return;
    if (!nexion.process.which("docker")) {
      this.status = "missing";
      this.error = "The docker command was not found on this Mac.";
      this.publish();
      return;
    }
    this.status = "loading";
    this.refresh();
  },

  // Last panel closed: everything stops.
  stop: function () {
    if (this.events) { this.events.kill(); this.events = null; }
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    if (this.debounceTimer) { clearTimeout(this.debounceTimer); this.debounceTimer = null; }
    this.status = "idle";
    this.containers = [];
  },

  refresh: function () {
    var self = this;
    if (this.status === "idle" || this.status === "missing") return;
    if (this.refreshing) { this.refreshAgain = true; return; }
    this.refreshing = true;
    docker(["ps", "-a", "--no-trunc", "--format", "{{json .}}"], function (r) {
      self.refreshing = false;
      if (self.status === "idle") return; // stopped meanwhile
      if (r.code === 127) {
        // `env` could not find docker on the PATH.
        self.status = "missing";
        self.error = "The docker command was not found on this Mac.";
        self.containers = [];
        self.stopEvents();
      } else if (r.code !== 0) {
        self.status = "down";
        self.error = (r.stderr || "").trim().split("\n").pop() || "Docker is not running.";
        self.containers = [];
        self.stopEvents();
        self.ensurePolling();
      } else {
        var list = [];
        r.stdout.split("\n").forEach(function (line) {
          if (!line) return;
          try { list.push(containerFromPs(JSON.parse(line))); } catch (e) { /* a half line: skipped */ }
        });
        self.refreshing = true;
        self.addPolicies(list, function () {
          self.refreshing = false;
          if (self.status === "idle") return;
          self.status = "ready";
          self.error = null;
          self.containers = list;
          self.updatedAt = Date.now();
          self.ensureEvents();
          self.publish();
          if (self.refreshAgain) { self.refreshAgain = false; self.refresh(); }
        });
        return;
      }
      self.publish();
      if (self.refreshAgain) { self.refreshAgain = false; self.refresh(); }
    });
  },

  // Restart policy of containers that exited with an error, needed to
  // tell failing from stopped. One inspect per refresh, cached per
  // container and exit code.
  policies: {},
  addPolicies: function (list, done) {
    var self = this, missing = [], keep = {};
    list.forEach(function (c) {
      c.restartPolicy = null;
      var code = exitOf(c.status);
      if (c.state !== "exited" || !code || code === "0") return;
      var known = self.policies[c.id];
      if (known && known.code === code) { c.restartPolicy = known.policy; keep[c.id] = known; }
      else missing.push(c);
    });
    if (!missing.length) { self.policies = keep; done(); return; }
    docker(["inspect", "--type", "container", "--format", "{{.Id}} {{.HostConfig.RestartPolicy.Name}}"].concat(missing.map(function (c) { return c.id; })), function (r) {
      var found = {};
      (r.stdout || "").split("\n").forEach(function (line) {
        var parts = line.trim().split(" ");
        if (parts[0]) found[parts[0]] = parts[1] || "no";
      });
      missing.forEach(function (c) {
        if (!found[c.id]) return; // removed meanwhile: left unknown
        c.restartPolicy = found[c.id];
        keep[c.id] = { code: exitOf(c.status), policy: c.restartPolicy };
      });
      self.policies = keep;
      done();
    });
  },

  refreshSoon: function () {
    var self = this;
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(function () {
      self.debounceTimer = null;
      self.refresh();
    }, EVENT_DEBOUNCE_MS);
  },

  ensureEvents: function () {
    var self = this;
    if (this.events) return;
    var args = ["events", "--format", "{{json .}}", "--filter", "type=container"];
    // Only events that change the list (health check execs would
    // refresh it every few seconds).
    ["create", "start", "restart", "stop", "die", "kill", "pause", "unpause",
     "rename", "destroy", "health_status", "update"].forEach(function (e) {
      args.push("--filter", "event=" + e);
    });
    var handle = nexion.process.start("docker", args, {
      onStdout: lineSplitter(function (line) {
        // `docker update` may change a restart policy: look again.
        if (/"(?:Action|status)":"update"/.test(line)) {
          try { delete self.policies[JSON.parse(line).id]; } catch (e) { self.policies = {}; }
        }
        self.refreshSoon();
      }),
      onExit: function () {
        if (self.events !== handle) return;
        self.events = null;
        if (self.status !== "idle") { self.ensurePolling(); self.refreshSoon(); }
      }
    });
    if (handle) {
      this.events = handle;
      if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    } else {
      this.ensurePolling();
    }
  },

  stopEvents: function () {
    if (!this.events) return;
    var h = this.events;
    this.events = null;
    h.kill();
  },

  ensurePolling: function () {
    var self = this;
    if (this.pollTimer) return;
    this.pollTimer = setInterval(function () { self.refresh(); }, POLL_MS);
  }
};

// One open panel
var openPanels = 0;

function attach(panel) {
  var logs = null, logsID = null;
  var stats = null, statsID = null;

  function post(msg) { panel.postMessage(msg); }

  function stopLogs() { if (logs) { var h = logs; logs = null; h.kill(); } logsID = null; }
  function stopStats() { if (stats) { var h = stats; stats = null; h.kill(); } statsID = null; }

  function startLogs(id) {
    if (logsID === id && logs) return;
    stopLogs();
    logsID = id;
    var handle = nexion.process.start("docker", ["logs", "-f", "--tail", String(LOG_TAIL), id], {
      // A container logging in a loop: the page keeps 5000 lines anyway.
      bufferLimit: 64 * 1024,
      onStdout: function (s) { if (logs === handle) post({ type: "logs", id: id, stream: "out", text: s }); },
      onStderr: function (s) { if (logs === handle) post({ type: "logs", id: id, stream: "err", text: s }); },
      onExit: function (code) {
        if (logs !== handle) return;
        logs = null;
        post({ type: "logsEnded", id: id, code: code });
      }
    });
    if (!handle) { logsID = null; post({ type: "logsEnded", id: id, code: -1, error: "Too many Docker commands running." }); return; }
    logs = handle;
  }

  function startStats(id) {
    if (statsID === id && stats) return;
    stopStats();
    statsID = id;
    var handle = nexion.process.start("docker", ["stats", "--format", "{{json .}}", id], {
      // docker stats prefixes each refresh with a clear-screen escape.
      onStdout: lineSplitter(function (line) {
        if (stats !== handle) return;
        var at = line.indexOf("{"), end = line.lastIndexOf("}");
        if (at < 0 || end < at) return;
        try { post({ type: "stats", id: id, stats: JSON.parse(line.slice(at, end + 1)) }); } catch (e) { /* partial */ }
      }),
      onExit: function () { if (stats === handle) stats = null; }
    });
    if (handle) stats = handle; else statsID = null;
  }

  function inspect(id) {
    docker(["inspect", id], function (r) {
      if (r.code !== 0) { post({ type: "inspect", id: id, error: (r.stderr || "").trim() || "Inspect failed." }); return; }
      var data;
      try { data = JSON.parse(r.stdout)[0]; } catch (e) { post({ type: "inspect", id: id, error: "Unreadable inspect output." }); return; }
      var cfg = data.Config || {}, state = data.State || {}, host = data.HostConfig || {};
      post({
        type: "inspect", id: id,
        detail: {
          id: data.Id,
          name: (data.Name || "").replace(/^\//, ""),
          image: cfg.Image,
          command: [].concat(cfg.Entrypoint || [], cfg.Cmd || []).join(" "),
          workingDir: cfg.WorkingDir || "",
          created: data.Created,
          startedAt: state.StartedAt,
          finishedAt: state.FinishedAt,
          exitCode: state.ExitCode,
          restartPolicy: host.RestartPolicy ? host.RestartPolicy.Name : "",
          restartCount: data.RestartCount || 0,
          health: state.Health ? {
            status: state.Health.Status,
            failingStreak: state.Health.FailingStreak,
            last: (state.Health.Log || []).slice(-1).map(function (l) {
              return { exitCode: l.ExitCode, output: String(l.Output || "").slice(0, 2000), end: l.End };
            })[0] || null
          } : null,
          env: (cfg.Env || []).map(function (e) {
            var eq = e.indexOf("=");
            return eq < 0 ? { key: e, value: "" } : { key: e.slice(0, eq), value: e.slice(eq + 1) };
          }),
          mounts: (data.Mounts || []).map(function (m) {
            return { type: m.Type, source: m.Source || m.Name || "", destination: m.Destination, rw: m.RW };
          }),
          networks: Object.keys((data.NetworkSettings || {}).Networks || {}).map(function (name) {
            var n = data.NetworkSettings.Networks[name];
            return { name: name, ip: n.IPAddress || "", gateway: n.Gateway || "" };
          }),
          labels: cfg.Labels || {}
        }
      });
    });
  }

  function act(action, id, name) {
    var args = {
      start: ["start", id],
      stop: ["stop", id],
      restart: ["restart", id],
      pause: ["pause", id],
      unpause: ["unpause", id],
      remove: ["rm", "-f", id]
    }[action];
    if (!args) return;
    post({ type: "busy", id: id, action: action });
    docker(args, function (r) {
      post({ type: "actionResult", id: id, action: action, ok: r.code === 0,
             error: r.code === 0 ? null : ((r.stderr || "").trim() || action + " failed") });
      if (r.code !== 0) nexion.notifications.showWarning("Docker " + action + " " + (name || id) + ": " + (r.stderr || "").trim());
      service.refreshSoon();
    });
  }

  // The page names the project; where it lives comes from the containers'
  // own labels, never from the page.
  function compose(action, projectName) {
    var group = null;
    service.containers.some(function (c) {
      if (c.compose && c.compose.project === projectName && c.compose.workingDir) { group = c.compose; return true; }
      return false;
    });
    if (!group) return;
    var flags = action === "up" ? "up -d" : action === "down" ? "down" : action === "restart" ? "restart" : null;
    if (!flags) return;
    var files = "";
    if (group.configFiles) {
      String(group.configFiles).split(",").forEach(function (f) { if (f) files += " -f " + shellQuote(f); });
    }
    nexion.terminal.runInFloatingWindow(
      "cd " + shellQuote(group.workingDir) + " && docker compose -p " + shellQuote(group.project) + files + " " + flags,
      { title: "Compose " + action + ": " + group.project, width: 820, height: 480 }
    );
  }

  function shell(id, name) {
    nexion.terminal.runInFloatingWindow(
      "docker exec -it " + shellQuote(id) + " sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'",
      { title: "Shell: " + (name || id), width: 900, height: 560 }
    );
  }

  panel.onMessage(function (msg) {
    if (!msg || typeof msg.type !== "string") return;
    var id = msg.id;
    switch (msg.type) {
      case "pageError":
        console.error("panel: " + String(msg.message).slice(0, 500) + " at " + String(msg.where).slice(0, 200));
        break;
      case "hello":
        post(service.snapshot());
        break;
      case "refresh":
        if (service.status === "missing") { service.status = "idle"; service.start(); }
        else service.refresh();
        break;
      // The page shows a container's detail (or none): its stats run
      // only while it is shown.
      case "detail":
        if (msg.id === null || msg.id === undefined) { stopStats(); stopLogs(); break; }
        if (!isContainerID(id)) break;
        inspect(id);
        if (msg.running) startStats(id); else stopStats();
        break;
      case "logs":
        if (msg.on && isContainerID(id)) startLogs(id); else stopLogs();
        break;
      case "stats":
        if (msg.on && isContainerID(id)) startStats(id); else stopStats();
        break;
      case "action":
        if (isContainerID(id)) act(msg.action, id, msg.name);
        break;
      case "compose":
        compose(msg.action, msg.group && String(msg.group.project));
        break;
      case "shell":
        if (isContainerID(id)) shell(id, msg.name);
        break;
    }
  });

  panel.onClose(function () {
    stopLogs();
    stopStats();
    openPanels = Math.max(0, openPanels - 1);
    if (openPanels === 0) service.stop();
  });

  openPanels += 1;
  service.start();
  post(service.snapshot());
}

// The 1.0 terminal table (fallback and `docker.ps`)
var PS_SCRIPT = "docker-ps-ui.sh";

var PS_SCRIPT_BODY = [
  "#!/usr/bin/env bash",
  "set -u",
  "B=$'\\033[1m'; DIM=$'\\033[2m'; R=$'\\033[0m'",
  "CY=$'\\033[38;5;38m'; GRN=$'\\033[38;5;42m'; RED=$'\\033[38;5;203m'",
  "YLW=$'\\033[38;5;214m'; MAG=$'\\033[38;5;177m'; GRY=$'\\033[38;5;244m'; BLU=$'\\033[38;5;75m'",
  "cleanup() { tput cnorm 2>/dev/null || true; printf '\\033[0m\\n'; exit 0; }",
  "trap cleanup INT TERM EXIT",
  "tput civis 2>/dev/null || true",
  "while true; do",
  "  printf '\\033[H\\033[2J'",
  "  printf '%s%sDocker Containers%s  %s%s%s\\n\\n' \"$CY\" \"$B\" \"$R\" \"$DIM\" \"$(date '+%H:%M:%S')\" \"$R\"",
  "  if ! docker info >/dev/null 2>&1; then",
  "    printf '%s! Docker daemon is not running%s\\n' \"$RED\" \"$R\"",
  "  else",
  "    data=$(docker ps -a --format '{{.Names}}|{{.Status}}|{{.Ports}}' 2>/dev/null)",
  "    if [ -z \"$data\" ]; then printf '%sNo containers%s\\n' \"$DIM\" \"$R\"; fi",
  "    printf '%s  %-28s %-24s %s%s\\n' \"$B\" NAME STATUS PORTS \"$R\"",
  "    while IFS='|' read -r n s p; do",
  "      [ -z \"$n\" ] && continue",
  "      case \"$s\" in Up*) c=\"$GRN\";; Exited*) c=\"$RED\";; Created*|Restarting*) c=\"$YLW\";; Paused*) c=\"$MAG\";; *) c=\"$GRY\";; esac",
  "      printf '%s●%s %-28.28s %s%-24.24s%s %s%s%s\\n' \"$c\" \"$R\" \"$n\" \"$c\" \"$s\" \"$R\" \"$BLU\" \"${p:--}\" \"$R\"",
  "    done <<< \"$data\"",
  "  fi",
  "  printf '\\n%srefresh 10s - Ctrl+C to exit%s' \"$DIM\" \"$R\"",
  "  sleep 10",
  "done",
  ""
].join("\n");

function openTerminalTable() {
  nexion.data.writeFile(PS_SCRIPT, PS_SCRIPT_BODY);
  nexion.terminal.runInFloatingWindow('bash "' + nexion.data.path + "/" + PS_SCRIPT + '"', {
    title: "Docker Containers", width: 960, height: 560
  });
}

function pickContainer(runningOnly, message, title, then) {
  var args = runningOnly ? ["ps", "--format", "{{.Names}}\t{{.Status}}"] : ["ps", "-a", "--format", "{{.Names}}\t{{.Status}}"];
  var result = nexion.process.spawn("docker", args);
  if (result.exitCode !== 0 || !result.stdout.trim()) {
    nexion.notifications.showWarning(runningOnly ? "No running containers." : "No Docker containers found.");
    return;
  }
  var items = result.stdout.trim().split("\n").map(function (line) {
    var parts = line.split("\t");
    return { label: parts[0] + "  (" + (parts[1] || "") + ")", value: parts[0] };
  });
  nexion.notifications.showPicker({ message: message, items: items, title: title }, function (name) {
    if (name !== null) then(name);
  });
}

// Lifecycle
function activate() {
  var hasPanels = typeof nexion.ui.openWebPanel === "function";

  if (hasPanels) nexion.ui.onWebPanelOpen(PANEL, attach);

  nexion.commands.register("docker.open", function () {
    if (hasPanels) nexion.ui.openWebPanel(PANEL);
    else openTerminalTable();
  });
  nexion.commands.register("docker.openSidebar", function () {
    if (hasPanels) nexion.ui.openWebPanel(PANEL, { placement: "sidebar" });
    else openTerminalTable();
  });
  nexion.commands.register("docker.openWindow", function () {
    if (hasPanels) nexion.ui.openWebPanel(PANEL, { placement: "floating" });
    else openTerminalTable();
  });
  nexion.commands.register("docker.ps", openTerminalTable);

  ["start", "stop", "restart"].forEach(function (verb) {
    nexion.commands.register("docker." + verb, function () {
      pickContainer(verb !== "start", "Select a container to " + verb + ":", "Docker " + verb, function (name) {
        nexion.terminal.runInFloatingWindow("docker " + verb + " " + shellQuote(name), { title: "Docker " + verb + ": " + name });
      });
    });
  });

  nexion.commands.register("docker.logs", function () {
    pickContainer(true, "Select a container to follow logs:", "Docker Logs", function (name) {
      nexion.terminal.runInFloatingWindow("docker logs -f " + shellQuote(name), { title: "Docker Logs: " + name });
    });
  });

  // Compose says so itself when the project has no compose file.
  nexion.commands.register("docker.compose.up", function () {
    nexion.terminal.runInFloatingWindow("docker compose up -d", { title: "Docker Compose Up" });
  });

  nexion.commands.register("docker.compose.down", function () {
    nexion.terminal.runInFloatingWindow("docker compose down", { title: "Docker Compose Down" });
  });
}

function deactivate() {
  // The app kills every process the plugin started; this only drops the
  // timers and the shared state.
  service.stop();
  openPanels = 0;
}
