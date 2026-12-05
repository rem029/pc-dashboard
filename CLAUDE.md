# pc-dashboard: notes for Claude

Self-built PC dashboard (stats, fans, processes, terminal, actions; remote control later), opened from phone / Legion Go over Tailscale.
Full plan + decisions: `~/.plans/pc-web-dashboard.md` (read it first). PC context: `~/CLAUDE.md`.

## Rules from the user
- **KISS.** Straightforward, easy to debug. No DRY-driven abstraction; some duplication is fine if each file stays readable.
- Explicit over clever, small files per module, typed contracts at boundaries, log errors with context.
- **Every service has settings**, set in the UI (Settings tab), never by editing files. Core services: `app` settings in SQLite (validated in `validateApp`, core/src/main.ts); display choices: `ui.*` keys; device-only choices (theme, chart layout): localStorage. A new service = new section in `apps/core/public/settings.js` + defaults + validation.
- **Password**: created on the first visit (`/login` setup mode), stored as scrypt hash + salt in settings key `auth.password`, changed in Settings. Never in env files or code. `auth.*` keys are never exposed by the settings API.
- Tailnet only: bind `127.0.0.1`, publish with `tailscale serve` (never funnel, never 0.0.0.0). Runs as the user, no sudo.
- Neubrutalism UI based on https://portfolio.rem029.com/ (tokens at the top of `apps/core/public/style.css`), dark + light (goodr.com style), mobile-first.
- Don't start fan control on real fans or end processes without asking the user.
- **Other people will use this app without Claude.** Anything that can't be done (a sensor/fan the driver won't let us control) or needs root (udev rule, sudo) must be explained **in the UI**: the reason in plain words + the exact command to run, with a Copy button (`fixBox()` in `fans.js`, `fix` field from the agent). The app itself never runs sudo. Ship such scripts in `packaging/linux/` (e.g. `install-fan-access.sh <user> fan2 fan4 [fan6]`).

## Hardware limits found (2026-12-06)
- fan2 + fan4: controllable (udev rule gives the user write access).
- fan6 (AIO, maybe the pump): writable by the chip, but needs the udev rule (`install-fan-access.sh ... fan6`), then "Test control" must pass before "Allow control"; never below 50%, no calibration.
- GPU fan (RX 9070, amdgpu): **can't be controlled**. `pwm1` is read-only, no `pwm1_enable`, `fan1_enable` gives EINVAL, no `gpu_od/fan_ctrl` (overdrive is off). Only path: kernel arg `amdgpu.ppfeaturemask=0xffffffff` + reboot, then write `gpu_od/fan_ctrl/fan_curve` (root). Not built.
- Teach-first: say what a command does; the user likes to learn.

## Layout (phase 2 = "make it work", messy on purpose)
- `apps/agent/src/` (runs on the PC as the user): `main.ts` (WebSocket to core, command switch), `sensors.ts`, `fans.ts` (CoolerControl-style profiles, fail-safe restore, config cache `~/.config/pc-dashboard/agent-fans.json`), `processes.ts`, `terminal.ts` (node-pty), `actions.ts` (allow-list).
- `apps/core/src/main.ts`: HTTP + REST + WebSocket, auth + sessions (SQLite), samples/history, settings, audit log. DB `data/pc-dashboard.db`.
- `apps/core/public/`: plain JS, no build: `app.js` (shared + Stats + Actions), `fans.js`, `processes.js`, `terminal.js`, `settings.js`, `login.html`, `style.css`.
- `poc/`: phase 1 proofs of concept (throwaway).

## Run / debug
- `npm run dev` → core + agent in tmux session `pcd` (`tmux attach -t pcd`; stop `tmux kill-session -t pcd`). Node 26 runs `.ts` directly.
- Bootstrap env (no password!): `~/.config/pc-dashboard/dev.env` (mode 600): `AGENT_TOKEN`, `ALLOW_ORIGIN`, `CORE_URL`.
- Local http://127.0.0.1:8300, tailnet https://bazzite-desktop.tailbebe9d.ts.net:8300 (`tailscale serve --bg --https=8300 http://127.0.0.1:8300`).
- Test without touching the real DB: `PORT=8399 DB_PATH=/tmp/x.db AGENT_TOKEN=x node apps/core/src/main.ts`.
- Screenshots without installing a browser: `playwright-core` in /tmp + `executablePath: /var/lib/flatpak/app/com.google.Chrome/current/active/files/extra/chrome`, args `--headless=new --no-sandbox`.

## Next
1. ~~Test fan curve mode on real fans~~ passed 2026-12-06 (dashboard controls fan2/fan4; CoolerControl leaves them unmanaged). Built 2026-12-06, **not yet tried by the user**: calibration (fan2/fan4), manual slider, spinning-range mapping, fan6 Test control + Allow control (fan6 needs the sudo command shown in the UI first).
2. Phase 3: clean architecture (modules/providers, settings schemas per module, rollups `samples_1m`, memory tuning: each process ~93 MB now, target total <100 MB idle-ish), then phases 4-9 per the plan.
3. Open question: user mentioned "Impeccable" (design skill?), ask.
