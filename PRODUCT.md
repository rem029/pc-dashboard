# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Primary: the owner of the PC (one person), checking on and running their own gaming/dev PC from another device or from the PC itself. Opened on a phone (couch, or away from home over Tailscale), a Legion Go handheld (often while streaming a game from the PC), a desktop browser, and left open on an always-on spare screen.

Later: other PC owners who self-host it without help. Not the focus yet, but the code and the UI must already work for them (nothing PC-specific, every limitation explained in the UI).

## Product Purpose
A self-hosted web dashboard for one or more PCs: live and historical stats (CPU, GPU, memory, power, drive temps, fans), own fan control, a task manager, a browser terminal, quick actions, and later its own remote control. It replaces a pile of separate tools (CoolerControl UI, Beszel, RustDesk/Moonlight for quick jobs) with one place.

Success: a glance tells whether the PC is healthy, and the common jobs (fix a fan, end a stuck app, run a command, sleep or reboot) take a few taps from any device. Health checking and acting on the PC matter equally.

## Positioning
Self-built, tailnet-only, runs as the user with no root: an agent on each PC plus a core server, both owned end to end. Fan control has its own safety model (test before allow, floors, panic temps, fail-safe restore). Anything that needs root is shown in the UI with the reason and the exact command to copy, never run by the app.

## Operating Context
- Reached only over Tailscale (core binds 127.0.0.1, published with `tailscale serve`). One password, created on the first visit.
- Live data arrives every second over a WebSocket; history from SQLite (raw 1 s, then per-minute averages).
- Often used next to a running game (Legion Go streaming, PC under load) and as a passive monitor on an always-on screen.
- One URL per page: /stats, /processes, /fans, /terminal, /actions, /settings.

## Capabilities and Constraints
- Pages: Stats, Processes, Fans (profiles: fixed / graph curve / mix; calibration; manual slider), Terminal (tabs, idle lock), Actions, Settings (every service has a section rendered from its schema; PCs and tokens; activity log).
- Multiple PCs: one agent per PC, picked in the header. Linux first; Windows agent later (phase 8); remote control is the last phase.
- Stack: React 19 + TypeScript, Vite, uPlot, xterm.js; no router or state libraries. Served by core from `apps/web/dist`.
- Code rules: KISS, small readable files, typed contracts in `apps/shared/`.
- Destructive or risky actions (fan takeover, ending processes, reboot) always ask first. Currently with the browser's confirm(); own dialogs are planned.
- Undecided: alerts (ntfy/Telegram), PWA install, multi-PC overview page.

## Brand Commitments
- Name: "PC Dash" (header), "PC Dashboard" (page titles).
- Neubrutalism based on the owner's portfolio https://portfolio.rem029.com/ (dark), with goodr.com as the reference for light mode. Dark + light, auto from the device with a manual override. Mobile-first. (Binding, set by the owner; tokens live in `apps/web/src/style.css`.)
- Plain, friendly wording: "Cool / Warm / Hot", "≈ 2 cores", reasons in plain words.

## Evidence on Hand
Real live data from the owner's PC (i7-14700K, RX 9070, nct6798 fan headers, three NVMe drives). No users other than the owner yet: no testimonials or usage numbers exist.

## Product Principles
1. A glance first: health is readable in one look, details one tap away.
2. Safe by default: nothing touches hardware or ends work without a clear confirm; failures fall back to the safe state.
3. Explain, don't hide: anything unavailable says why and how to fix it, with the exact command.
4. Works everywhere it is opened: phone, handheld, desktop, always-on screen.
5. Generic code, personal setup: this PC's names and choices live in settings, not in code.
