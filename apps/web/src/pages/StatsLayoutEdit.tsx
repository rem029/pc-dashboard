// Live layout editing on the Stats page itself: the real blocks get a handle bar and are dragged where they should go.
// Pointer events (same code for mouse and touch; HTML5 drag and drop doesn't work on phones). Drag starts on a ⠿ handle
// only, so the page still scrolls with the finger elsewhere; near the window edges the page scrolls by itself.
// Keyboard: focus a handle, arrows move, Delete hides. Blocks not on the page wait in a tray as small live previews.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ask } from '../dialog.tsx';
import { errorText } from '../api.ts';
import { Err } from '../ui.tsx';
import { setLayout } from '../prefs.ts';
import {
  BLOCKS, WIDTHS, addRow, hideBlock, moveItem, moveItemToRow, moveRow, moveRowTo, placeBlock, removeItem, removeRow,
  setLabel, setWidth, unused, type BlockId, type Layout, type Spot, type Width,
} from '../statsLayout.ts';

type Drag = { kind: 'block'; id: BlockId } | { kind: 'row'; ri: number };
type Target = Spot | { hide: true } | { rowAt: number } | null;
type Change = (l: Layout) => void;

const EDGE = 70; // px from the window edge where auto-scroll starts
const same = (a: Target, b: Target) => JSON.stringify(a) === JSON.stringify(b);

export type Dnd = ReturnType<typeof useLayoutDrag>;

export function useLayoutDrag(layout: Layout, onChange: Change) {
  const [drag, setDrag] = useState<{ d: Drag; label: string } | null>(null);
  const [target, setTarget] = useState<Target>(null);
  const pos = useRef({ x: 0, y: 0 });
  const startY = useRef(0); // auto-scroll waits until the pointer moved, so grabbing near an edge doesn't scroll away
  const targetRef = useRef<Target>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);

  // While dragging: every frame, scroll near the edges and work out the drop target under the pointer.
  useEffect(() => {
    if (!drag) return;
    let raf = 0;
    const tick = () => {
      const { x, y } = pos.current;
      if (Math.abs(y - startY.current) > 12) {
        if (y < EDGE) window.scrollBy(0, -Math.ceil((EDGE - y) / 2.5));
        else if (y > window.innerHeight - EDGE) window.scrollBy(0, Math.ceil((y - window.innerHeight + EDGE) / 2.5));
      }
      const t = findTarget(drag.d, x, y, listRef.current);
      targetRef.current = t;
      setTarget((old) => (same(old, t) ? old : t));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [drag]);

  const drop = (d: Drag, t: Target) => {
    setDrag(null);
    setTarget(null);
    if (!t) return;
    if (d.kind === 'row') { if ('rowAt' in t) onChange(moveRowTo(layout, d.ri, t.rowAt)); return; }
    if ('hide' in t) onChange(hideBlock(layout, d.id));
    else if ('ri' in t || 'newRowAt' in t) onChange(placeBlock(layout, d.id, t));
  };

  // Pointer handlers, spread on every ⠿ handle.
  const grip = (d: Drag, label: string) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      pos.current = { x: e.clientX, y: e.clientY };
      startY.current = e.clientY;
      targetRef.current = null;
      setTarget(null);
      setDrag({ d, label });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      pos.current = { x: e.clientX, y: e.clientY };
      if (ghostRef.current) { ghostRef.current.style.left = `${e.clientX}px`; ghostRef.current.style.top = `${e.clientY}px`; }
    },
    onPointerUp: () => { if (drag) drop(drag.d, targetRef.current); },
    onPointerCancel: () => setDrag(null),
  });

  // Keyboard fallback; focus follows the moved thing.
  const refocus = (sel: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(sel)?.focus());
  const blockKey = (ri: number, ii: number, id: BlockId) => (e: KeyboardEvent) => {
    const moves: Record<string, () => Layout> = {
      ArrowLeft: () => moveItem(layout, ri, ii, -1), ArrowRight: () => moveItem(layout, ri, ii, 1),
      ArrowUp: () => moveItemToRow(layout, ri, ii, -1), ArrowDown: () => moveItemToRow(layout, ri, ii, 1),
      Delete: () => removeItem(layout, ri, ii), Backspace: () => removeItem(layout, ri, ii),
    };
    if (!moves[e.key]) return;
    e.preventDefault();
    onChange(moves[e.key]());
    refocus(`[data-grip="${id}"]`);
  };
  const rowKey = (ri: number) => (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    onChange(moveRow(layout, ri, dir));
    refocus(`[data-rowgrip="${ri + dir}"]`);
  };

  // Drop zone between rows (= new row for a block, new place for a row).
  const gap = (at: number) => {
    const on = target && ('newRowAt' in target ? target.newRowAt === at : 'rowAt' in target && target.rowAt === at);
    return <div className={`le-gap${on ? ' on' : ''}`} data-drop="gap" data-at={at} key={`gap${at}`} />;
  };
  // Index where a dragged block would land in row ri (-1 = not this row).
  const spotIn = (ri: number) => (target && 'ri' in target && target.ri === ri ? target.index : -1);
  const ghost = drag && <div className="le-ghost" ref={ghostRef} style={{ left: pos.current.x, top: pos.current.y }}>⠿ {drag.label}</div>;

  return {
    listRef, grip, blockKey, rowKey, gap, spotIn, ghost, layout, onChange,
    dragging: drag?.d.kind ?? null,
    liftedBlock: drag?.d.kind === 'block' ? drag.d.id : null,
    liftedRow: drag?.d.kind === 'row' ? drag.d.ri : null,
    hideOn: !!target && 'hide' in target,
  };
}

