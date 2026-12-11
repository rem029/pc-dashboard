---
name: PC Dash
description: Self-hosted control panel for your own PCs, neubrutalist, dark and light.
colors:
  ink-bg: "#0e0f12"
  panel: "#17191e"
  panel-inset: "#22252b"
  bone: "#e8e6e1"
  stone: "#a3a19a"
  signal-sky: "#a5e1ff"
  link-blue: "#1cb0fc"
  caution-straw: "#dcd894"
  lilac: "#d4a8ec"
  alarm-coral: "#ff7a7a"
  ok-mint: "#9be59b"
  paper-bg: "#fff4e0"
  paper-panel: "#ffffff"
  paper-inset: "#fff9ee"
  print-ink: "#111111"
  print-muted: "#5d5a52"
  paper-sky: "#8fd3ff"
  paper-yellow: "#ffd84d"
  paper-lilac: "#c9a0ff"
  paper-red: "#ff6464"
  paper-green: "#6fdc8c"
typography:
  display:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.1
  headline:
    fontFamily: "Space Grotesk, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    letterSpacing: "0.06em"
  title:
    fontFamily: "Space Grotesk, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Space Grotesk, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    letterSpacing: "0.08em"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    fontFeature: "tnum"
rounded:
  md: "6px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "10px"
  lg: "14px"
  xl: "22px"
components:
  button:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.bone}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary:
    backgroundColor: "{colors.signal-sky}"
    textColor: "{colors.ink-bg}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-danger:
    backgroundColor: "{colors.alarm-coral}"
    textColor: "{colors.print-ink}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-small:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.bone}"
    rounded: "{rounded.md}"
    padding: "4px 10px"
  card:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.bone}"
    rounded: "{rounded.md}"
    padding: "14px"
  list-item:
    backgroundColor: "{colors.panel-inset}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
  chip-cool:
    backgroundColor: "{colors.signal-sky}"
    textColor: "{colors.print-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "4px 9px"
  chip-warm:
    backgroundColor: "{colors.caution-straw}"
    textColor: "{colors.print-ink}"
    rounded: "{rounded.pill}"
    padding: "4px 9px"
  chip-hot:
    backgroundColor: "{colors.alarm-coral}"
    textColor: "{colors.print-ink}"
    rounded: "{rounded.pill}"
    padding: "4px 9px"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.bone}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
---

# Design System: PC Dash

## Overview

**Creative North Star: "The Control Panel"**

PC Dash looks like a sturdy hardware control panel for your own machine: labelled readouts in a monospace face, chunky keys that physically press in, and status lights that say Cool, Warm or Hot. It is neubrutalism taken from the owner's portfolio (dark) and goodr.com (light): solid outlines, hard offset shadows, flat bold fills, caps headings, no gradients and no blur.

The tone is **bold but calm**. Everything has a thick outline and a confident shape, but color is spent on meaning: a status, a selected control, a warning. A screen of healthy readings is mostly ink and bone with sky-blue accents, so the one coral chip that turns Hot is impossible to miss, including on an always-on screen or a handheld at arm's length.

Light mode is the same panel printed on warm paper: black ink lines, thicker borders (3px) and deeper shadows (5px), brighter fills.

**Key Characteristics:**
- Solid 2px outlines (3px in light), 6px corners, pills for chips and bars.
- Hard offset shadows with no blur, meaning "this is a panel" or "you can press this".
- Numbers always in JetBrains Mono with tabular figures; headings and labels in Space Grotesk caps.
- Status colors are a fixed vocabulary: sky = cool/normal, straw = warm, coral = hot/danger, mint = OK/spinning.
- Mobile-first, flowing grids; dense but never cramped.

## Colors

A dark ink-and-bone base with a small set of flat signal colors; light mode swaps to paper and print ink with brighter fills.

### Primary
- **Signal Sky** (dark `signal-sky`, light `paper-sky`): the main accent. Primary buttons, the selected tab or segment, sorted table column, selected list row, default bar fill, chart line for CPU, the "Cool" chip and the card shadow color in dark mode.

