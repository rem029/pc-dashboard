#!/usr/bin/env bash
# pc-dashboard installer (Linux, no sudo). Installs or updates core + agent as systemd user services.
#
#   curl -fsSL https://github.com/rem029/pc-dashboard/releases/latest/download/install.sh | bash
#
# Options (after `bash -s --` when piped):  --agent-only   agent only, core runs on another PC or in Docker
#                                           --uninstall    stop + remove the services (keeps data + settings)
# Env:  PCD_VERSION=v0.6.0         install that release instead of the latest
#       PCD_TARBALL=<file.tar.gz>  install a local build (scripts/package.sh) instead of downloading
#       PCD_CORE_URL, PCD_AGENT_TOKEN  for --agent-only on a new PC (Settings -> PCs shows both)
#
# Installs to:  ~/.local/share/pc-dashboard/app/ (app) + pc-dashboard.db (database)
#               ~/.config/pc-dashboard/pc-dashboard.env (bootstrap env, mode 600)
#               ~/.config/systemd/user/pc-dashboard-{core,agent}.service
set -euo pipefail

REPO="rem029/pc-dashboard"
SHARE="$HOME/.local/share/pc-dashboard"
APP="$SHARE/app"
CONF="$HOME/.config/pc-dashboard"
ENV_FILE="$CONF/pc-dashboard.env"
UNITS="$HOME/.config/systemd/user"

say() { printf '\033[1m== %s\033[0m\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

mode="all"
for a in "$@"; do
  case "$a" in
    --agent-only) mode="agent" ;;
    --uninstall) mode="uninstall" ;;
    -h|--help) sed -n '2,16p' "$0" 2>/dev/null || echo "see https://github.com/$REPO"; exit 0 ;;
    *) die "unknown option: $a" ;;
  esac
done

if [ "$mode" = uninstall ]; then
  systemctl --user disable --now pc-dashboard-agent.service pc-dashboard-core.service 2>/dev/null || true
  rm -f "$UNITS/pc-dashboard-core.service" "$UNITS/pc-dashboard-agent.service"
  systemctl --user daemon-reload
  echo "Services removed. Kept: $SHARE (app + database) and $CONF (settings). Delete them by hand to remove everything."
  exit 0
fi

# ---- checks ----
[ "$(uname -s)" = Linux ] || die "this installer is for Linux (Windows comes later)"
[ "$(id -u)" != 0 ] || die "run it as your normal user, not root (it installs user services)"
command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1 \
  || die "needs systemd user services (systemctl --user)"
for c in curl tar sha256sum; do command -v "$c" >/dev/null || die "$c not found"; done
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  die "needs Node 24 or newer. Install it with nvm:
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash
  then open a new terminal: nvm install --lts   and run this installer again"
fi
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) die "no release build for $(uname -m)" ;; esac
asset="pc-dashboard-linux-$arch.tar.gz"
if [ "$mode" = agent ] && [ ! -f "$ENV_FILE" ]; then
  [ -n "${PCD_CORE_URL:-}" ] && [ -n "${PCD_AGENT_TOKEN:-}" ] \
    || die "--agent-only on a new PC needs PCD_CORE_URL and PCD_AGENT_TOKEN (register the PC in Settings -> PCs)"
fi

# ---- get the tarball ----
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if [ -n "${PCD_TARBALL:-}" ]; then
  say "using local build $PCD_TARBALL"
  cp "$PCD_TARBALL" "$tmp/$asset"
else
  version="${PCD_VERSION:-latest}"
  if [ "$version" = latest ]; then base="https://github.com/$REPO/releases/latest/download"
  else base="https://github.com/$REPO/releases/download/$version"; fi
  say "downloading $asset ($version)"
  if ! curl -fsSL -o "$tmp/$asset" "$base/$asset" || ! curl -fsSL -o "$tmp/$asset.sha256" "$base/$asset.sha256"; then
    # Private repo: the GitHub CLI can download with your login.
    command -v gh >/dev/null || die "download failed ($base/$asset)"
    say "plain download failed, trying the GitHub CLI (gh)"
    tag=(); [ "$version" != latest ] && tag=("$version")
    gh release download "${tag[@]}" -R "$REPO" -p "$asset" -p "$asset.sha256" -D "$tmp" --clobber || die "download failed"
  fi
  (cd "$tmp" && sha256sum -c --quiet "$asset.sha256") || die "checksum does not match, not installing"
fi

# ---- install the app (swap in the new folder only when it's complete) ----
mkdir -p "$SHARE"
rm -rf "$SHARE/app.new"
mkdir "$SHARE/app.new"
tar -xzf "$tmp/$asset" -C "$SHARE/app.new" --strip-components=1
new_version="$("$NODE" -p "require('$SHARE/app.new/package.json').version")"
old_version="$([ -f "$APP/package.json" ] && "$NODE" -p "require('$APP/package.json').version || 'unknown'" || echo none)"
say "installing pc-dashboard $new_version (was: $old_version)"
rm -rf "$SHARE/app.old"
[ -d "$APP" ] && mv "$APP" "$SHARE/app.old"
mv "$SHARE/app.new" "$APP"
rm -rf "$SHARE/app.old"

# ---- bootstrap env (kept on updates) ----
mkdir -p "$CONF"
if [ ! -f "$ENV_FILE" ]; then
  if [ "$mode" = agent ]; then token="$PCD_AGENT_TOKEN"; url="$PCD_CORE_URL"
  else token="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"; url="ws://127.0.0.1:8300/agent"; fi
  (umask 077; cat > "$ENV_FILE" <<EOF
# pc-dashboard bootstrap env (the only settings outside the UI). After a change:
#   systemctl --user restart pc-dashboard-core pc-dashboard-agent
PORT=8300
# Token this PC's agent uses to talk to core. Other PCs: register them in Settings -> PCs.
AGENT_TOKEN=$token
CORE_URL=$url
EOF
)
  say "created $ENV_FILE"
fi
chmod 600 "$ENV_FILE"

# ---- systemd user units (rewritten every time: picks up a new node path after a Node upgrade) ----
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
units=(pc-dashboard-agent.service)
[ "$mode" = all ] && units=(pc-dashboard-core.service "${units[@]}")
systemctl --user enable "${units[@]}" >/dev/null 2>&1
systemctl --user restart "${units[@]}"
sleep 2
for u in "${units[@]}"; do printf '  %-28s %s\n' "$u" "$(systemctl --user is-active "$u")"; done

port="$(sed -n 's/^PORT=//p' "$ENV_FILE")"
echo
echo "pc-dashboard $new_version is running."
[ "$mode" = all ] && echo "  Open:   http://127.0.0.1:${port:-8300}  (first visit: create your password)"
[ "$mode" = all ] && echo "  Phone:  tailscale serve --bg --https=${port:-8300} http://127.0.0.1:${port:-8300}  (tailnet only)"
echo "  Logs:   journalctl --user -u pc-dashboard-core -u pc-dashboard-agent -f"
echo "  Update: run this installer again"
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
  echo
  echo "The services start when you log in. To start them at boot (fans + stats before login), run once:"
  echo "  loginctl enable-linger $USER"
fi
