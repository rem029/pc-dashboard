# pc-dashboard: notes for Claude

Self-built PC dashboard (stats, fans, processes, terminal, actions; remote control later), opened from phone / Legion Go over Tailscale.
Full plan + decisions: `~/.plans/pc-web-dashboard.md` (read it first). PC context: `~/CLAUDE.md`.

## Rules from the user
- **KISS.** Straightforward, easy to debug. No DRY-driven abstraction; some duplication is fine if each file stays readable.
- Explicit over clever, small files per module, typed contracts at boundaries (`apps/shared/protocol.ts`), log errors with context (`logger('tag')`).
- **Every service has settings**, set in the UI (Settings tab), never by editing files. A service declares a `Section` schema (`apps/shared/settings.ts`): core sections in `apps/core/src/settings.ts` (`CORE_SECTIONS`), agent modules in their `index.ts` (`settings` + `applySettings`). The Settings tab renders every section from the schema; nothing to add in the UI. Display choices shared by devices: `ui.*` keys (fan/drive names, hidden actions); device-only choices (theme, chart layout): localStorage.
- **Password**: created on the first visit (`/login` setup mode), stored as scrypt hash + salt in settings key `auth.password`, changed in Settings. Never in env files or code. `auth.*` keys are never exposed by the settings API.
- Tailnet only: bind `127.0.0.1`, publish with `tailscale serve` (never funnel, never 0.0.0.0). Runs as the user, no sudo.
- Neubrutalism UI based on https://portfolio.rem029.com/ (tokens at the top of `apps/web/src/style.css`), dark + light (goodr.com style), mobile-first.
- Don't start fan control on real fans or end processes without asking the user. Test with `AGENT_FANS_READONLY=1` (never writes pwm, never touches the fail-safe file `$XDG_RUNTIME_DIR/pc-dashboard-fans.json`, no migration).
- Never `pkill -f` by pattern while the dev app runs (it would hit the real agent = fans fall back); kill test processes by PID.
- **Other people will use this app without Claude.** Nothing PC-specific in code (hardware is auto-detected; this PC's names live in settings). Anything that can't be done or needs root must be explained **in the UI**: reason in plain words + the exact command with a Copy button (`<FixBox>` in `apps/web/src/ui.tsx`, `fix` field from the agent). The app never runs sudo. Scripts in `packaging/linux/` (e.g. `install-fan-access.sh <user> <chip> <header numbers>`).

## Layout (phase 5, 2026-12-06)
- `apps/shared/`: `protocol.ts` (Sample, Hello, command lists), `api.ts` (REST reply types), `commands.ts` (agent command results: fans state + config, processes, actions; the agent's return types use them), `settings.ts` (field schema, defaults, validation), `log.ts`.
- `apps/agent/src/` (runs on the PC as the user): `main.ts` (module list, command routing by name, 1 s loop), `connection.ts` (WebSocket + backoff), `settings.ts` (applies + caches module settings in `~/.config/pc-dashboard/agent-settings.json`), `hwmon.ts` (sysfs helpers).
  - `modules/<id>/index.ts` = `AgentModule { id, title, available(), commands, settings?, applySettings?, tick?, onDisconnect? }`; OS code in `linux.ts` (Windows later, phase 8).
  - `sensors/` (CPU Intel/AMD, amdgpu, every NVMe by model id `nvme-<model>`, every fan tach `<chip>-fanN`), `fans/` (`engine.ts` pure logic, `headers-linux.ts` detection + pwm I/O, `failsafe.ts`, `calibration.ts`, `store.ts` files + phase-2 migration), `processes/`, `terminal/`, `actions/`, `remote/` (slot, phase 7).
- `apps/core/src/`: `main.ts` (server + jobs), `env.ts` (bootstrap env), `db.ts` (SQLite + numbered migrations, `PRAGMA user_version`), `settings.ts`, `auth.ts`, `audit.ts`, `agents.ts` (hub, commands, settings push), `registry.ts` (registered PCs, one token each, hash stored), `browsers.ts` (live WS + terminal relay + idle lock), `history.ts` (raw 1 s + `samples_1m` averages), `routes.ts` (REST route table), `static.ts`, `http.ts`.
- `apps/core/src/static.ts` serves the web build `apps/web/dist` (one origin: cookies + WebSocket, no dev proxy). `/assets/*` cached forever (hashed names), pages no-cache.
- `apps/web/` (React 19 + TS, Vite, uPlot, xterm.js; `npm run build` → `dist/`, not committed): `index.html` + `login.html` (two entries).
  - `src/state.tsx` = one context (`useApp()`): live WebSocket (agents, samples, terminal messages), selected PC, `ui.*` display settings, core settings, fan/drive name helpers. `src/api.ts` = `api<T>()` + typed `cmd(agentId, 'fans.state')`. `src/prefs.ts` = device-only choices (theme, chart layout). `src/ui.tsx` = small pieces (Bar, TempChip, Seg, FixBox, Card). `src/LineChart.tsx` = uPlot wrapper.
  - `src/pages/`: `Stats`, `Processes` (+ `procs.ts` helpers), `Fans` (+ `CurveEditor`), `Terminal` (stays mounted when hidden, so shells survive tab switches), `Actions`, `Settings` (renders service sections from schemas). Own tiny router in `App.tsx` (pushState, one URL per page). No router/state libraries.
- `test/`: `node --test` unit tests. `poc/`: phase 1 proofs of concept (throwaway).

## Fan safety (same on every PC)
- Headers = every hwmon chip with `pwmN` + `pwmN_enable` + `fanN_input` (GPU drivers excluded; GPU fan shown read-only with the reason).
- A header is read-only until "Test control" passed **and** the user turned on "Allow control". No profile = not managed (BIOS).
- Unreadable sensor → 100 %. CPU ≥ panicCpu or GPU junction ≥ panicGpu (fans settings) → 100 %. Never below the floor (hard floor, calibrated floor, pump floor for headers marked "pump").
- Original `pwmN_enable`/`pwmN` saved before the first write and restored on unassign, exit, crash, write error, next start.
- This PC (migrated 2026-12-06): `nct6798-fan2`/`-fan4` allowed (hand-tested in phase 2), `nct6798-fan6` = pump. GPU (RX 9070) fan can't be controlled: `pwm1` read-only, no `pwm1_enable`; only `amdgpu.ppfeaturemask` overdrive (not built).

## Run / debug
- `npm run dev` → builds the web UI, then core + agent + `vite build --watch` in tmux session `pcd` (edit UI → reload browser) (`tmux attach -t pcd`; stop `tmux kill-session -t pcd`). Node 26 runs `.ts` directly.
- `npm run check` (tsc for node code + `apps/web`) and `npm test` before calling something done. `npm run build` for the UI.
- Bootstrap env (no password!): `~/.config/pc-dashboard/dev.env` (mode 600): `AGENT_TOKEN`, `ALLOW_ORIGIN`, `CORE_URL`. `LOG_LEVEL=debug` (or `DEBUG=1`) logs messages.
- Local http://127.0.0.1:8300, tailnet https://bazzite-desktop.tailbebe9d.ts.net:8300 (`tailscale serve --bg --https=8300 http://127.0.0.1:8300`).
- Test without touching the real DB/fans: copy the DB (`VACUUM INTO`), `PORT=8399 DB_PATH=<copy> AGENT_TOKEN=x node apps/core/src/main.ts` + `CORE_URL=ws://127.0.0.1:8399/agent AGENT_TOKEN=x AGENT_FANS_READONLY=1 node apps/agent/src/main.ts`; kill both by PID.
- Screenshots without installing a browser: `playwright-core` in `/tmp/pwc` + `executablePath: /var/lib/flatpak/app/com.google.Chrome/current/active/files/extra/chrome`, args `--headless=new --no-sandbox`.
- Memory (2026-12-06): core ~96 MB, agent ~94 MB RSS. Bare Node 26 = 52 MB, running `.ts` directly adds ~14 MB (type stripper); V8 heap flags save only ~2 MB. Fix = ship built `.js` in the release (phase 6).

## Next
0. **Decided 2026-12-06: remote control (phase 7) comes BEFORE phase 6.** Start with a view-only proof of concept (portal ScreenCast → PipeWire → vah264enc → webrtcbin, shown in a dashboard tab on the phone), then input (portal RemoteDesktop over a data channel, touch gestures), then monitor picker. Design: `~/.plans/pc-web-dashboard.md` → "Remote control design (own)". Commit the phase-5 work first (still uncommitted), then branch `remote`.
   Services today: nothing starts at boot. The dev app runs by hand in tmux `pcd`; linger is off. Phase 6 adds systemd user units (+ optional `loginctl enable-linger` so core/agent/fans run before login; remote still needs a logged-in desktop).
1. Built 2026-12-06, **not yet tried by the user**: calibration, manual slider, spinning-range mapping, Test control + Allow control, pump flag.
2. Phase 4 (items in the plan) done 2026-12-06: process app names + "≈ N cores", tabs follow agent capabilities, terminal idle lock (Settings → Terminal, default 15 min), activity log card, PCs card (per-PC tokens; this PC still uses the bootstrap AGENT_TOKEN, switch to its own token when convenient), typed REST replies. Processes "End" tested by the user (idle ComfyUI).
3. Phase 5 (2026-12-06): **1:1 port to React + TS done** (branch `phase-5`) and **live in the dev app** (core restarted alone; `vite build --watch` pane added to tmux `pcd`). Impeccable plugin installed (user-level); `PRODUCT.md` (init) + `DESIGN.md` + `.impeccable/design.json` (document; North Star "The Control Panel", bold but calm, pressable = shadow) written 2026-12-06. Critique 2026-12-06: 23/40, 33 findings (snapshot `.impeccable/critique/`). **Polish pass 1 done 2026-12-06** (not committed): own dialogs (`apps/web/src/dialog.tsx`, `await ask({title, body, ok, danger})`, no window.confirm/alert left), errors inline at the spot (`<Err>` in ui.tsx), fan profile pick is staged (Apply/Cancel), Pump-off asks, power actions name the PC + say what is lost (agent `ActionInfo.warn` = destructive), stale data greys Stats + "no data" chip, phone Processes = card rows, Copy → "Copied ✓", 44px buttons on touch, nav wraps, 12px text min, Rename on each Fans row (same `ui.fans` labels as Stats → Customize). Next: the P2s left from the critique (Stats status strip F7, status colours as decoration F8, quiet End buttons F9, grouped Actions F17, Settings regrouping F14, terminal key bar F15, jargon F12); DESIGN.md: add the dialog component + 12/13/18px to the type ramp.
