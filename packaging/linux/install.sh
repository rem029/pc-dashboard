#!/usr/bin/env bash
# Install or update from this checkout (instead of downloading a GitHub release):
# build the release tarball (scripts/package.sh), then install it with the normal installer (install.sh).
#   packaging/linux/install.sh [--agent-only | --uninstall]
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ "${1:-}" != --uninstall ]; then
  if tmux has-session -t pcd 2>/dev/null; then
    echo "The dev app is running (tmux session pcd). Stop it first: tmux kill-session -t pcd"; exit 1
  fi
  [ -d node_modules ] || npm ci
  scripts/package.sh
  export PCD_TARBALL="$PWD/$(ls release/pc-dashboard-linux-*.tar.gz | head -1)"
fi
bash install.sh "$@"