### Secondary
- **Lilac** (`lilac` / `paper-lilac`): second data series. GPU charts, fan rpm bars, VRAM bar. Never used for controls.
- **Link Blue** (`link-blue`): links and the power chart line.

### Tertiary
- **Caution Straw** (`caution-straw` / `paper-yellow`): "Warm" chips, warning banners, 70–89 % usage bars, and the focus ring.
- **Alarm Coral** (`alarm-coral` / `paper-red`): "Hot" chips, 90 %+ usage bars, danger buttons (End, Delete, Reboot), errors, the GPU hotspot chart.
- **OK Mint** (`ok-mint` / `paper-green`): "Live", "Spinning", "Online" chips and the memory chart.

### Neutral
- **Ink Background** (`ink-bg` / `paper-bg`): page background. The terminal always stays on ink, even in light mode.
- **Panel** (`panel` / `paper-panel`): cards, header, buttons, inputs.
- **Panel Inset** (`panel-inset` / `paper-inset`): rows inside a card, bar tracks, chart and curve backgrounds, chart grid lines.
- **Bone** (`bone` / `print-ink`): text and every outline.
- **Stone** (`stone` / `print-muted`): secondary text, hints, units, axis labels.

### Named Rules
**The Status Vocabulary Rule.** Sky, straw, coral and mint mean cool, warm, hot and OK everywhere. Never use them as decoration, and never invent a fifth status color.

**The Dark-Text-On-Fill Rule.** Text on any bright fill (chips, primary and danger buttons, warning banners) is near-black (`print-ink`) in both themes.

## Typography

**Display Font:** Space Grotesk (with system-ui)
**Body Font:** Inter (with system-ui)
**Label/Mono Font:** JetBrains Mono (with ui-monospace), for every number

**Character:** Space Grotesk caps give the panel its stamped-label voice; Inter keeps prose quiet; JetBrains Mono makes readouts line up like instrument digits.

### Hierarchy
- **Display** (JetBrains Mono 700, 34px, 28px on phones, line-height 1.1): the big readout on a stat tile ("49 % busy"), with the unit in 15px stone.
- **Headline** (Space Grotesk 700, 15px, caps, 0.06em): card titles ("FANS", "TOP PROCESSES").
- **Title** (Space Grotesk 700, 18px, caps): the PC Dash brand block. Login title 34px.
- **Body** (Inter 400, 15px, 1.45): everything else; table cells 14px; hints 12px stone.
- **Label** (Space Grotesk 700, 11–12px, caps, 0.08–0.1em): chips, badges, tile captions, table headers, nav buttons.
- **Mono** (JetBrains Mono, tabular figures): values in key-value lists, table numbers, chart current value (18px 700), commands in fix boxes (12px).

### Named Rules
**The Instrument Digits Rule.** Any number that changes live is set in JetBrains Mono with tabular figures, so readouts don't jitter as values tick.

## Layout

Mobile-first. On a phone the header is one row (PC picker, connection chip, theme, log out; no brand) and the page tabs wrap, smaller, so every tab stays visible. Content sits in a 12px page gutter.

- **Tiles:** auto-fill grid, columns at least 230px, 14px gap.
- **Two-up cards:** auto-fit grid, columns at least 300px (Fans + Top processes, Alerts).
- **Charts:** one per row (List) or an auto-fill grid of at least 280px (Grid), chosen per device.
- **Rhythm:** 8px inside lists, 10px between controls in a row, 14px between cards and grid cells, 22px before a new page section.
- Below 520px: tile readouts drop to 28px and low-value table columns hide.

## Elevation & Depth

Depth is drawn, not lit: a hard offset shadow with zero blur in the shadow color (sky in dark mode, ink in light mode). There are no blurred shadows, gradients or translucent layers.

### Shadow Vocabulary
- **Panel** (`box-shadow: 4px 4px 0 var(--shadow)`, 5px in light): cards, the terminal frame.
- **Key** (same as panel; 3px on small buttons): every button at rest.
- **Key hover** (`translate(-1px,-1px)` and shadow +1px): the key lifts toward you.
- **Key pressed** (`translate(4px,4px)`, shadow 0): the key is pushed flat into the panel.
- **Banner** (`4px 4px 0 var(--border)`): warning banner, brand block (3px).

