// Stats layout editor: drag and drop with pointer events (same code for mouse and touch; HTML5 drag and drop
// doesn't work on phones). Drag starts on a ⠿ handle only, so the page still scrolls with the finger elsewhere.
// While dragging near the top/bottom edge the page scrolls by itself. Keyboard: focus a handle, arrows move, Delete hides.
// Works on a draft the page shows live; Save stores it on this device (prefs.ts), Cancel drops it.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ask } from '../dialog.tsx';
import { setLayout } from '../prefs.ts';
import {
  BLOCKS, WIDTHS, addRow, flexFor, hideBlock, moveItem, moveItemToRow, moveRow, moveRowTo, placeBlock, removeItem, removeRow,
  setLabel, setWidth, unused, type BlockId, type Layout, type Spot, type Width,
} from '../statsLayout.ts';

type Drag = { kind: 'block'; id: BlockId } | { kind: 'row'; ri: number };
type Target = Spot | { hide: true } | { rowAt: number } | null;

const EDGE = 70; // px from the window edge where auto-scroll starts
const same = (a: Target, b: Target) => JSON.stringify(a) === JSON.stringify(b);

export function LayoutEditor({ draft, onChange, close }: { draft: Layout; onChange: (l: Layout) => void; close: () => void }) {
  const free = unused(draft);
  const blockRows = draft.map((r, i) => (r.type === 'row' ? i : -1)).filter((i) => i >= 0);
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
      const moved = Math.abs(y - startY.current) > 12;
      if (!moved) { /* not yet */ } else if (y < EDGE) window.scrollBy(0, -Math.ceil((EDGE - y) / 5));
      else if (y > window.innerHeight - EDGE) window.scrollBy(0, Math.ceil((y - window.innerHeight + EDGE) / 5));
      const t = findTarget(drag.d, x, y, listRef.current);
      targetRef.current = t;
      setTarget((old) => (same(old, t) ? old : t));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [drag]);

  // ---- pointer handlers, put on every ⠿ handle ----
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

  const drop = (d: Drag, t: Target) => {
    setDrag(null);
    setTarget(null);
    if (!t) return;
    if (d.kind === 'row') { if ('rowAt' in t) onChange(moveRowTo(draft, d.ri, t.rowAt)); return; }
    if ('hide' in t) onChange(hideBlock(draft, d.id));
    else if ('ri' in t || 'newRowAt' in t) onChange(placeBlock(draft, d.id, t));
  };

  // ---- keyboard fallback (focus follows the moved thing) ----
  const refocus = (sel: string) => requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(sel)?.focus());
  const blockKey = (ri: number, ii: number, id: BlockId) => (e: KeyboardEvent) => {
    const moves: Record<string, () => Layout> = {
      ArrowLeft: () => moveItem(draft, ri, ii, -1), ArrowRight: () => moveItem(draft, ri, ii, 1),
      ArrowUp: () => moveItemToRow(draft, ri, ii, -1), ArrowDown: () => moveItemToRow(draft, ri, ii, 1),
      Delete: () => removeItem(draft, ri, ii), Backspace: () => removeItem(draft, ri, ii),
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
    onChange(moveRow(draft, ri, dir));
    refocus(`[data-rowgrip="${ri + dir}"]`);
  };

  const addHidden = (id: BlockId) => {
    const last = blockRows.at(-1);
    onChange(last == null ? placeBlock(draft, id, { newRowAt: draft.length }) : placeBlock(draft, id, { ri: last, index: Infinity }));
  };
  const save = () => { setLayout(draft); close(); };
  const reset = async () => {
    if (!(await ask({ title: 'Reset the Stats layout?', body: 'The page goes back to the default layout on this device.', ok: 'Reset', danger: true }))) return;
    setLayout(null);
    close();
  };

  const draggingBlock = drag?.d.kind === 'block' ? drag.d.id : null;
  const draggingRow = drag?.d.kind === 'row' ? drag.d.ri : null;
  const gap = (at: number) => {
    const on = target && ('newRowAt' in target ? target.newRowAt === at : 'rowAt' in target && target.rowAt === at);
    return <div className={`le-gap${on ? ' on' : ''}`} data-drop="gap" data-at={at} key={`g${at}`} />;
  };

  return (
    <div className={`card layout-editor${drag ? ' dragging' : ''}${draggingBlock ? ' dragging-block' : ''}`}>
      <div className="card-h"><h2>Edit layout</h2></div>
      <p className="hint" style={{ margin: 0 }}>
        Drag <b>⠿</b> to move blocks and rows. Drop a block between rows for a new row, or on Hidden to hide it.
        Keyboard: arrows move, Delete hides. Saved on this device only; on narrow screens every block is full width.
      </p>

      <div className="le-list" ref={listRef}>
        {draft.flatMap((r, ri) => {
          const head = (title: string) => (
            <button type="button" className="grip" data-rowgrip={ri} aria-label={`${title}: drag to move the row, or use the up and down arrows`}
              onKeyDown={rowKey(ri)} {...grip({ kind: 'row', ri }, title)}>⠿ <span className="k">{title}</span></button>
          );
          const del = <button type="button" className="small x" aria-label="Remove row" onClick={() => onChange(removeRow(draft, ri))}>✕</button>;
          const cls = `le-row${draggingRow === ri ? ' lifted' : ''}`;
          const row = r.type === 'sep' ? (
            <div className={`${cls} sep`} key={ri} data-row data-drop="sep" data-ri={ri}>
              <div className="le-head">
                {head('Separator')}
                <input type="text" maxLength={40} placeholder="Label (optional)" value={r.label} onChange={(e) => onChange(setLabel(draft, ri, e.target.value))} />
                {del}
              </div>
            </div>
          ) : (() => {
            const spot = target && 'ri' in target && target.ri === ri ? target.index : -1;
            const n = blockRows.indexOf(ri);
            return (
              <div className={`${cls}${spot >= 0 ? ' drop-in' : ''}`} key={ri} data-row data-drop="row" data-ri={ri}>
                <div className="le-head">{head(`Row ${n + 1}`)}<span className="fill" />{del}</div>
                <div className="le-chips">
                  {r.items.map((it, ii) => (
                    <div key={it.id} data-chip style={flexFor(it.w, 8)}
                      className={`le-chip${draggingBlock === it.id ? ' lifted' : ''}${spot === ii ? ' drop-before' : ''}${spot === r.items.length && ii === r.items.length - 1 ? ' drop-after' : ''}`}>
                      <button type="button" className="grip" data-grip={it.id} aria-label={`${BLOCKS[it.id]}: drag to move, or use the arrow keys`}
                        onKeyDown={blockKey(ri, ii, it.id)} {...grip({ kind: 'block', id: it.id }, BLOCKS[it.id])}>⠿ {BLOCKS[it.id]}</button>
                      <select aria-label={`Width of ${BLOCKS[it.id]}`} value={it.w} onChange={(e) => onChange(setWidth(draft, ri, ii, e.target.value as Width))}>
                        {WIDTHS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                      </select>
                      <button type="button" className="small x" aria-label={`Hide ${BLOCKS[it.id]}`} onClick={() => onChange(removeItem(draft, ri, ii))}>✕</button>
                    </div>
                  ))}
                  {!r.items.length && <p className="dim empty">Empty row: drop a block here (dropped when saved).</p>}
                </div>
              </div>
            );
          })();
          return [gap(ri), row];
        })}
        {gap(draft.length)}
      </div>

      <div className={`le-tray${target && 'hide' in target ? ' on' : ''}`} data-drop="tray">
        <span className="k">Hidden</span>
        {free.map((id) => (
          <div className={`le-chip${draggingBlock === id ? ' lifted' : ''}`} key={id}>
            <button type="button" className="grip" data-grip={id} aria-label={`${BLOCKS[id]}: drag onto the page`} {...grip({ kind: 'block', id }, BLOCKS[id])}>⠿ {BLOCKS[id]}</button>
            <button type="button" className="small x" aria-label={`Add ${BLOCKS[id]} to the last row`} onClick={() => addHidden(id)}>+</button>
          </div>
        ))}
        {!free.length && <span className="dim">Drop a block here to hide it.</span>}
      </div>

      <div className="row" style={{ margin: 0 }}>
        <button className="small" onClick={() => onChange(addRow(draft, { type: 'row', items: [] }))}>+ Row</button>
        <button className="small" onClick={() => onChange(addRow(draft, { type: 'sep', label: '' }))}>+ Separator</button>
      </div>
      <div className="row" style={{ margin: 0 }}>
        <button className="primary small" onClick={save}>Save</button>
        <button className="small" onClick={close}>Cancel</button>
        <button className="small" style={{ marginLeft: 'auto' }} onClick={reset}>Reset to default</button>
      </div>

      {drag && <div className="le-ghost" ref={ghostRef} style={{ left: pos.current.x, top: pos.current.y }}>⠿ {drag.label}</div>}
    </div>
  );
}

// What is under the pointer. Rows: the gap nearest by height. Blocks: a slot in a row (reading order, chips wrap),
// a gap between rows (= new row), a separator (= new row below it) or the Hidden tray.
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
  const chips = [...el.querySelectorAll<HTMLElement>('[data-chip]')];
  let index = chips.findIndex((c) => { const r = c.getBoundingClientRect(); return y < r.top || (y <= r.bottom && x < r.left + r.width / 2); });
  if (index < 0) index = chips.length;
  return { ri: Number(el.dataset.ri), index };
}
