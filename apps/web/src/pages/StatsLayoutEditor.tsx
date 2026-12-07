// Stats layout editor: buttons only (no drag and drop, works on the phone). Works on a draft the page shows live;
// Save stores it on this device (prefs.ts), Cancel drops it.
import { ask } from '../dialog.tsx';
import { setLayout } from '../prefs.ts';
import {
  BLOCKS, WIDTHS, addItem, addRow, moveItem, moveItemToRow, moveRow, removeItem, removeRow, setLabel, setWidth, unused,
  type BlockId, type Layout, type Width,
} from '../statsLayout.ts';

export function LayoutEditor({ draft, onChange, close }: { draft: Layout; onChange: (l: Layout) => void; close: () => void }) {
  const free = unused(draft);
  const blockRows = draft.map((r, i) => (r.type === 'row' ? i : -1)).filter((i) => i >= 0);
  const save = () => { setLayout(draft); close(); };
  const reset = async () => {
    if (!(await ask({ title: 'Reset the Stats layout?', body: 'The page goes back to the default layout on this device.', ok: 'Reset', danger: true }))) return;
    setLayout(null);
    close();
  };

  return (
    <div className="card layout-editor">
      <div className="card-h"><h2>Edit layout</h2></div>
      <p className="hint" style={{ margin: '0 0 10px' }}>
        Saved on this device only. Auto blocks share the free space of their row. On narrow screens every block takes the full width.
      </p>
      {draft.map((r, ri) => {
        const rowTools = (
          <span className="tools">
            <button className="small" aria-label="Move row up" disabled={ri === 0} onClick={() => onChange(moveRow(draft, ri, -1))}>↑</button>
            <button className="small" aria-label="Move row down" disabled={ri === draft.length - 1} onClick={() => onChange(moveRow(draft, ri, 1))}>↓</button>
            <button className="small" aria-label="Remove row" onClick={() => onChange(removeRow(draft, ri))}>✕</button>
          </span>
        );
        if (r.type === 'sep') return (
          <div className="le-row sep" key={ri}>
            <div className="le-head">
              <span className="k">Separator</span>
              <input type="text" maxLength={40} placeholder="Label (optional)" value={r.label} onChange={(e) => onChange(setLabel(draft, ri, e.target.value))} />
              {rowTools}
            </div>
          </div>
        );
        const n = blockRows.indexOf(ri);
        return (
          <div className="le-row" key={ri}>
            <div className="le-head"><span className="k">Row {n + 1}</span>{rowTools}</div>
            {r.items.map((it, ii) => (
              <div className="le-item" key={it.id}>
                <span className="name">{BLOCKS[it.id]}</span>
                <select aria-label={`Width of ${BLOCKS[it.id]}`} value={it.w} onChange={(e) => onChange(setWidth(draft, ri, ii, e.target.value as Width))}>
                  {WIDTHS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
                <span className="tools">
                  <button className="small" aria-label="Move left" disabled={ii === 0} onClick={() => onChange(moveItem(draft, ri, ii, -1))}>←</button>
                  <button className="small" aria-label="Move right" disabled={ii === r.items.length - 1} onClick={() => onChange(moveItem(draft, ri, ii, 1))}>→</button>
                  <button className="small" aria-label="Move to the row above" disabled={n === 0} onClick={() => onChange(moveItemToRow(draft, ri, ii, -1))}>↑</button>
                  <button className="small" aria-label="Move to the row below" disabled={n === blockRows.length - 1} onClick={() => onChange(moveItemToRow(draft, ri, ii, 1))}>↓</button>
                  <button className="small" aria-label={`Hide ${BLOCKS[it.id]}`} onClick={() => onChange(removeItem(draft, ri, ii))}>✕</button>
                </span>
              </div>
            ))}
            {!r.items.length && <p className="dim" style={{ margin: 0 }}>Empty row (dropped when saved).</p>}
            {free.length > 0 && (
              <select aria-label={`Add a block to row ${n + 1}`} value="" onChange={(e) => onChange(addItem(draft, ri, e.target.value as BlockId))}>
                <option value="">+ Add block…</option>
                {free.map((id) => <option key={id} value={id}>{BLOCKS[id]}</option>)}
              </select>
            )}
          </div>
        );
      })}
      {free.length > 0 && <p className="hint">Hidden: {free.map((id) => BLOCKS[id]).join(', ')}.</p>}
      <div className="row">
        <button className="small" onClick={() => onChange(addRow(draft, { type: 'row', items: [] }))}>+ Row</button>
        <button className="small" onClick={() => onChange(addRow(draft, { type: 'sep', label: '' }))}>+ Separator</button>
      </div>
      <div className="row" style={{ marginBottom: 0 }}>
        <button className="primary small" onClick={save}>Save</button>
        <button className="small" onClick={close}>Cancel</button>
        <button className="small" style={{ marginLeft: 'auto' }} onClick={reset}>Reset to default</button>
      </div>
    </div>
  );
}
