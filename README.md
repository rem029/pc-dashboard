# pc-dashboard

Self-built web dashboard for this PC: stats, fan control, terminal, quick actions, later remote control.
Tailnet only. Plan: `~/.plans/pc-web-dashboard.md`.

## Phase 1: proofs of concept (`poc/`, throwaway)
Node 26 runs the `.ts` files directly (no build). `npm install` once.

| PoC | Run | Result (2026-12-05) |
|---|---|---|
| Sensors (sysfs/proc) | `node poc/sensors.ts` | OK: CPU/GPU/fans/RAM/NVMe, ~15 ms per read |
| SQLite (`node:sqlite`) | `node poc/sqlite.ts` | OK: 68k rows in 65 ms; long format = ~100 MB/day raw → use wide rows |
| Actions | `node poc/actions.ts [name]` | OK: volume, screenshot (2.2 s), monitors; unsafe ones need `--yes` |
| Terminal (node-pty ⇄ xterm.js) | `node poc/terminal.ts` → open printed URL | OK: pty round-trip, token + Origin check |
| Core ⇄ agent WebSocket | `node poc/core.ts` + `node poc/agent.ts` | OK: hello, 1 s samples → SQLite, commands with reply, reconnect/backoff. Agent ~80 MB RSS, 0.6% CPU |
| Fans (nct6798 pwm2/pwm4) | `node poc/fans.ts` (dry run) / `--write 60` / `--restore` | OK: 60 s real write (≈37% at idle, fans followed), original mode 5 (BIOS auto) restored, state file removed. Not yet tested under load or with kill -9 + `--restore` |

### Fan write test setup
1. `sudo packaging/linux/install-fan-access.sh $USER nct6798 2 4` (phase 3 syntax: chip + header numbers; the Fans page shows the exact command when it's needed)
2. CoolerControl UI → fan2 + fan4 → set to unmanaged (only one controller at a time).
3. `node poc/fans.ts --write 60`. Ctrl+C or time-up restores the original mode. After `kill -9`: `node poc/fans.ts --restore`.
4. Afterwards: put fan2/fan4 back on the "Case fans (max CPU/GPU)" profile in CoolerControl.

## Phase 2: make it work (`apps/`, 2026-12-05)
One running app, messy on purpose (cleaned up in phase 3). Plain HTML/JS page, no build step.
- `apps/agent/src/`: sensors, fans (CoolerControl-style profiles fixed/graph/mix + Standard/Smooth, assigned per fan; unassigned = untouched; config cached in `~/.config/pc-dashboard/agent-fans.json`; fail-safe restore), terminal (node-pty), actions (allow-list).
- `apps/core/src/main.ts`: password login + session cookie, SQLite samples (24 h raw), history API, browser WebSocket (live samples + terminal relay), audit log.
- `apps/core/public/`: separate `/login` page; Stats (tiles + charts, list/grid, 1 min live to 24 h history), Fans (fan list with profile picker, profile list, editor with draggable graph points + live temp marker), Terminal, Actions.

Run: `npm run dev` (core + agent in tmux session `pcd`; `tmux attach -t pcd`, stop `tmux kill-session -t pcd`).
Bootstrap config: `~/.config/pc-dashboard/dev.env` (mode 600: `AGENT_TOKEN`, `ALLOW_ORIGIN`, `CORE_URL`). The login password is created in the browser on the first visit and changed in Settings.
Remote (tailnet only): `tailscale serve --bg --https=8300 http://127.0.0.1:8300` → https://bazzite-desktop.tailbebe9d.ts.net:8300 (off: `tailscale serve --https=8300 off`).

Tested 2026-12-05: login, live samples, history, actions, terminal relay (local + over the tailnet with wss), Origin check, REST command allow-list. Core ~93 MB / agent ~87 MB RSS, <0.5% CPU. **Fan curve mode not tested yet** (needs fan2/fan4 unmanaged in CoolerControl).

## Phase 3: architecture (2026-12-06)
Same features, rebuilt as modules with typed contracts. Details and layout: `CLAUDE.md`.
- Agent modules (`apps/agent/src/modules/<id>/`): sensors, fans, processes, terminal, actions, remote (slot). Fan headers, fans and drives are found automatically (nothing PC-specific in code).
- Core split into small files; settings sections with schemas (the Settings tab is built from them), SQLite migrations, per-minute history averages for long ranges.
- `npm run check` (TypeScript), `npm test` (fan safety rules, settings validation, averages).
- Test without touching the real fans: `AGENT_FANS_READONLY=1` (never writes pwm, never touches the fail-safe file).

## Phase 4: services (2026-12-06)
Task manager shows app names (ComfyUI, not "python") and "≈ N cores"; tabs show why a module can't run; terminal locks after idle minutes (password to unlock, shells keep running); activity log in Settings; PCs in Settings (own token per PC); typed REST replies (`apps/shared/api.ts`).

## Phase 5: React UI (`apps/web/`, 2026-12-06)
The plain-JS page was ported 1:1 to React + TypeScript (Vite, uPlot charts with hover values, xterm.js). `npm run build` makes `apps/web/dist`, which core serves; `npm run dev` also runs `vite build --watch`. Command results are typed in `apps/shared/commands.ts`, shared by agent and UI.

## Phase 6: install as services (2026-12-06)
**Linux, both on one PC (no sudo):**
```
git clone … && cd pc-dashboard && npm ci
packaging/linux/install.sh            # build + install core and agent as systemd user services
loginctl enable-linger $USER          # optional: start at boot, before login (fans + stats)
tailscale serve --bg --https=8300 http://127.0.0.1:8300   # open it on your tailnet
```
Open http://127.0.0.1:8300 and create the password. **Update:** `git pull && npm ci && packaging/linux/install.sh` (keeps the database and settings). **Remove:** `packaging/linux/install.sh --uninstall`.

| What | Where |
|---|---|
| App (built `.js`, web UI, `ws` + `node-pty`) | `~/.local/share/pc-dashboard/app/` |
| Database | `~/.local/share/pc-dashboard/pc-dashboard.db` |
| Bootstrap env (port, agent token, core URL) | `~/.config/pc-dashboard/pc-dashboard.env` (mode 600) |
| Units | `~/.config/systemd/user/pc-dashboard-{core,agent}.service` |
| Logs | `journalctl --user -u pc-dashboard-core -u pc-dashboard-agent -f` |

**Core in Docker / Podman instead:** put `AGENT_TOKEN=<random>` in `.env` next to `compose.yaml`, `docker compose up -d --build` (host network, listens on 127.0.0.1 only), then `packaging/linux/install.sh --agent-only` and put the same token in `pc-dashboard.env`. The agent always runs natively (hardware, shell, desktop).

The release runs plain `.js` (`npm run build:server` → `build/`), not `.ts`: ~70 MB per process instead of ~95 MB.