### Named Rules
**The Pressable Shadow Rule.** A hard shadow means "this is a panel" or "you can press this". Rows, chips, inputs and segmented buttons have no shadow. Pressing a key pushes it flat.

## Shapes

Gently rounded rectangles (6px) for every panel, row, button and input; full pills (999px) for chips, badges and bar tracks; circles only for the status dot and curve points. Borders are always solid and the same weight on a screen (2px dark, 3px light), except the dashed divider above an inline edit panel and 1px hairlines between table rows.

## Components

### Buttons
- **Shape:** gently rounded (6px), solid outline, hard key shadow.
- **Default:** panel fill, bone text, Space Grotesk 700 with slight tracking.
- **Primary / selected:** signal-sky fill, dark text ("Save", "+ New profile", active tab).
- **Danger:** coral fill, dark text (End, Delete, Remove, actions that ask first).
- **Small:** 4px 10px, 13px, 3px shadow, used inside cards and rows.
- **Hover / Focus / Active:** lifts 1px on hover; pressed flat on active; focus is a 3px outline 2px out (`--focus`: straw in dark, ink in light, where straw is too faint).

### Segmented control
- A row of buttons sharing outlines, no shadow, no press movement; the chosen one is signal-sky (Auto/Dark/Light, List/Grid, By app/Every process).

### Chips
- **Style:** pill, outline, 11px caps label, dark text on a status fill (Cool, Warm, Hot, OK) or an inset fill with stone text for "off" (Stopped, No data). The connection chip carries a small status dot.

### Cards / Containers
- **Corner Style:** 6px. **Background:** panel. **Shadow:** panel shadow. **Border:** solid outline. **Padding:** 14px; login card 22px.
- Card header: caps title on the left, a small button or badge on the right.

### Collapsible card (Settings)
- Full width, stacked in one column under group headings (Space Grotesk 700, 20px), 10px apart. Closed by default, open ones remembered per device.
- **Header:** 48px bar, chevron + caps title on the left; chips on the right say what is inside without opening it (On/Off, "not saved", the PC). A chip never shows a state that isn't known yet.
- **Hover:** inset fill. **Focus:** the normal ring. **Open:** a solid line under the header, which sticks to the top while the card is in view.
- Form fields stay at most 560px wide, help text 60ch. A second form inside is set off by the dashed divider.

### List rows
- Inset fill, outline, 6px, no shadow; name in Inter 600 with a 12px stone sub-line; optional bar, mono value and chip on the right. Selected row turns signal-sky.

### Inputs / Fields
- **Style:** panel fill, outline, 6px, same padding as buttons. Labels sit above in 13px 600.
- **Focus:** 3px outline (`--focus`). Checkboxes and range sliders use the signal-sky accent.

### Navigation
- Page tabs are full buttons in caps; the current page is signal-sky. A page whose module can't run on the selected PC is dimmed and struck through, and the page shows a straw banner with the reason and fix.

### Readout tile (signature)
- Caption in label caps with a status chip on the right, big mono readout with a small stone unit, a pill bar, then a key-value list in mono.

### Fix box (signature)
- A command the user must run (sudo) in a mono inset with an outline, next to a small Copy button. Used wherever the app can't do something itself.

## Do's and Don'ts

### Do:
- **Do** keep outlines solid and one weight per theme (2px dark, 3px light).
- **Do** use hard offset shadows only on cards, banners and buttons, with zero blur.
- **Do** set live numbers in JetBrains Mono with tabular figures.
- **Do** spend color on status and selection; leave healthy screens mostly ink, bone and sky.
- **Do** put dark text on every bright fill.

### Don't:
- **Don't** use gradients, blur, glassmorphism or soft drop shadows.
- **Don't** use the status colors (sky, straw, coral, mint) as decoration.
- **Don't** add shadows to rows, chips, inputs or segmented controls.
- **Don't** theme the terminal: it stays ink with bone text in both modes.
