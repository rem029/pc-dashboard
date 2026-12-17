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

## Connect it

No key and nothing to set up in the dashboard. The widget works on the PC that runs the dashboard (core) and shows that PC.

1. Add **PC Dashboard** to your desktop (full view) or to a panel (small icon with the CPU temperature; click it for the full view).
2. Right-click it → **Configure PC Dashboard…** → the address is `http://127.0.0.1:8301` by default. Click **Test**.

How it stays private: the dashboard answers the widget on its own port, `127.0.0.1:8301`, which only programs on this PC can reach.
Never publish that port with `tailscale serve` (the normal dashboard port is published, so it can't tell local programs from the tailnet).
The port only gives live numbers: it can't change fans, end processes, run actions, open a terminal or edit settings.
Requests from web pages (with an `Origin` header) are refused.

- Other port: set `DISPLAY_PORT=<port>` in the dashboard env file (`~/.config/pc-dashboard/pc-dashboard.env`), restart it, and put the same port in the widget. `DISPLAY_PORT=0` turns the widget port off.
- Which PC: the agent named like this computer (`hostname`); if none, the only connected agent. A PC that runs only the agent (dashboard on another PC) can't show the widget yet.
