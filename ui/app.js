// Docker Manager panel. Talks only to main.js through window.nexion;
// every value from Docker is put on the page as text, never as markup.
(function () {
  "use strict";

  var MAX_LOG_LINES = 5000;
  var SPARK_SAMPLES = 60;
  var NARROW = 560;
  var nx = window.nexion;
  var L = window.DMLogic;

  // A failure in the page lands in the plugin's log (Settings, Plugins).
  window.addEventListener("error", function (e) {
    nx.postMessage({ type: "pageError", message: String(e.message || e.error || "error"), where: (e.filename || "") + ":" + (e.lineno || 0) });
  });

  // State
  var saved = nx.getState() || {};
  var ui = {
    filter: typeof saved.filter === "string" ? saved.filter : "",
    chip: ["running", "failing", "stopped"].indexOf(saved.chip) >= 0 ? saved.chip : "all",
    selected: typeof saved.selected === "string" ? saved.selected : null,
    tab: ["logs", "details", "env"].indexOf(saved.tab) >= 0 ? saved.tab : null,
    logSearch: "",
    matchOnly: false,
    follow: true,
    envFilter: "",
    envAll: false
  };
  var data = { status: "loading", error: null, containers: [] };
  var detail = null;           // inspect result of the selected container
  var detailError = null;
  var stats = null;            // last stats of the selected container
  var history = { cpu: [], mem: [] };
  var busy = {};               // id → action in flight
  var confirming = null;       // { id }
  var menuOpen = false;
  var revealed = {};           // env key → shown
  var logs = { id: null, lines: [], ended: false, partial: { out: "", err: "" }, hits: 0 };
  var logsWanted = null;       // id whose log stream main.js runs

  function saveState() {
    nx.setState({ filter: ui.filter, chip: ui.chip, selected: ui.selected, tab: ui.tab });
  }

  // DOM helpers
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === "text") node.textContent = v;
      else if (k === "class") node.className = v;
      else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(node, c); }); return; }
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function $(id) { return document.getElementById(id); }

  // Icons
  var SVG = "http://www.w3.org/2000/svg";
  var ICONS = {
    search: "M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9zM10.4 10.4L14 14",
    refresh: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.6 2.2v2.9h-2.9",
    play: "F:M5 3.2v9.6c0 .4.4.6.7.4l7.2-4.8c.3-.2.3-.6 0-.8L5.7 2.8c-.3-.2-.7 0-.7.4z",
    stop: "F:M4.5 3.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z",
    terminal: "M2.5 3.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM4.5 6.5L6.5 8l-2 1.5M8 10h3",
    more: "F:M3.5 6.6a1.4 1.4 0 1 1 0 2.8a1.4 1.4 0 0 1 0-2.8zM8 6.6a1.4 1.4 0 1 1 0 2.8a1.4 1.4 0 0 1 0-2.8zM12.5 6.6a1.4 1.4 0 1 1 0 2.8a1.4 1.4 0 0 1 0-2.8z",
    close: "M4 4l8 8M12 4l-8 8",
    back: "M10 3.5L5.5 8l4.5 4.5",
    copy: "M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zM3.5 10.5h-.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5",
    check: "M3.5 8.5l3 3 6-7",
    eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 1 0 4a2 2 0 0 1 0-4z",
    eyeOff: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 1 0 4a2 2 0 0 1 0-4zM2.5 2.5l11 11",
    up: "M8 13V3.5M4.5 7L8 3.5 11.5 7",
    down: "M8 3v9.5M4.5 9L8 12.5 11.5 9",
    chevUp: "M4 10l4-4 4 4",
    chevDown: "M4 6l4 4 4-4",
    trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5",
    external: "M9.5 2.5h4v4M13.5 2.5L8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3",
    follow: "M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3.5 13.5h9",
    alert: "M8 2.5l6 10.5H2zM8 6.5v3M8 11.3v.2"
  };

  function icon(name) {
    var d = ICONS[name] || "", filled = d.slice(0, 2) === "F:";
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "ico");
    var path = document.createElementNS(SVG, "path");
    path.setAttribute("d", filled ? d.slice(2) : d);
    if (filled) { path.setAttribute("fill", "currentColor"); }
    else {
      path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.5"); path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round");
    }
    svg.appendChild(path);
    return svg;
  }

  function iconButton(name, title, onclick, extra) {
    var b = el("button", { class: "icon-btn" + (extra ? " " + extra : ""), title: title, "aria-label": title, onclick: onclick });
    b.appendChild(icon(name));
    return b;
  }

  function disable(button, off) { button.disabled = !!off; return button; }

  function spark(width, height) {
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("class", "spark");
    svg.setAttribute("aria-hidden", "true");
    var line = document.createElementNS(SVG, "polyline");
    line.setAttribute("fill", "none");
    svg.appendChild(line);
    return svg;
  }
  function setSpark(svg, samples) {
    if (!svg) return;
    var w = parseFloat(svg.getAttribute("width")), h = parseFloat(svg.getAttribute("height"));
    svg.firstChild.setAttribute("points", L.sparkPoints(samples, w, h - 2).replace(/(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/g, function (_, x, y) {
      return x + "," + (parseFloat(y) + 1);
    }));
  }

  // Containers
  function isNarrow() { return window.innerWidth < NARROW; }
  function isRunning(c) { return c.state === "running" || c.state === "restarting" || c.state === "paused"; }
  function failing(c) { return L.failure(c) !== null; }

  // Counter a container belongs to.
  function bucket(c) {
    if (failing(c)) return "failing";
    return c.state === "running" || c.state === "paused" ? "running" : "stopped";
  }

  function dotClass(c) {
    if (busy[c.id]) return "dot busy";
    if (failing(c)) return "dot err";
    if (c.state === "running") return c.health === "starting" ? "dot warn" : "dot ok";
    if (c.state === "paused" || c.state === "restarting" || c.state === "created") return "dot warn";
    return "dot off";
  }

  function stateText(c) {
    return c.state + (c.health ? ", " + c.health : "");
  }

  function publishedPorts(c) { return c.ports.filter(function (p) { return p.host; }); }

  function isLocal(p) {
    return !p.ip || p.ip === "0.0.0.0" || p.ip === "::" || p.ip === "127.0.0.1" || p.ip === "::1";
  }

  function portPill(p, full) {
    if (!p.host) return el("span", { class: "pill internal", text: p.container + "/" + p.proto });
    var label = ":" + p.host + (full && p.host !== p.container ? " → " + p.container : "");
    if (!isLocal(p) || p.proto !== "tcp") return el("span", { class: "pill", text: (p.ip && !isLocal(p) ? p.ip : "") + label });
    return el("a", { class: "pill", href: "http://localhost:" + p.host + "/", title: "Open http://localhost:" + p.host,
      text: label, onclick: function (e) { e.stopPropagation(); } });
  }

  // List
  function matchesText(c) {
    var q = ui.filter.trim().toLowerCase();
    if (!q) return true;
    var hay = [c.name, c.image, c.id.slice(0, 12), c.status, c.compose ? c.compose.project + " " + (c.compose.service || "") : ""]
      .concat(c.ports.map(function (p) { return String(p.host || "") + " " + p.container; })).join(" ").toLowerCase();
    return q.split(/\s+/).every(function (word) { return hay.indexOf(word) >= 0; });
  }

  function matches(c) {
    if (ui.chip !== "all" && bucket(c) !== ui.chip) return false;
    return matchesText(c);
  }

  function isHere(group) {
    var root = nx.context && nx.context.projectRoot;
    if (!root || !group.workingDir || nx.context.isRemote) return false;
    var dir = group.workingDir.replace(/\/+$/, ""), r = root.replace(/\/+$/, "");
    return dir === r || dir.indexOf(r + "/") === 0;
  }

  // Compose projects of this project first, then the other projects,
  // then loose containers. Totals count every container of the group,
  // shown or not.
  function groups(list) {
    var byProject = {}, order = [], loose = [];
    data.containers.forEach(function (c) {
      if (!c.compose) return;
      var key = c.compose.project;
      if (!byProject[key]) {
        byProject[key] = { project: key, workingDir: c.compose.workingDir, configFiles: c.compose.configFiles, items: [], total: 0, up: 0 };
        order.push(key);
      }
      byProject[key].total++;
      if (c.state === "running") byProject[key].up++;
    });
    list.forEach(function (c) {
      if (!c.compose) loose.push(c);
      else byProject[c.compose.project].items.push(c);
    });
    var gs = order.map(function (k) { var g = byProject[k]; g.here = isHere(g); return g; })
      .filter(function (g) { return g.items.length; });
    gs.sort(function (a, b) { return (b.here - a.here) || a.project.localeCompare(b.project); });
    if (loose.length) gs.push({ project: null, items: loose });
    gs.forEach(function (g) {
      g.items.sort(function (a, b) { return (isRunning(b) - isRunning(a)) || L.serviceName(a).localeCompare(L.serviceName(b)); });
    });
    return gs;
  }

  function renderCounts() {
    var n = { running: 0, failing: 0, stopped: 0 };
    data.containers.forEach(function (c) { n[bucket(c)]++; });
    var ready = data.status === "ready";
    ["running", "failing", "stopped"].forEach(function (k) {
      document.querySelector('[data-count="' + k + '"]').textContent = ready ? String(n[k]) : "–";
    });
    Array.prototype.forEach.call(document.querySelectorAll(".counter"), function (b) {
      var k = b.getAttribute("data-state");
      b.classList.toggle("active", ui.chip === k);
      b.classList.toggle("alert", k === "failing" && n.failing > 0);
      b.setAttribute("aria-pressed", ui.chip === k ? "true" : "false");
    });
  }

  function emptyState(title, text, withRetry) {
    return el("div", { class: "empty" },
      el("strong", { text: title }),
      text ? el("div", { class: "muted", text: text }) : null,
      withRetry ? el("button", { class: "btn", text: "Retry", onclick: function () { nx.postMessage({ type: "refresh" }); } }) : null);
  }

  function renderList() {
    var list = $("list");
    renderCounts();
    clear(list);
    if (data.status === "loading" || data.status === "idle") { list.appendChild(emptyState("Loading containers…")); return; }
    if (data.status === "missing") { list.appendChild(emptyState("Docker is not installed", data.error, true)); return; }
    if (data.status === "down") { list.appendChild(emptyState("Docker is not running", data.error || "Start Docker Desktop or the daemon, then retry.", true)); return; }
    if (!data.containers.length) { list.appendChild(emptyState("No containers", "Containers you create show up here.")); return; }

    var shown = data.containers.filter(matches);
    if (!shown.length) {
      list.appendChild(emptyState("Nothing matches", ui.chip !== "all" ? "Showing " + ui.chip + " containers only." : "Try another filter."));
      return;
    }

    var frag = document.createDocumentFragment();
    var broken = shown.filter(failing);
    if (broken.length) {
      frag.appendChild(el("div", { class: "group-head attention" }, icon("alert"), el("span", { class: "g-name", text: "Needs attention" })));
      var box = el("div", { class: "attention-box" });
      broken.forEach(function (c) { box.appendChild(attentionRow(c)); });
      frag.appendChild(box);
    }
    groups(shown.filter(function (c) { return !failing(c); })).forEach(function (g) {
      frag.appendChild(groupHeader(g));
      var ul = el("div", { class: "rows" });
      g.items.forEach(function (c) { ul.appendChild(row(c)); });
      frag.appendChild(ul);
    });
    list.appendChild(frag);
  }

  function groupHeader(g) {
    if (!g.project) return el("div", { class: "group-head" }, el("span", { class: "g-name", text: "Other containers" }));
    var head = el("div", { class: "group-head" },
      g.here ? el("span", { class: "here", title: "This project" }) : null,
      el("span", { class: "g-name nx-ellipsis", text: g.project, title: g.workingDir || g.project }),
      el("span", { class: "g-count", text: g.up + "/" + g.total }));
    if (g.workingDir) {
      var group = { project: g.project, workingDir: g.workingDir, configFiles: g.configFiles };
      head.appendChild(el("span", { class: "g-actions" },
        iconButton("up", "Compose up: start " + g.project, function (e) { e.stopPropagation(); nx.postMessage({ type: "compose", action: "up", group: group }); }),
        iconButton("down", "Compose down: stop and remove " + g.project, function (e) { e.stopPropagation(); nx.postMessage({ type: "compose", action: "down", group: group }); })));
    }
    return head;
  }

  function rowAttrs(c, extra) {
    return {
      class: "c-row" + (extra ? " " + extra : "") + (c.id === ui.selected ? " selected" : "") + (isRunning(c) ? "" : " stopped"),
      role: "option", "aria-selected": c.id === ui.selected ? "true" : "false",
      "data-id": c.id,
      title: c.name + " · " + c.image + " · " + c.status,
      onclick: function () { select(c.id); }
    };
  }

  function row(c) {
    var port = publishedPorts(c)[0];
    return el("div", rowAttrs(c),
      el("span", { class: dotClass(c), title: stateText(c) }),
      el("span", { class: "c-name", text: L.serviceName(c) }),
      port ? portPill(port, false) : null);
  }

  function attentionRow(c) {
    var label = c.compose ? c.compose.project + " · " + L.serviceName(c) : c.name;
    var fix = c.state === "running" ? "restart" : c.state === "restarting" ? "stop" : "start";
    return el("div", rowAttrs(c, "attention-row"),
      el("span", { class: dotClass(c) }),
      el("div", { class: "c-main" },
        el("span", { class: "c-name", text: label }),
        el("span", { class: "c-why", text: L.failure(c) })),
      el("button", { class: "btn small", text: fix.charAt(0).toUpperCase() + fix.slice(1), disabled: !!busy[c.id],
        onclick: function (e) { e.stopPropagation(); nx.postMessage({ type: "action", action: fix, id: c.id, name: c.name }); } }));
  }

  // Selection
  function selectedContainer() {
    for (var i = 0; i < data.containers.length; i++) if (data.containers[i].id === ui.selected) return data.containers[i];
    return null;
  }

  function defaultTab(c) { return c && c.state === "running" ? "logs" : "details"; }

  var detailTimer = null;

  // Arrow keys debounce the detail request: a held key would spawn
  // docker ~30 times a second.
  function select(id, fromKeys) {
    if (ui.selected === id && detail) { if (isNarrow()) render(); return; }
    ui.selected = id;
    ui.tab = defaultTab(selectedContainer());
    detail = null; detailError = null; stats = null; history = { cpu: [], mem: [] };
    confirming = null; menuOpen = false; revealed = {}; ui.envFilter = ""; ui.envAll = false; envWrap = null;
    resetLogs(id);
    saveState();
    render();
    clearTimeout(detailTimer);
    if (fromKeys) detailTimer = setTimeout(requestDetail, 150);
    else requestDetail();
  }

  function closeDetail() {
    ui.selected = null;
    detail = null; stats = null; confirming = null; menuOpen = false; envWrap = null;
    resetLogs(null);
    saveState();
    nx.postMessage({ type: "detail", id: null });
    render();
  }

  function requestDetail() {
    var c = selectedContainer();
    if (!c) return;
    if (!ui.tab) ui.tab = defaultTab(c);
    nx.postMessage({ type: "detail", id: c.id, running: c.state === "running" });
    syncLogs();
  }

  // The log stream runs only while the Logs tab is on screen.
  function syncLogs() {
    var c = selectedContainer();
    var want = c && ui.tab === "logs" ? c.id : null;
    if (want === logsWanted) return;
    if (want) {
      // docker logs starts with the tail again: reset the view to avoid
      // duplicates.
      freshLogs(want);
      if (document.querySelector(".logs")) renderDetail();
      logsWanted = want;
      nx.postMessage({ type: "logs", id: want, on: true });
    } else {
      logsWanted = null;
      nx.postMessage({ type: "logs", on: false });
    }
  }

  function freshLogs(id) {
    logs = { id: id, lines: [], ended: false, partial: { out: "", err: "" }, hits: 0 };
    logWrap = null; logBox = null; current = -1;
  }

  // A new selection (or none): the old stream stops.
  function resetLogs(id) {
    if (logsWanted) nx.postMessage({ type: "logs", on: false });
    logsWanted = null;
    freshLogs(id);
  }

  function act(action) {
    var c = selectedContainer();
    if (!c) return;
    nx.postMessage({ type: "action", action: action, id: c.id, name: c.name });
  }

  function setTab(t) {
    ui.tab = t;
    saveState();
    renderDetail();
    syncLogs();
  }

  // Detail
  var live = {};   // nodes the stats stream updates in place

  function renderDetail() {
    var pane = $("detail");
    var c = selectedContainer();
    $("split").classList.toggle("has-detail", !!c);
    var keep = remember(pane);
    clear(pane);
    live = {};
    if (!c) { menuOpen = false; confirming = null; return; }
    if (!ui.tab) ui.tab = defaultTab(c);

    pane.appendChild(header(c));
    if (confirming && confirming.id === c.id) pane.appendChild(confirmBar(c));
    if (c.state === "running") pane.appendChild(liveRow(c));

    var envCount = detail && detail.env ? detail.env.length : null;
    pane.appendChild(el("div", { class: "tabs", role: "tablist" },
      [["logs", "Logs"], ["details", "Details"], ["env", "Environment"]].map(function (t) {
        return el("button", { class: "tab" + (ui.tab === t[0] ? " active" : ""), role: "tab", "aria-selected": ui.tab === t[0] ? "true" : "false",
          onclick: function () { setTab(t[0]); } },
          t[1], t[0] === "env" && envCount !== null ? el("span", { class: "tab-count", text: String(envCount) }) : null);
      })));

    var body = el("div", { class: "tab-body" });
    if (ui.tab === "logs") {
      var fresh = !logWrap;
      if (fresh) logWrap = logsView();
      body.appendChild(logWrap);
      pane.appendChild(body);
      if (fresh) renderLogLines();
    } else if (ui.tab === "details") {
      body.appendChild(detailsView(c));
      pane.appendChild(body);
    } else {
      body.appendChild(envView());
      pane.appendChild(body);
    }
    restore(pane, keep);
  }

  // Keep focus, caret and scroll position across a redraw.
  function remember(pane) {
    var a = document.activeElement, scroller = pane.querySelector(".log, .sheet, .env-rows");
    return {
      id: a && pane.contains(a) && a.id ? a.id : null,
      start: a && a.selectionStart, end: a && a.selectionEnd,
      cls: scroller ? scroller.className : null, top: scroller ? scroller.scrollTop : 0
    };
  }
  function restore(pane, keep) {
    var scroller = pane.querySelector(".log, .sheet, .env-rows");
    if (scroller && scroller.className === keep.cls) {
      if (scroller === logBox && ui.follow) scroller.scrollTop = scroller.scrollHeight;
      else scroller.scrollTop = keep.top;
    }
    if (keep.id) {
      var f = $(keep.id);
      if (f) { f.focus(); try { f.setSelectionRange(keep.start, keep.end); } catch (e) { /* not a text field */ } }
    }
  }

  function header(c) {
    var running = c.state === "running";
    var b = !!busy[c.id];
    var sub = [c.compose ? c.compose.project : null, c.compose ? c.name : c.image, c.status.toLowerCase()]
      .filter(Boolean).join(" · ");
    var main = running
      ? el("button", { class: "btn", disabled: b, onclick: function () { act("stop"); } }, icon("stop"), "Stop")
      : el("button", { class: "btn primary", disabled: b, onclick: function () { act(c.state === "paused" ? "unpause" : "start"); } },
          icon("play"), c.state === "paused" ? "Resume" : "Start");
    var more = iconButton("more", "More", function (e) { e.stopPropagation(); menuOpen = !menuOpen; renderDetail(); }, menuOpen ? "on" : null);
    var head = el("div", { class: "d-head" },
      iconButton("back", "Back to the list", closeDetail, "back"),
      el("div", { class: "d-title" },
        el("h1", { class: "nx-selectable", text: L.serviceName(c), title: c.name }),
        el("div", { class: "d-sub nx-ellipsis", text: sub, title: sub })),
      b ? el("span", { class: "busy-label" }, el("span", { class: "dot busy" }), busy[c.id] + "…") : null,
      el("div", { class: "d-actions" },
        main,
        disable(iconButton("refresh", "Restart", function () { act("restart"); }), b),
        running ? iconButton("terminal", "Open a shell in the container", function () { nx.postMessage({ type: "shell", id: c.id, name: c.name }); }) : null,
        el("span", { class: "menu-anchor" }, more, menuOpen ? menu(c) : null),
        iconButton("close", "Close", closeDetail, "wide-only")));
    return head;
  }

  function menu(c) {
    function item(label, name, fn, cls) {
      return el("button", { class: "menu-item" + (cls ? " " + cls : ""), role: "menuitem",
        onclick: function (e) { e.stopPropagation(); menuOpen = false; fn(); } }, icon(name), label);
    }
    return el("div", { class: "menu", role: "menu" },
      item("Copy ID", "copy", function () { copyText(c.id); renderDetail(); }),
      item("Copy name", "copy", function () { copyText(c.name); renderDetail(); }),
      el("div", { class: "menu-sep" }),
      item("Remove…", "trash", function () { confirming = { id: c.id }; renderDetail(); }, "danger"));
  }

  function confirmBar(c) {
    var running = c.state === "running";
    return el("div", { class: "confirm" },
      el("span", { text: "Remove " + c.name + (running ? "? It is running and will be stopped." : "?") }),
      el("span", { class: "spacer" }),
      el("button", { class: "btn", text: "Cancel", onclick: function () { confirming = null; renderDetail(); } }),
      el("button", { class: "btn danger", text: "Remove", onclick: function () {
        confirming = null;
        nx.postMessage({ type: "action", action: "remove", id: c.id, name: c.name });
        renderDetail();
      } }));
  }

  function liveRow(c) {
    var cpu = el("div", { class: "metric" }, el("span", { class: "m-label", text: "CPU" }));
    live.cpu = el("span", { class: "m-value", text: stats ? fmtPercent(stats.CPUPerc) : "–" });
    live.cpuSpark = spark(84, 18);
    cpu.appendChild(live.cpu); cpu.appendChild(live.cpuSpark);
    var mem = el("div", { class: "metric" }, el("span", { class: "m-label", text: "Memory" }));
    live.mem = el("span", { class: "m-value", text: stats ? fmtMem(stats.MemUsage) : "–", title: stats ? stats.MemUsage : null });
    live.memSpark = spark(84, 18);
    mem.appendChild(live.mem); mem.appendChild(live.memSpark);
    setSpark(live.cpuSpark, history.cpu);
    setSpark(live.memSpark, history.mem);
    var ports = publishedPorts(c);
    return el("div", { class: "live" }, cpu, mem,
      ports.length ? el("div", { class: "metric ports" }, el("span", { class: "m-label", text: ports.length > 1 ? "Ports" : "Port" }),
        el("div", { class: "pills" }, ports.map(function (p) { return portPill(p, true); }))) : null);
  }

  function fmtPercent(s) {
    var n = parseFloat(s);
    if (isNaN(n)) return s || "–";
    return (n < 10 ? n.toFixed(1) : String(Math.round(n))) + "%";
  }

  // "36.66MiB / 15.66GiB" → "37 MB".
  function fmtMem(s) {
    var m = /^\s*([\d.]+)\s*([KMGT]?i?B)/i.exec(s || "");
    if (!m) return s || "–";
    var n = parseFloat(m[1]), unit = m[2].replace("i", "").toUpperCase();
    return (n < 10 ? n.toFixed(1) : String(Math.round(n))) + " " + unit;
  }

  // Details tab
  function section(title, content) {
    return el("div", { class: "sec" }, el("h3", { text: title }), content);
  }

  function kv(pairs) {
    var dl = el("dl", { class: "kv" });
    pairs.forEach(function (p) {
      if (p[1] === null || p[1] === undefined || p[1] === "") return;
      dl.appendChild(el("dt", { text: p[0] }));
      dl.appendChild(el("dd", { class: p[2] || null }, p[1]));
    });
    return dl;
  }

  function when(iso) {
    var day = L.dayTime(iso), rel = L.relTime(iso);
    if (!day) return null;
    return [day, el("span", { class: "muted", text: " · " + rel })];
  }

  function copyable(text, shown) {
    var btn = iconButton("copy", "Copy", function (e) {
      e.stopPropagation();
      copyText(text);
      clear(btn); btn.appendChild(icon("check")); btn.classList.add("done");
      setTimeout(function () { if (btn.isConnected) { clear(btn); btn.appendChild(icon("copy")); btn.classList.remove("done"); } }, 1200);
    }, "inline");
    return [el("span", { class: "mono nx-selectable", text: shown || text }), btn];
  }

  function homeShort(path) { return String(path || "").replace(/^\/Users\/[^\/]+(?=\/|$)/, "~"); }

  function detailsView(c) {
    var wrap = el("div", { class: "nx-scroll sheet" });
    if (detailError) { wrap.appendChild(el("div", { class: "muted pad", text: detailError })); return wrap; }
    if (!detail) { wrap.appendChild(el("div", { class: "muted pad", text: "Loading…" })); return wrap; }
    var d = detail;
    var running = c.state === "running";
    var health = null;
    if (d.health) {
      var hs = d.health.status;
      health = [el("span", { class: "badge " + (hs === "healthy" ? "ok" : hs === "starting" ? "warn" : "err"), text: hs }),
        d.health.last && d.health.last.end ? el("span", { class: "muted", text: " checked " + (L.relTime(d.health.last.end) || "") }) : null,
        d.health.failingStreak ? el("span", { class: "muted", text: " · " + d.health.failingStreak + " failing in a row" }) : null];
    }
    wrap.appendChild(section("Container", kv([
      ["Image", d.image, "nx-selectable"],
      ["ID", d.id ? copyable(d.id, d.id.slice(0, 12)) : null, "row-inline"],
      ["Command", d.command, "mono nx-selectable"],
      [running ? "Started" : "Finished", when(running ? d.startedAt : d.finishedAt)],
      ["Exit code", c.state === "exited" ? String(d.exitCode) : null, "mono"],
      ["Restart", d.restartPolicy ? d.restartPolicy + (d.restartCount ? " · restarted " + d.restartCount + " times" : "") : null],
      ["Health", health],
      ["Compose", c.compose ? c.compose.project + (c.compose.service ? " / " + c.compose.service : "") : null],
      ["Workdir", d.workingDir, "mono nx-selectable"]
    ])));
    if (d.health && d.health.status !== "healthy" && d.health.last && d.health.last.output) {
      wrap.appendChild(section("Last health check", el("pre", { class: "health-out", text: d.health.last.output })));
    }

    if (c.ports.length) {
      var ports = el("div", { class: "port-list" });
      c.ports.forEach(function (p) {
        ports.appendChild(el("div", { class: "port-row" }, portPill(p, false),
          el("span", { class: "muted", text: p.host ? "→ " + p.container + "/" + p.proto + (p.ip && !isLocal(p) ? " on " + p.ip : "") : "not published" })));
      });
      wrap.appendChild(section("Ports", ports));
    }

    if (d.mounts.length) {
      var mounts = el("div", { class: "mounts" });
      d.mounts.forEach(function (m) {
        mounts.appendChild(el("div", { class: "mount" },
          el("span", { class: "mono nx-selectable", text: m.destination }),
          el("span", { class: "tag", text: m.type + (m.rw ? "" : ", read-only") }),
          el("span", { class: "mono muted nx-selectable from", text: "← " + homeShort(m.source) })));
      });
      wrap.appendChild(section("Mounts", mounts));
    }

    if (d.networks.length) {
      wrap.appendChild(section("Networks", kv(d.networks.map(function (n) { return [n.name, n.ip || "no address", "mono nx-selectable"]; }))));
    }

    if (running) {
      live.net = el("span", { class: "mono", text: stats ? stats.NetIO : "–" });
      live.disk = el("span", { class: "mono", text: stats ? stats.BlockIO : "–" });
      live.pids = el("span", { class: "mono", text: stats ? stats.PIDs : "–" });
      wrap.appendChild(section("Activity", kv([["Network", live.net], ["Disk", live.disk], ["Processes", live.pids]])));
    }
    return wrap;
  }

  // Environment tab
  var envWrap = null, envList = null;

  function envView() {
    if (!detail) return el("div", { class: "muted pad", text: detailError || "Loading…" });
    if (!detail.env.length) return el("div", { class: "empty" }, el("strong", { text: "No variables" }));
    if (envWrap) { renderEnvRows(); return envWrap; }
    envWrap = el("div", { class: "env" });
    var toggle = el("button", { class: "toggle" + (ui.envAll ? " on" : ""), "aria-pressed": ui.envAll ? "true" : "false",
      onclick: function () { ui.envAll = !ui.envAll; revealed = {}; toggle.classList.toggle("on", ui.envAll); toggle.setAttribute("aria-pressed", String(ui.envAll)); renderEnvRows(); } },
      icon("eye"), "Show values");
    envWrap.appendChild(el("div", { class: "toolbar" },
      el("label", { class: "field grow" }, el("span", { class: "field-icon" }, icon("search")),
        el("input", { id: "env-filter", type: "search", placeholder: "Filter variables", value: ui.envFilter, spellcheck: "false",
          oninput: function (e) { ui.envFilter = e.target.value; renderEnvRows(); } })),
      toggle));
    envList = el("div", { class: "nx-scroll env-rows" });
    envWrap.appendChild(envList);
    renderEnvRows();
    return envWrap;
  }

  function renderEnvRows() {
    if (!envList || !detail) return;
    clear(envList);
    var q = ui.envFilter.trim().toLowerCase();
    var shown = detail.env.filter(function (e) {
      return !q || e.key.toLowerCase().indexOf(q) >= 0 || e.value.toLowerCase().indexOf(q) >= 0;
    });
    if (!shown.length) { envList.appendChild(el("div", { class: "muted pad", text: "No variable matches." })); return; }
    var frag = document.createDocumentFragment();
    shown.forEach(function (e) { frag.appendChild(envRow(e)); });
    envList.appendChild(frag);
  }

  function envRow(e) {
    var secret = L.isSecretKey(e.key);
    var url = L.maskURLPassword(e.value);
    var shown = ui.envAll ? revealed[e.key] !== false : revealed[e.key] === true;
    var hidden = (secret || url.masked) && !shown;
    var value;
    if (!hidden) value = el("span", { class: "v nx-selectable", text: e.value || " ", title: e.value.length > 60 ? e.value : null });
    else if (secret) value = el("span", { class: "v masked", text: "••••••••" });
    else value = el("span", { class: "v", text: url.text });
    var actions = el("span", { class: "env-actions" });
    if (secret || url.masked) {
      actions.appendChild(iconButton(hidden ? "eye" : "eyeOff", hidden ? "Show value" : "Hide value", function () {
        revealed[e.key] = hidden; renderEnvRows();
      }, "inline"));
    }
    actions.appendChild(copyable(e.value)[1]);
    return el("div", { class: "env-row" },
      el("span", { class: "k-cell" }, el("span", { class: "k nx-selectable", text: e.key, title: e.key }),
        secret ? el("span", { class: "secret", text: "secret" }) : null),
      value, actions);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); });
    } else legacyCopy(text);
  }
  function legacyCopy(text) {
    var ta = el("textarea", { class: "offscreen" });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* nothing more to try */ }
    document.body.removeChild(ta);
  }

  // Logs tab
  var logRetried = false;
  var logBox = null, logWrap = null, logSearchTimer = null, countNode = null, followBtn = null, current = -1;

  function logsView() {
    var wrap = el("div", { class: "logs" });
    countNode = el("span", { class: "count" });
    followBtn = el("button", { class: "toggle" + (ui.follow ? " on" : ""), title: "Keep showing the newest lines",
      onclick: function () { setFollow(true); logBox.scrollTop = logBox.scrollHeight; } }, icon("follow"), "Follow");
    var onlyBtn = el("button", { class: "toggle" + (ui.matchOnly ? " on" : ""), title: "Hide the lines that do not match",
      onclick: function () {
        ui.matchOnly = !ui.matchOnly;
        onlyBtn.classList.toggle("on", ui.matchOnly);
        applyMatchOnly();
      } }, "Matching only");
    var input = el("input", { id: "log-search", type: "search", placeholder: "Search logs", value: ui.logSearch, spellcheck: "false",
      oninput: function (e) {
        ui.logSearch = e.target.value;
        clearTimeout(logSearchTimer);
        logSearchTimer = setTimeout(function () { current = -1; renderLogLines(); }, 150);
      },
      onkeydown: function (e) {
        if (e.key === "Enter") { e.preventDefault(); jump(e.shiftKey ? -1 : 1); }
      } });
    wrap.appendChild(el("div", { class: "toolbar" },
      el("label", { class: "field grow" }, el("span", { class: "field-icon" }, icon("search")), input, countNode,
        iconButton("chevUp", "Previous match (Shift-Return)", function (e) { e.preventDefault(); jump(-1); }, "inline"),
        iconButton("chevDown", "Next match (Return)", function (e) { e.preventDefault(); jump(1); }, "inline")),
      onlyBtn, followBtn,
      iconButton("trash", "Clear", function () { logs.lines = []; logs.hits = 0; current = -1; renderLogLines(); })));
    // Reused across redraws of the same selection.
    logBox = el("div", { class: "log", role: "log" });
    logBox.addEventListener("scroll", function () {
      var atBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 24;
      if (atBottom !== ui.follow) setFollow(atBottom);
    });
    wrap.appendChild(logBox);
    return wrap;
  }

  function setFollow(on) {
    ui.follow = on;
    if (followBtn) followBtn.classList.toggle("on", on);
  }

  // Needle the visible lines were drawn with. New lines use it until the
  // debounced redraw, so the match count stays consistent.
  var drawn = { needle: "", re: null };
  function setDrawnNeedle(n) {
    drawn.needle = n;
    drawn.re = n ? new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") : null;
  }

  function applyMatchOnly() {
    if (logBox) logBox.classList.toggle("only", ui.matchOnly && !!drawn.needle);
  }

  function makeLine(text, err) {
    var p = L.parseLogLine(text);
    return { text: text, err: err, time: p.time, level: p.level, body: p.body, hit: false };
  }

  // Case-insensitive match on the displayed text, so highlights line up.
  function lineNode(line) {
    var re = drawn.re, body = el("span", { class: "b" }), at = 0, m;
    line.hit = false;
    if (re) {
      re.lastIndex = 0;
      while ((m = re.exec(line.body)) !== null) {
        line.hit = true;
        if (m.index > at) body.appendChild(document.createTextNode(line.body.slice(at, m.index)));
        body.appendChild(el("mark", { text: m[0] }));
        at = m.index + m[0].length;
      }
    }
    if (!line.hit) body.textContent = line.body || " ";
    else if (at < line.body.length) body.appendChild(document.createTextNode(line.body.slice(at)));
    var level = line.level || (line.err ? "error" : null);
    return el("div", { class: "line" + (line.hit ? " hit" : "") + (line.err && !line.level ? " stderr" : "") },
      el("span", { class: "t", text: line.time || "" }),
      el("span", { class: "lv " + (level || ""), text: line.level ? line.level.toUpperCase() : "" }),
      body);
  }

  function renderLogLines() {
    if (!logBox) return;
    clear(logBox);
    setDrawnNeedle(ui.logSearch.trim());
    logs.hits = 0;
    var frag = document.createDocumentFragment();
    logs.lines.forEach(function (l) { var node = lineNode(l); if (l.hit) logs.hits++; frag.appendChild(node); });
    if (!logs.lines.length) frag.appendChild(el("div", { class: "log-note", text: logs.ended ? "No output." : "Waiting for output…" }));
    else if (logs.ended) frag.appendChild(el("div", { class: "log-note", text: "The log stream ended." }));
    logBox.appendChild(frag);
    applyMatchOnly();
    updateCount();
    if (ui.follow) logBox.scrollTop = logBox.scrollHeight;
  }

  function updateCount() {
    if (!countNode) return;
    var n = drawn.needle;
    countNode.textContent = !n ? "" : !logs.hits ? "no matches" : (current >= 0 ? (current + 1) + " of " : "") + logs.hits;
  }

  function jump(dir) {
    if (!logBox || !drawn.needle) return;
    var hits = logBox.querySelectorAll(".line.hit");
    if (!hits.length) return;
    var old = logBox.querySelector(".line.current");
    if (old) old.classList.remove("current");
    current = current < 0 ? (dir > 0 ? 0 : hits.length - 1) : (current + dir + hits.length) % hits.length;
    hits[current].classList.add("current");
    setFollow(false);
    hits[current].scrollIntoView({ block: "center" });
    updateCount();
  }

  // A line without its newline yet (a progress bar redrawn with \r, or
  // binary output) is shown as a line once it grows past this.
  var MAX_PARTIAL = 64 * 1024;

  function addLogText(stream, text) {
    var combined = logs.partial[stream] + text;
    var parts = combined.split("\n");
    var rest = parts.pop();
    if (rest.length > MAX_PARTIAL) { parts.push(rest); rest = ""; }
    logs.partial[stream] = rest;
    if (!parts.length) return;
    if (parts.length > MAX_LOG_LINES) parts = parts.slice(parts.length - MAX_LOG_LINES);
    var added = parts.map(function (t) { return makeLine(t.replace(/\r$/, ""), stream === "err"); });
    for (var i = 0; i < added.length; i++) logs.lines.push(added[i]);
    var overflow = logs.lines.length - MAX_LOG_LINES;
    var dropped = overflow > 0 ? logs.lines.splice(0, overflow) : [];
    if (!logBox || !logBox.isConnected) {
      // Not on screen: the lines wait, drawn when the tab shows again.
      if (logBox) { logWrap = null; logBox = null; }
      return;
    }
    if (logBox.querySelector(".log-note")) { renderLogLines(); return; }
    // Append the new lines and trim from the top, no full redraw.
    var frag = document.createDocumentFragment();
    added.forEach(function (l) { frag.appendChild(lineNode(l)); if (l.hit) logs.hits++; });
    logBox.appendChild(frag);
    dropped.forEach(function (l) { if (l.hit) logs.hits--; });
    var excess = logBox.childElementCount - MAX_LOG_LINES;
    // With Follow off, compensate the trimmed height so the text
    // doesn't jump.
    var heightBefore = excess > 0 && !ui.follow ? logBox.scrollHeight : 0;
    while (excess-- > 0 && logBox.firstChild) {
      if (logBox.firstChild.classList.contains("current")) current = -1;
      else if (current >= 0 && logBox.firstChild.classList.contains("hit")) current--;
      logBox.removeChild(logBox.firstChild);
    }
    if (heightBefore) logBox.scrollTop -= heightBefore - logBox.scrollHeight;
    updateCount();
    if (ui.follow) logBox.scrollTop = logBox.scrollHeight;
  }

  // Messages from main.js
  nx.onMessage(function (msg) {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case "list":
        var before = selectedContainer();
        data = msg;
        var now = selectedContainer();
        if (ui.selected && !now && data.status === "ready") {
          // Removed: back to the list.
          ui.selected = null; detail = null; stats = null; confirming = null; menuOpen = false; envWrap = null;
          resetLogs(null); saveState();
          nx.postMessage({ type: "detail", id: null });
        } else if (now && (!before || before.state !== now.state)) {
          // Started, stopped, or first seen: the detail follows.
          if (before && before.state !== now.state) { stats = null; history = { cpu: [], mem: [] }; }
          requestDetail();
        } else if (now && now.state === "running" && logs.ended && logs.id === now.id && ui.tab === "logs") {
          // Restarted between two list updates: restart the log stream.
          syncLogs();
        }
        renderList();
        if (!now || !before || JSON.stringify(before) !== JSON.stringify(now)) renderDetail();
        break;
      case "inspect":
        if (msg.id !== ui.selected) return;
        detail = msg.detail || null;
        detailError = msg.error || null;
        envWrap = null;
        renderDetail();
        break;
      case "stats":
        if (msg.id !== ui.selected) return;
        stats = msg.stats;
        pushHistory();
        updateStats();
        break;
      case "logs":
        if (msg.id === logs.id) addLogText(msg.stream, msg.text);
        break;
      case "logsEnded":
        if (msg.id !== logs.id) return;
        logs.ended = true;
        logsWanted = null;
        if (msg.error) logs.lines.push(makeLine(msg.error, true));
        renderLogLines();
        // A restart ends the stream while the list still says running:
        // retry once.
        var sel = selectedContainer();
        if (sel && sel.state === "running" && !logRetried) {
          logRetried = true;
          setTimeout(function () { logRetried = false; if (logs.ended && ui.tab === "logs") syncLogs(); }, 1500);
        }
        break;
      case "busy":
        busy[msg.id] = msg.action;
        render();
        break;
      case "actionResult":
        delete busy[msg.id];
        render();
        break;
    }
  });

  function pushHistory() {
    var cpu = parseFloat(stats.CPUPerc), mem = parseFloat(stats.MemPerc);
    history.cpu.push(isNaN(cpu) ? 0 : cpu);
    history.mem.push(isNaN(mem) ? 0 : mem);
    if (history.cpu.length > SPARK_SAMPLES) history.cpu.shift();
    if (history.mem.length > SPARK_SAMPLES) history.mem.shift();
  }

  // Stats arrive every second or two: only the numbers change.
  function updateStats() {
    if (!live.cpu || !live.cpu.isConnected) {
      var c = selectedContainer();
      if (c && c.state === "running" && !document.querySelector(".live")) renderDetail();
      return;
    }
    live.cpu.textContent = fmtPercent(stats.CPUPerc);
    live.mem.textContent = fmtMem(stats.MemUsage);
    live.mem.title = stats.MemUsage || "";
    setSpark(live.cpuSpark, history.cpu);
    setSpark(live.memSpark, history.mem);
    if (live.net && live.net.isConnected) {
      live.net.textContent = stats.NetIO || "–";
      live.disk.textContent = stats.BlockIO || "–";
      live.pids.textContent = stats.PIDs || "–";
    }
  }

  // Wiring
  function render() {
    renderList();
    renderDetail();
  }

  function applyContext() {
    $("remote").hidden = !(nx.context && nx.context.isRemote);
  }

  Array.prototype.forEach.call(document.querySelectorAll("[data-icon]"), function (node) {
    node.appendChild(icon(node.getAttribute("data-icon")));
  });

  $("filter").value = ui.filter;
  $("filter").addEventListener("input", function (e) { ui.filter = e.target.value; saveState(); renderList(); });
  $("refresh").addEventListener("click", function (e) { e.preventDefault(); nx.postMessage({ type: "refresh" }); });
  $("counters").addEventListener("click", function (e) {
    var b = e.target.closest(".counter");
    if (!b) return;
    var k = b.getAttribute("data-state");
    ui.chip = ui.chip === k ? "all" : k;
    saveState();
    renderList();
  });

  document.addEventListener("mousedown", function (e) {
    if (menuOpen && !e.target.closest(".menu-anchor")) {
      // Remove just the menu: a full redraw would replace the button
      // being clicked.
      menuOpen = false;
      var m = document.querySelector(".menu");
      if (m) m.parentNode.removeChild(m);
      var b = document.querySelector(".menu-anchor .icon-btn.on");
      if (b) b.classList.remove("on");
    }
  });

  // Keyboard: arrows move the selection, Escape goes back, Cmd-F
  // focuses the search.
  document.addEventListener("keydown", function (e) {
    var tag = (e.target && e.target.tagName) || "";
    if ((e.metaKey || e.ctrlKey) && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      var target = ui.selected && ui.tab === "logs" ? $("log-search") : ui.selected && ui.tab === "env" ? $("env-filter") : $("filter");
      if (target) { target.focus(); target.select(); }
      return;
    }
    if (e.key === "Escape") {
      if (menuOpen) { menuOpen = false; renderDetail(); }
      else if (confirming) { confirming = null; renderDetail(); }
      else if (e.target.id === "log-search" && ui.logSearch) { e.target.value = ""; ui.logSearch = ""; current = -1; renderLogLines(); }
      else if (e.target.id === "filter" && ui.filter) { ui.filter = ""; e.target.value = ""; saveState(); renderList(); }
      else if (e.target.id === "env-filter" && ui.envFilter) { e.target.value = ""; ui.envFilter = ""; renderEnvRows(); }
      else if (ui.selected) closeDetail();
      else if (ui.filter) { ui.filter = ""; $("filter").value = ""; saveState(); renderList(); }
      return;
    }
    if (tag === "INPUT") return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    var rows = Array.prototype.map.call(document.querySelectorAll("#list .c-row"), function (r) { return r.getAttribute("data-id"); });
    if (!rows.length) return;
    e.preventDefault();
    var i = rows.indexOf(ui.selected);
    i = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    select(rows[i], true);
    var node = document.querySelector('#list .c-row[data-id="' + rows[i] + '"]');
    if (node) node.scrollIntoView({ block: "nearest" });
  });

  var wasNarrow = isNarrow();
  nx.onResize(function () {
    var narrow = isNarrow();
    if (narrow === wasNarrow) return;
    wasNarrow = narrow;
    syncLogs();
  });
  nx.onPlacementChange(function () { applyContext(); syncLogs(); });

  applyContext();
  render();
  nx.postMessage({ type: "hello" });
  if (ui.selected) requestDetail();
})();
