#!/usr/bin/env bash
# Give one user write access to chosen nct6798 fan headers (udev rule, survives reboots).
# Usage: sudo packaging/linux/install-fan-access.sh <user> fan2 fan4 [fan6 ...]
# The dashboard shows this exact command (with your user + fans) when a fan needs it.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
user="${1:?user}"; shift
[ $# -gt 0 ] || { echo "name at least one fan, e.g. fan2"; exit 1; }
files=""
for f in "$@"; do
  [[ "$f" =~ ^fan[1-7]$ ]] || { echo "bad fan: $f"; exit 1; }
  files+=" pwm${f#fan} pwm${f#fan}_enable"
done
group="$(id -gn "$user")"
rule=/etc/udev/rules.d/91-pc-dashboard-pwm.rules
[ -f "$rule" ] && cp "$rule" "$rule.bak-$(date +%Y%m%d)"
cat > "$rule" <<RULE
# pc-dashboard: let $user (group $group) drive these fan headers:$files
SUBSYSTEM=="hwmon", ATTR{name}=="nct6798", RUN+="/bin/sh -c 'cd /sys%p && chgrp $group$files && chmod g+w$files'"
RULE
udevadm control --reload
udevadm trigger --subsystem-match=hwmon
echo "done: $rule"
