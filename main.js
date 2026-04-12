// Docker Manager — Manage Docker containers from the toolbar
// Primary capability: Tools (Toolbar Button)

var PS_SCRIPT = "docker-ps-ui.sh";

var PS_SCRIPT_BODY = [
  "#!/usr/bin/env bash",
  "set -u",
  "",
  "B=$'\\033[1m'; DIM=$'\\033[2m'; R=$'\\033[0m'; UL=$'\\033[4m'",
  "CY=$'\\033[38;5;38m'; GRN=$'\\033[38;5;42m'; RED=$'\\033[38;5;203m'",
  "YLW=$'\\033[38;5;214m'; MAG=$'\\033[38;5;177m'; GRY=$'\\033[38;5;244m'",
  "WHT=$'\\033[38;5;252m'; BLU=$'\\033[38;5;75m'",
  "",
  "cleanup() { tput cnorm 2>/dev/null || true; printf '\\033[0m\\n'; exit 0; }",
  "trap cleanup INT TERM EXIT",
  "",
  "tput civis 2>/dev/null || true",
  "",
  "repeat_char() {",
  "  local ch=\"$1\" n=\"$2\" out=\"\"",
  "  local i=0",
  "  while [ $i -lt $n ]; do out=\"$out$ch\"; i=$((i+1)); done",
  "  printf '%s' \"$out\"",
  "}",
  "",
  "pad_spaces() { repeat_char ' ' \"$1\"; }",
  "",
  "# ── Port parser ──",
  "# Input:  '0.0.0.0:9000->9000/tcp, 0.0.0.0:9300->9300/tcp'",
  "# Output: ':9000  :9300' or ':8082->80' or '33060' or '-'",
  "parse_ports() {",
  "  local raw=\"$1\" result=''",
  "  if [ -z \"$raw\" ]; then printf '-'; return; fi",
  "  local IFS=','",
  "  for chunk in $raw; do",
  "    # Trim whitespace",
  "    chunk=\"${chunk# }\"",
  "    chunk=\"${chunk% }\"",
  "    if [[ \"$chunk\" == *'->'* ]]; then",
  "      # Mapped port: 0.0.0.0:HOST->CONT/proto  or  :::HOST->CONT/proto  or IP:HOST->CONT/proto",
  "      local host_part=\"${chunk%%->*}\"",
  "      local cont_part=\"${chunk#*->}\"",
  "      local hport=\"${host_part##*:}\"",
  "      local cport=\"${cont_part%%/*}\"",
  "      # Extract bind address (everything before the last :PORT)",
  "      local bind_addr=\"${host_part%:*}\"",
  "      local prefix=':'",
  "      if [ \"$bind_addr\" != '0.0.0.0' ] && [ \"$bind_addr\" != '::' ]; then",
  "        prefix=\"${bind_addr}:\"",
  "      fi",
  "      if [ \"$hport\" = \"$cport\" ]; then",
  "        result=\"${result}${prefix}${hport} \"",
  "      else",
  "        result=\"${result}${prefix}${hport}->${cport} \"",
  "      fi",
  "    else",
  "      # Internal port: PORT/proto",
  "      local port=\"${chunk%%/*}\"",
  "      result=\"${result}${port} \"",
  "    fi",
  "  done",
  "  # Trim trailing space",
  "  result=\"${result% }\"",
  "  [ -z \"$result\" ] && result='-'",
  "  printf '%s' \"$result\"",
  "}",
  "",
  "while true; do",
  "  printf '\\033[H\\033[2J'",
  "  # Read terminal size — try stty first (more reliable in embedded terminals),",
  "  # then tput, then fallback. Take the larger value for each dimension.",
  "  _sc=$(stty size 2>/dev/null || echo '0 0')",
  "  _sr=${_sc%% *}; _scl=${_sc##* }",
  "  _tr=$(tput lines 2>/dev/null || echo 0)",
  "  _tc=$(tput cols 2>/dev/null || echo 0)",
  "  cols=$_scl; [ \"$_tc\" -gt \"$cols\" ] 2>/dev/null && cols=$_tc",
  "  rows=$_sr;  [ \"$_tr\" -gt \"$rows\" ] 2>/dev/null && rows=$_tr",
  "  [ \"$cols\" -lt 60 ] && cols=100",
  "  [ \"$rows\" -lt 10 ] && rows=40",
  "  inner=$((cols - 2))",
  "  content_w=$((inner - 2))",
  "  hline=$(repeat_char '─' \"$inner\")",
  "",
  "  # Compute column widths. Row layout (border incl.):",
  "  # │ <dot 1> <sp 1> <name_w> <sp 1> <st_w> <sp 1> <ports_w> │",
  "  # content_w = name_w + st_w + ports_w + 4",
  "  name_w=24; st_w=22",
  "  ports_w=$((content_w - name_w - st_w - 4))",
  "  if [ $ports_w -lt 12 ]; then",
  "    name_w=18; st_w=20",
  "    ports_w=$((content_w - name_w - st_w - 4))",
  "  fi",
  "  [ $ports_w -lt 4 ] && ports_w=4",
  "",
  "  # ── Top border ──",
  "  printf '%s╭%s╮%s\\n' \"$CY\" \"$hline\" \"$R\"",
  "",
  "  # ── Title bar ──",
  "  now=$(date '+%Y-%m-%d %H:%M:%S')",
  "  title='Docker Containers'",
  "  tlen=${#title}",
  "  nlen=${#now}",
  "  mid_pad=$((content_w - tlen - nlen))",
  "  [ $mid_pad -lt 1 ] && mid_pad=1",
  "  mid_spaces=$(pad_spaces \"$mid_pad\")",
  "  printf '%s│%s %s%s%s%s%s%s%s %s│%s\\n' \\",
  "    \"$CY\" \"$R\" \"$B\" \"$title\" \"$R\" \"$mid_spaces\" \"$DIM\" \"$now\" \"$R\" \"$CY\" \"$R\"",
  "",
  "  printf '%s├%s┤%s\\n' \"$CY\" \"$hline\" \"$R\"",
  "",
  "  # ── Header row ──",
  "  header_text=$(printf '  %-*s %-*s %-*s' \\",
  "    \"$name_w\" 'NAME' \\",
  "    \"$st_w\" 'STATUS' \\",
  "    \"$ports_w\" 'PORTS')",
  "  printf '%s│%s %s%s%s %s│%s\\n' \"$CY\" \"$R\" \"$B\" \"$header_text\" \"$R\" \"$CY\" \"$R\"",
  "  printf '%s├%s┤%s\\n' \"$CY\" \"$hline\" \"$R\"",
  "",
  "  # ── Body ──",
  "  body_lines=0",
  "  if ! docker info >/dev/null 2>&1; then",
  "    msg='Docker daemon is not running'",
  "    mpad=$((content_w - ${#msg} - 2))",
  "    [ $mpad -lt 0 ] && mpad=0",
  "    mspaces=$(pad_spaces \"$mpad\")",
  "    printf '%s│%s %s! %s%s %s│%s\\n' \"$CY\" \"$R\" \"$RED\" \"$msg\" \"$mspaces\" \"$CY\" \"$R\"",
  "    body_lines=1",
  "  else",
  "    data=$(docker ps -a --format '{{.Names}}|{{.Status}}|{{.Image}}|{{.Ports}}' 2>/dev/null)",
  "    if [ -z \"$data\" ]; then",
  "      msg='No containers'",
  "      mpad=$((content_w - ${#msg}))",
  "      [ $mpad -lt 0 ] && mpad=0",
  "      mspaces=$(pad_spaces \"$mpad\")",
  "      printf '%s│%s %s%s%s%s %s│%s\\n' \"$CY\" \"$R\" \"$DIM\" \"$msg\" \"$mspaces\" \"$R\" \"$CY\" \"$R\"",
  "      body_lines=1",
  "    else",
  "      while IFS='|' read -r cname cstatus cimage cports; do",
  "        [ -z \"$cname\" ] && continue",
  "        body_lines=$((body_lines + 1))",
  "        case \"$cstatus\" in",
  "          Up*)         dot_ch='●'; sc=\"$GRN\" ;;",
  "          Exited*)     dot_ch='●'; sc=\"$RED\" ;;",
  "          Created*)    dot_ch='○'; sc=\"$YLW\" ;;",
  "          Paused*)     dot_ch='◉'; sc=\"$MAG\" ;;",
  "          Restarting*) dot_ch='◐'; sc=\"$YLW\" ;;",
  "          *)           dot_ch='·'; sc=\"$GRY\" ;;",
  "        esac",
  "        nm=\"${cname:0:$name_w}\"",
  "        st=\"${cstatus:0:$st_w}\"",
  "        pt=$(parse_ports \"$cports\")",
  "        pt=\"${pt:0:$ports_w}\"",
  "        printf '%s│%s %s%s%s %-*s %s%-*s%s %s%-*s%s %s│%s\\n' \\",
  "          \"$CY\" \"$R\" \\",
  "          \"$sc\" \"$dot_ch\" \"$R\" \\",
  "          \"$name_w\" \"$nm\" \\",
  "          \"$sc\"  \"$st_w\" \"$st\" \"$R\" \\",
  "          \"$BLU\" \"$ports_w\" \"$pt\" \"$R\" \\",
  "          \"$CY\" \"$R\"",
  "      done <<< \"$data\"",
  "    fi",
  "  fi",
  "",
  "  # ── Fill remaining rows with empty bordered lines ──",
  "  # 6 fixed lines: top + title + sep + header + sep + bottom  + 1 footer",
  "  used=$((6 + body_lines + 1))",
  "  fill=$((rows - used))",
  "  empty_inner=$(pad_spaces \"$content_w\")",
  "  while [ $fill -gt 0 ]; do",
  "    printf '%s│%s %s %s│%s\\n' \"$CY\" \"$R\" \"$empty_inner\" \"$CY\" \"$R\"",
  "    fill=$((fill - 1))",
  "  done",
  "",
  "  # ── Bottom border ──",
  "  printf '%s╰%s╯%s\\n' \"$CY\" \"$hline\" \"$R\"",
  "  printf '%s refresh 10s - Ctrl+C to exit%s' \"$DIM\" \"$R\"",
  "",
  "  sleep 10",
  "done",
  ""
].join("\n");

