# Docker Manager

Plugin for [Nexion](https://nexion.one): the local Docker containers in a clickable panel, as a pane, a sidebar card or a window of its own.

## Panel

- **Overview**: three counters (running, failing, stopped) that also filter the list. Failing means a container that should be up and is not: unhealthy, restarting in a loop, or exited with an error under a restart policy. Those are listed first under "Needs attention", with the reason and a one-click fix.
- **List**: grouped by compose project (the open project's first), one line per service with its first published port. Compose up and down per project on hover.
- **Filter**: by name, image, compose service or port.
- **Detail**: start or stop, restart, a shell in the container, and a menu with copy ID and remove (confirmed in the panel). Live CPU and memory with a one-minute trend while the container runs.
- **Logs**: followed live from the last 500 lines; time and level in their own columns; search with highlights and next/previous match, "matching only", and Follow. The panel keeps the last 5,000 lines.
- **Details**: image, command, start time, restart policy, health with the last check's output, ports as links to `http://localhost:<port>`, mounts, networks, network and disk activity.
- **Environment**: filterable, copy per value. Values whose name looks secret (password, token, key...) or a password inside a URL stay hidden until shown.
- **Responsive**: narrow (sidebar) shows the list and opens the detail in its place; wide shows list and detail side by side. Follows the app's light and dark appearance and accent colour.

The panel always talks to the Docker daemon of this Mac. In a tab connected over SSH it says so.

## Cost

Nothing runs while no panel is open. With panels open, one `docker events` stream (or polling every 10 seconds when events are not available) keeps a single list fresh for all of them. Stats run only while a running container's detail is shown, logs only while the Logs tab is on screen, and one `docker inspect` per refresh reads the restart policy of containers that exited with an error. Everything stops when the panel closes.

## Commands

| Command | Description |
|---------|-------------|
| `docker.open` | Open the panel where the plugin puts it by default (a pane) |
| `docker.openSidebar` | Show the panel as a sidebar card |
| `docker.openWindow` | Open the panel in a window of its own |
| `docker.ps` | The terminal table of 1.0 |
| `docker.start`, `docker.stop`, `docker.restart` | Pick a container and run the action in a terminal |
| `docker.logs` | Pick a container and follow its logs in a terminal |
| `docker.compose.up`, `docker.compose.down` | Compose in the project root |

On a Nexion without web panels, the toolbar button and the open commands show the 1.0 terminal table.

## Requirements

- Docker CLI on the PATH (Docker Desktop, OrbStack, Colima, Docker Engine).

## Permissions

- `process.spawn`: to run `docker`.
- `terminal.send`: for the shell, compose and the 1.0 commands, which run in a floating terminal.

## Development

`ui/logic.js` holds the parts of the panel that need no page (failing rule, secret names, log line parsing, times). Its tests run with `node --test test/*.test.js`.
