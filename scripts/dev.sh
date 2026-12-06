#!/usr/bin/env bash
# Dev run: core + agent + web UI rebuild-on-save in tmux session "pcd" (look: tmux attach -t pcd, leave: Ctrl+B D, stop: tmux kill-session -t pcd).
# Secrets/bootstrap: ~/.config/pc-dashboard/dev.env (mode 600). Tailnet: tailscale serve --bg --https=8300 http://127.0.0.1:8300
set -euo pipefail
cd "$(dirname "$0")/.."
if systemctl --user is-active --quiet pc-dashboard-core pc-dashboard-agent; then
  echo "The installed services are running (same port, same fans). Stop them first:"
  echo "  systemctl --user stop pc-dashboard-agent pc-dashboard-core"
  exit 1
fi
tmux kill-session -t pcd 2>/dev/null || true
npm run build   # core serves apps/web/dist, so build once before it starts
tmux new-session -d -s pcd -n dev "npm run dev:core"
tmux split-window -t pcd:dev "sleep 1; npm run dev:agent"
tmux split-window -t pcd:dev "npm run build:watch"   # web UI: rebuilds on save, reload the browser
echo "running in tmux session pcd: http://127.0.0.1:8300  /  https://<this-pc>.<your-tailnet>.ts.net:8300 (after tailscale serve)"