// What is under the pointer. Rows: the gap nearest by height. Blocks: a slot in a row (reading order, cells wrap),
// a gap between rows (= new row), a separator (= new row below it) or the tray (= hide).
function findTarget(d: Drag, x: number, y: number, list: HTMLElement | null): Target {
  if (!list) return null;
  if (d.kind === 'row') {
    const rows = [...list.querySelectorAll<HTMLElement>('[data-row]')];
    return { rowAt: rows.filter((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 < y; }).length };
  }
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
  if (!el) return null;
  const kind = el.dataset.drop;
  if (kind === 'tray') return { hide: true };
  if (kind === 'gap') return { newRowAt: Number(el.dataset.at) };
  if (kind === 'sep') return { newRowAt: Number(el.dataset.ri) + 1 };
  if (kind !== 'row') return null;
  const cells = [...el.querySelectorAll<HTMLElement>('[data-chip]')];
  let index = cells.findIndex((c) => { const r = c.getBoundingClientRect(); return y < r.top || (y <= r.bottom && x < r.left + r.width / 2); });
  if (index < 0) index = cells.length;
  return { ri: Number(el.dataset.ri), index };
}

// ---------- pieces the Stats page puts around its blocks while editing ----------

// Sticky bar at the top: what is going on + Save / Cancel.
export function EditBar({ draft, onChange, saveNames, close }: { draft: Layout; onChange: Change; saveNames: () => Promise<void>; close: () => void }) {
  const [err, setErr] = useState('');
  const save = async () => {
    try { await saveNames(); } catch (e) { setErr(`Names not saved: ${errorText(e)}`); return; }
    setLayout(draft);
    close();
  };
  const reset = async () => {
    if (!(await ask({ title: 'Reset the Stats layout?', body: 'The page goes back to the default layout on this device.', ok: 'Reset', danger: true }))) return;
    setLayout(null);
    close();
  };
  return (
    <>
      <div className="edit-bar">
        <span className="k grow">Editing layout</span>
        <button className="small" onClick={close}>Cancel</button>
        <button className="primary small" onClick={save}>Save</button>
      </div>
      <div className="edit-tools">
        <span className="hint grow">Drag a block by its ⠿ bar. Drop between rows for a new row. The layout is saved on this device only, part names on all devices.</span>
        <button className="small" onClick={() => onChange(addRow(draft, { type: 'row', items: [] }))}>+ Row</button>
        <button className="small" onClick={() => onChange(addRow(draft, { type: 'sep', label: '' }))}>+ Separator</button>
        <button className="small" onClick={reset}>Reset</button>
      </div>
      <Err msg={err} />
    </>
  );
}

