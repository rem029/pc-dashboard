#!/usr/bin/env bash
# Give one user write access to chosen fan headers of one hwmon chip (udev rule, survives reboots).
# Usage: sudo packaging/linux/install-fan-access.sh <user> <chip> <header numbers...>
#   e.g. sudo packaging/linux/install-fan-access.sh rem029 nct6798 2 4 6
# The dashboard shows this exact command (with your user, chip and headers) on a fan that needs it.
# Rewrites the rule for that chip, so list every header of the chip you want writable.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
user="${1:?user}"; chip="${2:?chip name, e.g. nct6798}"; shift 2
[[ "$chip" =~ ^[a-z0-9_]+$ ]] || { echo "bad chip name: $chip"; exit 1; }
[ $# -gt 0 ] || { echo "name at least one header number, e.g. 2"; exit 1; }
files=""
for n in "$@"; do
  [[ "$n" =~ ^[0-9]{1,2}$ ]] || { echo "bad header number: $n"; exit 1; }
  files+=" pwm$n pwm${n}_enable"
done
group="$(id -gn "$user")"
stamp="$(date +%Y%m%d)"
rule="/etc/udev/rules.d/91-pc-dashboard-pwm-$chip.rules"
[ -f "$rule" ] && cp "$rule" "$rule.bak-$stamp"
# Rule from before 2026-12-06 (nct6798 only, one file): replaced by the per-chip file.
old=/etc/udev/rules.d/91-pc-dashboard-pwm.rules
if [ -f "$old" ] && grep -q "ATTR{name}==\"$chip\"" "$old"; then mv "$old" "$old.bak-$stamp"; fi
cat > "$rule" <<RULE
# pc-dashboard: let $user (group $group) drive these $chip fan headers:$files
SUBSYSTEM=="hwmon", ATTR{name}=="$chip", RUN+="/bin/sh -c 'cd /sys%p && chgrp $group$files && chmod g+w$files'"
RULE
udevadm control --reload
udevadm trigger --subsystem-match=hwmon
echo "done: $rule"