function ensurePsScript() {
  nexion.data.writeFile(PS_SCRIPT, PS_SCRIPT_BODY);
  return nexion.data.path + "/" + PS_SCRIPT;
}

function activate() {
  var psScriptPath = ensurePsScript();

  nexion.commands.register("docker.ps", function () {
    nexion.terminal.runInFloatingWindow('bash "' + psScriptPath + '"', {
      title: "Docker Containers",
      width: 960,
      height: 560
    });
  });

  nexion.commands.register("docker.start", function () {
    var result = nexion.process.spawn("docker", ["ps", "-a", "--format", "{{.Names}}\t{{.Status}}"]);
    if (result.exitCode !== 0 || !result.stdout.trim()) {
      nexion.notifications.showWarning("No Docker containers found.");
      return;
    }
    var lines = result.stdout.trim().split("\n");
    var items = lines.map(function (line) {
      var parts = line.split("\t");
      return { label: parts[0] + "  —  " + (parts[1] || ""), value: parts[0] };
    });
    nexion.notifications.showPicker({
      message: "Select a container to start:",
      items: items,
      title: "Docker Start"
    }, function (name) {
      if (name !== null) {
        nexion.terminal.runInFloatingWindow("docker start " + name, {
          title: "Docker Start: " + name
        });
      }
    });
  });

  nexion.commands.register("docker.stop", function () {
    var result = nexion.process.spawn("docker", ["ps", "--format", "{{.Names}}\t{{.Status}}"]);
    if (result.exitCode !== 0 || !result.stdout.trim()) {
      nexion.notifications.showWarning("No running containers.");
      return;
    }
    var lines = result.stdout.trim().split("\n");
    var items = lines.map(function (line) {
      var parts = line.split("\t");
      return { label: parts[0] + "  —  " + (parts[1] || ""), value: parts[0] };
    });
    nexion.notifications.showPicker({
      message: "Select a container to stop:",
      items: items,
      title: "Docker Stop"
    }, function (name) {
      if (name !== null) {
        nexion.terminal.runInFloatingWindow("docker stop " + name, {
          title: "Docker Stop: " + name
        });
      }
    });
  });

  nexion.commands.register("docker.restart", function () {
    var result = nexion.process.spawn("docker", ["ps", "--format", "{{.Names}}\t{{.Status}}"]);
    if (result.exitCode !== 0 || !result.stdout.trim()) {
      nexion.notifications.showWarning("No running containers.");
      return;
    }
    var lines = result.stdout.trim().split("\n");
    var items = lines.map(function (line) {
      var parts = line.split("\t");
      return { label: parts[0] + "  —  " + (parts[1] || ""), value: parts[0] };
    });
    nexion.notifications.showPicker({
      message: "Select a container to restart:",
      items: items,
      title: "Docker Restart"
    }, function (name) {
      if (name !== null) {
        nexion.terminal.runInFloatingWindow("docker restart " + name, {
          title: "Docker Restart: " + name
        });
      }
    });
  });

  nexion.commands.register("docker.logs", function () {
    var result = nexion.process.spawn("docker", ["ps", "--format", "{{.Names}}\t{{.Status}}"]);
    if (result.exitCode !== 0 || !result.stdout.trim()) {
      nexion.notifications.showWarning("No running containers.");
      return;
    }
    var lines = result.stdout.trim().split("\n");
    var items = lines.map(function (line) {
      var parts = line.split("\t");
      return { label: parts[0] + "  —  " + (parts[1] || ""), value: parts[0] };
    });
    nexion.notifications.showPicker({
      message: "Select a container to follow logs:",
      items: items,
      title: "Docker Logs"
    }, function (name) {
      if (name !== null) {
        nexion.terminal.runInFloatingWindow("docker logs -f " + name, {
          title: "Docker Logs: " + name
        });
      }
    });
  });

  nexion.commands.register("docker.compose.up", function () {
    var hasCompose = nexion.fs.exists("docker-compose.yml") || nexion.fs.exists("docker-compose.yaml") || nexion.fs.exists("compose.yml");
    if (!hasCompose) {
      nexion.notifications.showWarning("No docker-compose file found in project root.");
      return;
    }
    nexion.terminal.runInFloatingWindow("docker compose up -d", {
      title: "Docker Compose Up"
    });
  });

  nexion.commands.register("docker.compose.down", function () {
    nexion.terminal.runInFloatingWindow("docker compose down", {
      title: "Docker Compose Down"
    });
  });
}

function deactivate() {}