// Handle bar on top of a block: drag, width, hide.
export function CellBar({ dnd, ri, ii, id, w }: { dnd: Dnd; ri: number; ii: number; id: BlockId; w: Width }) {
  const { layout, onChange } = dnd;
  return (
    <div className="cell-bar">
      <button type="button" className="grip" data-grip={id} aria-label={`${BLOCKS[id]}: drag to move, or use the arrow keys`}
        onKeyDown={dnd.blockKey(ri, ii, id)} {...dnd.grip({ kind: 'block', id }, BLOCKS[id])}>⠿ {BLOCKS[id]}</button>
      <select aria-label={`Width of ${BLOCKS[id]}`} value={w} onChange={(e) => onChange(setWidth(layout, ri, ii, e.target.value as Width))}>
        {WIDTHS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
      <button type="button" className="small x" aria-label={`Hide ${BLOCKS[id]}`} onClick={() => onChange(removeItem(layout, ri, ii))}>✕</button>
    </div>
  );
}

// Tab on the top left of a block row: drag the whole row, remove it (its blocks go to the tray).
export function RowTools({ dnd, ri, n }: { dnd: Dnd; ri: number; n: number }) {
  return (
    <div className="row-tools">
      <button type="button" className="grip" data-rowgrip={ri} aria-label={`Row ${n}: drag to move the row, or use the up and down arrows`}
        onKeyDown={dnd.rowKey(ri)} {...dnd.grip({ kind: 'row', ri }, `Row ${n}`)}>⠿ Row {n}</button>
      <button type="button" className="small x" aria-label={`Remove row ${n}`} onClick={() => dnd.onChange(removeRow(dnd.layout, ri))}>✕</button>
    </div>
  );
}

// A separator while editing: its label is a text box.
export function SepEdit({ dnd, ri, label }: { dnd: Dnd; ri: number; label: string }) {
  const { layout, onChange } = dnd;
  return (
    <div className={`lsep editable${dnd.liftedRow === ri ? ' lifted' : ''}`} data-row data-drop="sep" data-ri={ri}>
      <button type="button" className="grip" data-rowgrip={ri} aria-label="Separator: drag to move, or use the up and down arrows"
        onKeyDown={dnd.rowKey(ri)} {...dnd.grip({ kind: 'row', ri }, 'Separator')}>⠿</button>
      <input type="text" maxLength={40} placeholder="Separator label (optional)" value={label} onChange={(e) => onChange(setLabel(layout, ri, e.target.value))} />
      <button type="button" className="small x" aria-label="Remove separator" onClick={() => onChange(removeRow(layout, ri))}>✕</button>
    </div>
  );
}

// Blocks not on the page, shown as small live previews. Drag one onto the page, tap + to add it to the last row,
// or drop a block from the page here to hide it.
export function HiddenTray({ dnd, render }: { dnd: Dnd; render: (id: BlockId) => ReactNode }) {
  const { layout, onChange } = dnd;
  const free = unused(layout);
  const add = (id: BlockId) => {
    const last = layout.map((r, i) => (r.type === 'row' ? i : -1)).filter((i) => i >= 0).at(-1);
    onChange(last == null ? placeBlock(layout, id, { newRowAt: layout.length }) : placeBlock(layout, id, { ri: last, index: Infinity }));
  };
  return (
    <div className={`tray${dnd.hideOn ? ' on' : ''}`} data-drop="tray">
      <div className="tray-h">
        <span className="k">Not on the page</span>
        <span className="hint">{free.length ? 'Drag a block onto the page, or tap +. Drop a block here to hide it.' : 'Every block is on the page. Drop one here to hide it.'}</span>
      </div>
      {free.length > 0 && (
        <div className="tray-list">
          {free.map((id) => (
            <div className={`thumb${dnd.liftedBlock === id ? ' lifted' : ''}`} key={id}>
              <div className="cell-bar">
                <button type="button" className="grip" data-grip={id} aria-label={`${BLOCKS[id]}: drag onto the page`} {...dnd.grip({ kind: 'block', id }, BLOCKS[id])}>⠿ {BLOCKS[id]}</button>
                <button type="button" className="small x" aria-label={`Add ${BLOCKS[id]} to the last row`} onClick={() => add(id)}>+</button>
              </div>
              <div className="thumb-body" aria-hidden="true"><div className="thumb-zoom">{render(id)}</div></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
