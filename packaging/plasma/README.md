<!-- Installation, setup and security notes for the KDE Plasma 6 PC Dashboard widget. -->
# PC Dashboard — KDE Plasma 6 widget

A read-only KDE Plasma 6 desktop widget (Qt 6 / QML only) that shows live stats, 60-second usage charts, fan speeds, drive space, temperatures and firing alerts from your **PC Dashboard** (`GET /api/display`). It suits a narrow desktop sidebar, a grid card widget or an inside-case LCD screen (such as `1920×462`).

## Install, update and remove

Run from the repository root (no `sudo` needed — installs into `~/.local/share/plasma/plasmoids/`):

```bash
# Install
kpackagetool6 -t Plasma/Applet -i packaging/plasma/io.github.rem029.pcdashboard

# Update after pulling changes
kpackagetool6 -t Plasma/Applet -u packaging/plasma/io.github.rem029.pcdashboard

# Remove
kpackagetool6 -t Plasma/Applet -r io.github.rem029.pcdashboard
```

After an update, restart Plasma (`systemctl --user restart plasma-plasmashell`) if the desktop keeps the old QML loaded.

## Connect it to your dashboard

1. Open your PC Dashboard in the browser and go to **Settings → Desktop widget**.
2. Click **Turn on (make key)** and copy the `pcdw_…` key (it is shown only once).
3. Add **PC Dashboard** to your desktop or panel, right-click it → **Configure PC Dashboard…**, paste the dashboard address (default `http://127.0.0.1:8300`, or your Tailscale HTTPS URL for another PC) and the key, then click **Test**.

## Key storage and permissions

Plasma saves widget settings as plain readable text in your user configuration (`~/.config/plasma-org.kde.plasma.desktop-appletsrc`), so any program running as your Linux user can read this key. By design, the widget key can **only read live display numbers** from `/api/display` — it cannot change fan profiles, end processes, run actions, open a terminal or edit settings, and you can revoke or replace it at any time under **Settings → Desktop widget**.
