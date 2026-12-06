#!/usr/bin/env bash
# Install or update pc-dashboard as systemd user services (no sudo). Run it again after `git pull` to update.
#   packaging/linux/install.sh               core + agent on this PC
#   packaging/linux/install.sh --agent-only  agent only (core runs elsewhere, e.g. Docker: see compose.yaml)
#   packaging/linux/install.sh --uninstall   stop + remove the services (keeps the database and settings)
#
# What goes where:
#   ~/.local/share/pc-dashboard/app/              the built app (plain .js, web UI, production node_modules)
#   ~/.local/share/pc-dashboard/pc-dashboard.db   the database (core)
#   ~/.config/pc-dashboard/pc-dashboard.env       bootstrap env (port, agent token, core URL), mode 600
#   ~/.config/systemd/user/pc-dashboard-{core,agent}.service
set -euo pipefail
cd "$(dirname "$0")/../.."
REPO="$PWD"
SHARE="$HOME/.local/share/pc-dashboard"
APP="$SHARE/app"
CONF="$HOME/.config/pc-dashboard"
ENV_FILE="$CONF/pc-dashboard.env"
UNITS="$HOME/.config/systemd/user"
mode="${1:-all}"

if [ "$mode" = "--uninstall" ]; then
  systemctl --user disable --now pc-dashboard-agent.service pc-dashboard-core.service 2>/dev/null || true
  rm -f "$UNITS/pc-dashboard-core.service" "$UNITS/pc-dashboard-agent.service"
  systemctl --user daemon-reload
  echo "Services removed. Kept: $SHARE (app + database) and $CONF (settings). Delete them by hand to remove everything."
  exit 0
fi
case "$mode" in all|--agent-only) ;; *) echo "unknown option: $mode"; exit 1 ;; esac

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node not found. Install Node 24 or newer first."; exit 1; }
major="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 24 ] || { echo "Node $major is too old (needs 24+ for node:sqlite)."; exit 1; }
if tmux has-session -t pcd 2>/dev/null; then
  echo "The dev app is running (tmux session pcd). Stop it first: tmux kill-session -t pcd"; exit 1
fi

echo "== build"
[ -d node_modules ] || npm ci
npm run build            # web UI -> apps/web/dist
rm -rf build
npx tsc -p tsconfig.build.json   # server code -> build/ (.js)

echo "== copy to $APP"
mkdir -p "$SHARE"
NEW="$SHARE/app.new"
rm -rf "$NEW"
cp -a build "$NEW"
mkdir -p "$NEW/apps/web" "$NEW/apps/agent/src/modules/remote"
cp -a apps/web/dist "$NEW/apps/web/dist"
cp -a apps/agent/src/modules/remote/helper.py "$NEW/apps/agent/src/modules/remote/"
cp -a package.json package-lock.json "$NEW/"
cp -a node_modules "$NEW/node_modules"   # reuses the already built node-pty (no compiler needed)
(cd "$NEW" && npm prune --omit=dev --no-audit --no-fund >/dev/null)
rm -rf "$APP.old"
[ -d "$APP" ] && mv "$APP" "$APP.old"
mv "$NEW" "$APP"
rm -rf "$APP.old" build

echo "== bootstrap env $ENV_FILE"
mkdir -p "$CONF"
if [ ! -f "$ENV_FILE" ]; then
  umask 077
  cat > "$ENV_FILE" <<EOF
# pc-dashboard bootstrap env (the only settings outside the UI). Restart the services after a change:
#   systemctl --user restart pc-dashboard-core pc-dashboard-agent
PORT=8300
# Token this PC's agent uses to talk to core. For other PCs, register them in Settings -> PCs instead.
AGENT_TOKEN=$(head -c 24 /dev/urandom | base64 | tr -d '/+=')
CORE_URL=ws://127.0.0.1:8300/agent
EOF
  echo "created (new random agent token)"
else
  echo "kept the existing one"
fi
chmod 600 "$ENV_FILE"

echo "== systemd user units"
mkdir -p "$UNITS"
if [ "$mode" = all ]; then
  cat > "$UNITS/pc-dashboard-core.service" <<EOF
[Unit]
Description=pc-dashboard core (web UI, API, database)
After=network-online.target

[Service]
EnvironmentFile=$ENV_FILE
Environment=DB_PATH=$SHARE/pc-dashboard.db
WorkingDirectory=$APP
ExecStart=$NODE apps/core/src/main.js
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
fi
cat > "$UNITS/pc-dashboard-agent.service" <<EOF
[Unit]
Description=pc-dashboard agent (sensors, fans, terminal, actions, remote)
After=pc-dashboard-core.service

[Service]
EnvironmentFile=$ENV_FILE
WorkingDirectory=$APP
ExecStart=$NODE apps/agent/src/main.js
# Always come back: the agent runs the fan curves. While it is down, the BIOS has the fans (fail-safe restore).
Restart=always
RestartSec=2
TimeoutStopSec=10

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
units="pc-dashboard-agent.service"
[ "$mode" = all ] && units="pc-dashboard-core.service $units"
systemctl --user enable $units >/dev/null
systemctl --user restart $units
sleep 2
systemctl --user --no-pager --lines=0 status $units | grep -E "●|Active:" || true

echo
echo "Done. Open http://127.0.0.1:$(grep -oP '^PORT=\K\d+' "$ENV_FILE" || echo 8300)"
echo "Logs:     journalctl --user -u pc-dashboard-core -u pc-dashboard-agent -f"
echo "Stop:     systemctl --user stop pc-dashboard-agent pc-dashboard-core"
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
  echo
  echo "The services start when you log in. To start them at boot (fans + stats before login), run once:"
  echo "  loginctl enable-linger $USER"
fi
