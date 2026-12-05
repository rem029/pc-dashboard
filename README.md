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
1. `sudo cp packaging/linux/91-pc-dashboard-pwm.rules /etc/udev/rules.d/ && sudo udevadm control --reload && sudo udevadm trigger -s hwmon`
2. CoolerControl UI → fan2 + fan4 → set to unmanaged (only one controller at a time).
3. `node poc/fans.ts --write 60`. Ctrl+C or time-up restores the original mode. After `kill -9`: `node poc/fans.ts --restore`.
4. Afterwards: put fan2/fan4 back on the "Case fans (max CPU/GPU)" profile in CoolerControl.
