# pc-dashboard

A self-hosted web dashboard for your Linux PC, made for your phone: live stats and history, fan control,
a task manager, a terminal, quick actions and remote control (screen, touch, keyboard, clipboard).
It listens on `127.0.0.1` only; reach it from your other devices through [Tailscale](https://tailscale.com).

## Alerts and notifications
Set rules on the **Alerts** page, e.g. "CPU above 90 °C for 30 s" or "PC offline". When a rule fires you get:
- **Browser**: a pop-up in open dashboard pages, plus **push notifications** on your phone or PC even when the page is closed
  (turn them on per device on the Alerts page; on iPhone, add the dashboard to the Home Screen first).
- **Email** through your own SMTP server (Settings → Email (SMTP), with a Test button).

Quiet hours (Settings → Alerts: quiet hours) hold notifications back at night. Every alert is kept in the Alerts page history.

## KDE desktop widget

Live numbers of this PC on a Plasma 6 desktop or panel without a browser (no key; local port 8301), with column, row and grid layouts: see [packaging/plasma](packaging/plasma/README.md).

## AI access (MCP)
The dashboard has a read-only [MCP](https://modelcontextprotocol.io) server, so an AI assistant (Open WebUI, Claude, etc.)
can answer questions like "why is my PC loud?" from live data. Create a token in **Settings → AI access**, then add
`https://<pc-name>.<your-tailnet>.ts.net:8300/mcp` with that token (Bearer) as an MCP server (Streamable HTTP) in your AI app.

Tools: `list_pcs`, `get_specs`, `get_stats`, `get_history`, `get_processes`, `get_fans`, `get_alerts`, `get_activity_log`.
It can only read: it can't change fans, end processes or run anything. Every tool call is written to the activity log.

## Requirements
- **Linux with systemd** (installs as systemd user services, no sudo) on x86-64.
- **Node.js 24 or newer**, e.g. with [nvm](https://github.com/nvm-sh/nvm): `nvm install --lts`.
- **Tailscale** (optional) to open it from your phone or another PC.

Some features need extra things on the PC. The dashboard checks for them and shows the reason plus the exact
command to run, so you don't need to set these up in advance:

| Feature | Needs |
|---|---|
| Stats, task manager, terminal, actions | nothing extra |
| Fan control | write access to the fan headers: `sudo packaging/linux/install-fan-access.sh $USER <chip> <header numbers>` (the Fans page shows the exact line) |
| Stress test | `stress-ng`, e.g. `sudo dnf install stress-ng` or `sudo apt install stress-ng`; the GPU test also needs GStreamer with its OpenGL plugins (the page shows the command) |
| Remote control | a Wayland desktop with the screen-sharing portal (KDE Plasma, GNOME), Python GObject (`python3-gobject`), GStreamer with `pipewiresrc`, `vah264enc` (VA-API GPU encoder), `webrtcbin` and `nicesink` (`libnice-gstreamer1`), and `wl-clipboard` for clipboard sync |

## Install
```
curl -fsSL https://github.com/rem029/pc-dashboard/releases/latest/download/install.sh | bash
```
Then open http://127.0.0.1:8300 and create your password (first visit).

To open it from your phone, run once: `tailscale serve --bg --https=8300 http://127.0.0.1:8300`
and go to `https://<pc-name>.<your-tailnet>.ts.net:8300` (only devices on your tailnet can reach it).

| To | Run |
|---|---|
| Update | the same install line again (keeps your database and settings) |
| Install a given version | `curl -fsSL …/install.sh \| PCD_VERSION=v0.6.0 bash` |
| Try a beta | `curl -fsSL …/install.sh \| PCD_VERSION=v0.7.0-beta.0 bash` (see [Releases](https://github.com/rem029/pc-dashboard/releases) for the latest pre-release; go back with the normal install line) |
| Start at boot, before login (fans + stats) | `loginctl enable-linger $USER` |
| Uninstall | `curl -fsSL …/install.sh \| bash -s -- --uninstall` (keeps your data) |
| See the logs | `journalctl --user -u pc-dashboard-core -u pc-dashboard-agent -f` |
| Restart | `systemctl --user restart pc-dashboard-core pc-dashboard-agent` |

**Where things go:** app in `~/.local/share/pc-dashboard/app/`, database `~/.local/share/pc-dashboard/pc-dashboard.db`,
startup settings (port, agent token) in `~/.config/pc-dashboard/pc-dashboard.env`. Everything else is set in the dashboard's Settings tab.

### More than one PC
One dashboard (core) can show several PCs. On the extra PC, register it in **Settings → PCs**, then install only the agent:
```
curl -fsSL https://github.com/rem029/pc-dashboard/releases/latest/download/install.sh \
  | PCD_CORE_URL=wss://<core-pc>.<your-tailnet>.ts.net:8300/agent PCD_AGENT_TOKEN=<token> bash -s -- --agent-only
```

### Core in Docker / Podman
Put `AGENT_TOKEN=<random>` in a `.env` file next to `compose.yaml`, run `docker compose up -d --build`
(host network, listens on 127.0.0.1 only), then install the agent with `--agent-only`,
`PCD_CORE_URL=ws://127.0.0.1:8300/agent` and the same token. The agent always runs natively (it needs the hardware and the desktop).

## Tested on
| | |
|---|---|
| OS | Bazzite 45 (Fedora Atomic), kernel 7.3, KDE Plasma 6.8 on Wayland |
| Node | 26.14 |
| Hardware | Intel i7-14700K, ASUS B760 board (Nuvoton nct6798 fan chip), AMD Radeon RX 9070 (RDNA4), NVMe drives |
| Viewing | phone browser over Tailscale, desktop Chrome |

Not supported yet: Windows (planned), ARM builds. Other distros and hardware should work (everything is detected
automatically) but haven't been tried. AMD GPU fans are shown read-only (the driver doesn't allow fan control).

## Development
```
npm ci
npm run dev       # core + agent + UI rebuild-on-save in tmux session "pcd" (stop the installed services first)
npm run check     # TypeScript
npm test
```
Install from a checkout: `packaging/linux/install.sh`. Code layout and rules: [CLAUDE.md](CLAUDE.md).

### Releases
Changes reach `main` through pull requests; a `v*` tag on `main` makes GitHub Actions check, test, build the tarball and publish the release.
1. On a branch, bump the version without tagging, and merge it with a PR:
   - first beta of the next minor version: `npm version preminor --preid beta --no-git-tag-version` (0.6.0 → 0.7.0-beta.0)
   - next beta: `npm version prerelease --no-git-tag-version` (→ 0.7.0-beta.1)
   - final release: `npm version minor --no-git-tag-version` (0.7.0-beta.1 → 0.7.0; `patch` for a small fix)
2. Tag the merged commit: `git checkout main && git pull && git tag v$(node -p 'require("./package.json").version') && git push origin --tags`.

A tag with a dash (`v0.7.0-beta.0`) is published as a **pre-release**: the normal install line skips it, testers install it with `PCD_VERSION`. A plain tag (`v0.7.0`) becomes the latest release everyone gets.
