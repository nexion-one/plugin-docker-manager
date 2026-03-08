// Docker Manager — Manage Docker containers from the toolbar
// Primary capability: Tools (Toolbar Button)

function activate() {
  nexion.commands.register("docker.ps", function () {
    nexion.terminal.runInFloatingWindow("docker ps --format 'table {{.Names}}\\t{{.Status}}\\t{{.Ports}}'", {
      title: "Docker Containers"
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
