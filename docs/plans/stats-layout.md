# Plan: configurable Stats layout (branch `feat/stats-layout`)

Asked 2026-12-07. The user can arrange the Stats page: make rows, pick how much width each block takes, add separators, move/hide blocks. The default layout is today's page, except **Fans + Top processes move below History**.

## Decisions
- **Stored per device** (localStorage key `statsLayout`), like the chart List/Grid view: a phone and a desktop want different layouts. (Possible later: "use on all devices" via a `ui.*` setting.)
- **Blocks** (one each, max once on the page): `cpu`, `gpu`, `mem`, `power`, `drives` (the 5 tiles, split out of `Tiles`), `fans`, `procs`, `history` (whole History section incl. range select + List/Grid; per-chart blocks would need the range lifted to page level, so not now).
- A block not placed anywhere = hidden; the editor's "Add" list offers it again. New blocks added in a later version also show up there (not auto-inserted into saved layouts).
- **Widths**: Auto (shares the free space), ¼ ⅓ ½ ⅔ ¾ Full. Under ~700px every block is full width.
- **Separator**: a row with an optional label (max 40 chars), drawn as a thick hairline + uppercase label.
- **Editor = drag and drop** (changed 2026-12-07 at the user's request): pointer events, same code for mouse and touch (HTML5 DnD doesn't work on phones). Drag starts on a ⠿ handle (`touch-action: none`) so the page still scrolls elsewhere; ghost label floats above the finger; auto-scroll near the window edges once the pointer has moved. Drop a block in a row (marker), in the gap between rows (= new row), on a separator (= new row below) or on the Hidden tray (= hide); rows drag by their own handle. Keyboard: arrows move, Delete hides. Width select + ✕ on each chip; chips sized like on the page. Model: `placeBlock`, `hideBlock`, `moveRowTo`, `flexFor` in `statsLayout.ts`. Gaps keep one height (growing them on drag start shifted the drop targets under the finger).
- GPU block renders nothing when the PC has no GPU (`sample.gpu` missing). Before the first sample, tile blocks show "Waiting for the first reading…".
- `stale` greying stays on tiles + fans only (as today).

## Done (2026-12-07, steps 1-6 + 8)
- Steps 1-5 built as planned; check + 21 tests + build pass; screenshot-checked (desktop, editor, phone) on a test instance (port 8399, DB copy, fans read-only).
- `apps/web/src/statsLayout.ts`: pure model, no React/storage: `BLOCKS`, `WIDTHS`, `FRACTION`, types `Item`/`Row`/`Layout`, `DEFAULT_LAYOUT`, `cleanLayout(v, keepEmpty)` (validates stored JSON: unknown ids/widths dropped, duplicates dropped), `unused()`, moves `moveRow`, `removeRow`, `addRow`, `setLabel`, `addItem`, `removeItem`, `setWidth`, `moveItem`, `moveItemToRow` (all return a new layout).

## To do
1. `apps/web/src/prefs.ts`: `getLayout()` (cache parsed value per raw string, so `useSyncExternalStore` gets a stable object; bad JSON → default), `setLayout(l | null)` (null = remove = default), `useLayout()`. Import from `./statsLayout.ts`.
2. `apps/web/src/pages/Stats.tsx`:
   - Split `Tiles` into `CpuTile`, `GpuTile`, `MemTile`, `PowerTile`, `DrivesTile` (each `{ s: Sample }`, same markup as now).
   - `Block({ id, go })` switch → component; wraps tiles/fans in `stale` class.
   - Page: top row with an "Edit layout" button; render `draft ?? useLayout()`: block row = `<div className="lrow">` with cells `<div className="lcell" style={widthStyle(w)}>`; separator = `<div className="lsep"><span>{label}</span></div>`. History: drop its `marginTop: 22`.
   - Keep the stale note at the top.
3. `apps/web/src/pages/StatsLayoutEditor.tsx`: the editor described above, working on a draft (`useState<Layout>(cleanLayout(current, true))`), `onChange(draft)` for the live preview, Save → `setLayout`, Reset → `setLayout(null)`.
4. CSS (`apps/web/src/style.css`):
   - `.layout { display: flex; flex-direction: column; gap: 14px; }`
   - `.lrow { display: flex; flex-wrap: wrap; gap: 14px; align-items: stretch; }` `.lcell > .card { height: 100%; margin-top: 0; }`
   - auto: `flex: 1 1 230px`; fraction f: `flex: 0 0 calc(f * 100% - 14px * (1 - f))` (fills exactly when fractions add up to 1).
   - `@media (max-width: 700px) { .lcell { flex: 1 1 100% !important; } }`
   - `.lsep`: flex row, label uppercase muted (like `h3`), line `border-top: var(--bw) solid var(--border)`.
   - Editor: reuse `.custom`-like look; 44px buttons on touch already global.
5. `test/stats-layout.test.ts` (`node --test`): `cleanLayout` (garbage → default, duplicates/unknown dropped, bad width → auto, empty rows dropped unless keepEmpty), `moveItemToRow` skips separators, `addItem` refuses a placed block, `unused`.
6. `npm run check`, `npm test`, `npm run build`; screenshot check with a **dev app on another port + DB copy + `AGENT_FANS_READONLY=1`** (see CLAUDE.md "Don't touch the installed release"). Never touch the installed services.
7. Commit on `feat/stats-layout`, push, PR (user merges). Ship as beta per the release rule.
8. Note in `CLAUDE.md` (web layout section): Stats layout = `statsLayout.ts` + `prefs.ts` + `StatsLayoutEditor.tsx`.

## Note
The branch was created with `git switch -c feat/stats-layout origin/main`, so it tracks `origin/main`: push with `git push -u origin feat/stats-layout` to fix the upstream.
