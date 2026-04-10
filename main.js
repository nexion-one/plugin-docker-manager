// Docker Manager — Manage Docker containers from the toolbar
// Primary capability: Tools (Toolbar Button)

var PS_SCRIPT = "docker-ps-ui.sh";

var PS_SCRIPT_BODY = [
  "#!/usr/bin/env bash",
  "set -u",
  "",
  "B=$'\\033[1m'; DIM=$'\\033[2m'; R=$'\\033[0m'",
  "CY=$'\\033[38;5;38m'; GRN=$'\\033[38;5;42m'; RED=$'\\033[38;5;203m'",
  "YLW=$'\\033[38;5;214m'; MAG=$'\\033[38;5;177m'; GRY=$'\\033[38;5;244m'",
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
  "# Print one bordered row: │ <content> │  where content is already padded to inner-2",
  "# $1 = inner, $2 = content (plain, already space-padded to length = inner-2)",
  "# $3 = color prefix (applied only to the content, borders stay CY)",
  "bordered_row() {",
  "  local inner_w=$1 content=\"$2\" color_pre=\"${3:-}\"",
  "  printf '%s│%s %s%s%s %s│%s\\n' \"$CY\" \"$R\" \"$color_pre\" \"$content\" \"$R\" \"$CY\" \"$R\"",
  "}",
  "",
  "while true; do",
  "  printf '\\033[H\\033[2J'",
  "  cols=$(tput cols 2>/dev/null || echo 100)",
  "  [ \"$cols\" -lt 60 ] && cols=60",
  "  inner=$((cols - 2))",
  "  content_w=$((inner - 2))",
  "  hline=$(repeat_char '─' \"$inner\")",
  "",
  "  # Compute column widths. Row layout (border incl.):",
  "  # │ <dot 1> <space 1> <name_w> <space 1> <img_w> <space 1> <st_w> <space 1> <ports_w> │",
  "  # content_w = 1 + 1 + name_w + 1 + img_w + 1 + st_w + 1 + ports_w",
  "  # content_w = name_w + img_w + st_w + ports_w + 5",
  "  name_w=22; img_w=24; st_w=22",
  "  ports_w=$((content_w - name_w - img_w - st_w - 5))",
  "  if [ $ports_w -lt 12 ]; then",
  "    name_w=18; img_w=20; st_w=20",
  "    ports_w=$((content_w - name_w - img_w - st_w - 5))",
  "  fi",
  "  if [ $ports_w -lt 8 ]; then",
  "    name_w=14; img_w=16; st_w=18",
  "    ports_w=$((content_w - name_w - img_w - st_w - 5))",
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
  "  # Layout: ' ' + ' ' (dot placeholder) + ' ' + NAME + ' ' + IMAGE + ' ' + STATUS + ' ' + PORTS",
  "  # Widths: 1 + 1 + 1 + name_w + 1 + img_w + 1 + st_w + 1 + ports_w = content_w",
  "  header_text=$(printf '  %-*s %-*s %-*s %-*s' \\",
  "    \"$name_w\" 'NAME' \\",
  "    \"$img_w\" 'IMAGE' \\",
  "    \"$st_w\" 'STATUS' \\",
  "    \"$ports_w\" 'PORTS')",
  "  printf '%s│%s %s%s%s %s│%s\\n' \"$CY\" \"$R\" \"$B\" \"$header_text\" \"$R\" \"$CY\" \"$R\"",
  "  printf '%s├%s┤%s\\n' \"$CY\" \"$hline\" \"$R\"",
  "",
  "  # ── Body ──",
  "  if ! docker info >/dev/null 2>&1; then",
  "    msg='Docker daemon is not running'",
  "    mpad=$((content_w - ${#msg} - 2))",
  "    [ $mpad -lt 0 ] && mpad=0",
  "    mspaces=$(pad_spaces \"$mpad\")",
  "    printf '%s│%s %s! %s%s %s│%s\\n' \"$CY\" \"$R\" \"$RED\" \"$msg\" \"$mspaces\" \"$CY\" \"$R\"",
  "  else",
  "    data=$(docker ps -a --format '{{.Names}}|{{.Status}}|{{.Image}}|{{.Ports}}' 2>/dev/null)",
  "    if [ -z \"$data\" ]; then",
  "      msg='No containers'",
  "      mpad=$((content_w - ${#msg}))",
  "      [ $mpad -lt 0 ] && mpad=0",
  "      mspaces=$(pad_spaces \"$mpad\")",
  "      printf '%s│%s %s%s%s%s %s│%s\\n' \"$CY\" \"$R\" \"$DIM\" \"$msg\" \"$mspaces\" \"$R\" \"$CY\" \"$R\"",
  "    else",
  "      while IFS='|' read -r cname cstatus cimage cports; do",
  "        [ -z \"$cname\" ] && continue",
  "        case \"$cstatus\" in",
  "          Up*)         dot_ch='●'; sc=\"$GRN\" ;;",
  "          Exited*)     dot_ch='●'; sc=\"$RED\" ;;",
  "          Created*)    dot_ch='○'; sc=\"$YLW\" ;;",
  "          Paused*)     dot_ch='◉'; sc=\"$MAG\" ;;",
  "          Restarting*) dot_ch='◐'; sc=\"$YLW\" ;;",
  "          *)           dot_ch='·'; sc=\"$GRY\" ;;",
  "        esac",
  "        nm=\"${cname:0:$name_w}\"",
  "        im=\"${cimage:0:$img_w}\"",
  "        st=\"${cstatus:0:$st_w}\"",
  "        pt=\"${cports:0:$ports_w}\"",
  "        [ -z \"$pt\" ] && pt='-'",
  "        # Row: │ DOT ' ' NAME ' ' IMAGE ' ' STATUS ' ' PORTS │",
  "        printf '%s│%s %s%s%s %-*s %s%-*s%s %s%-*s%s %s%-*s%s %s│%s\\n' \\",
  "          \"$CY\" \"$R\" \\",
  "          \"$sc\" \"$dot_ch\" \"$R\" \\",
  "          \"$name_w\" \"$nm\" \\",
  "          \"$DIM\" \"$img_w\" \"$im\" \"$R\" \\",
  "          \"$sc\"  \"$st_w\" \"$st\" \"$R\" \\",
  "          \"$GRY\" \"$ports_w\" \"$pt\" \"$R\" \\",
  "          \"$CY\" \"$R\"",
  "      done <<< \"$data\"",
  "    fi",
  "  fi",
  "",
  "  # ── Bottom border ──",
  "  printf '%s╰%s╯%s\\n' \"$CY\" \"$hline\" \"$R\"",
  "  printf '%s refresh 2s - Ctrl+C to exit%s\\n' \"$DIM\" \"$R\"",
  "",
  "  sleep 2",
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
