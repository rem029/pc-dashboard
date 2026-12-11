// PC specs: the names of the parts. Two places edit the same data (ui.specs, shared by all devices):
//   SpecsCard   Settings: every part, plus the ones a PC can't detect
//   TileNames   Stats -> Edit layout: the name(s) on that tile, saved with the layout
import { useState, type FormEvent } from 'react';
import { cleanValues, type SpecRow } from '../../../shared/specs.ts';
import type { BlockId } from '../statsLayout.ts';
import { errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { ask } from '../dialog.tsx';

const MAX = 120;
// Parts a PC can't report about itself; offered as empty rows.
const SUGGESTED = ['Case', 'Power supply', 'CPU cooler', 'Case fans'];

const withSuggested = (own: { label: string; value: string }[]) =>
  [...own, ...SUGGESTED.filter((l) => !own.some((r) => r.label === l)).map((label) => ({ label, value: '' }))];

// Text box for a found part; ↺ (only when changed) puts the found name back.
function NameInput({ row, value, set }: { row: SpecRow; value: string; set: (v: string) => void }) {
  return (
    <span className="name-input">
      <input type="text" maxLength={MAX} aria-label={`${row.label}: name`} placeholder={row.value} value={value} onChange={(e) => set(e.target.value)} />
      {value !== row.value && <button type="button" className="small" aria-label={`Reset ${row.label} to ${row.value}`} title={`Reset to ${row.value}`} onClick={() => set(row.value)}>↺</button>}
    </span>
  );
}

export function SpecsCard() {
  const { agentId, specEdits } = useApp();
  return (
    <div className="card">
      <div className="card-h"><h2>PC specs</h2>{agentId && <span className="badge">PC: {agentId}</span>}</div>
      {!agentId ? <p className="dim">No PC is online.</p>
        : !specEdits ? <p className="dim">Loading…</p> // never show an empty form: saving it would wipe the stored names
          : <SpecsForm key={agentId} />}
    </div>
  );
}

function SpecsForm() {
  const { agent, specEdits, setSpecEdits } = useApp();
  const found: SpecRow[] = agent?.specs ?? [];
  const [values, setValues] = useState(specEdits?.values ?? {});
  const [extra, setExtra] = useState(() => withSuggested(specEdits?.extra ?? []));
  const [msg, setMsg] = useState('');
  const setRow = (i: number, r: { label?: string; value?: string }) => setExtra(extra.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const rows = extra.map((r) => ({ label: r.label.trim() || 'Other', value: r.value.trim() })).filter((r) => r.value);
    const v = cleanValues(found, values);
    try { await setSpecEdits({ values: v, extra: rows }); setValues(v); setMsg('Saved.'); } catch (err) { setMsg(`Not saved: ${errorText(err)}`); }
  };
  const reset = async () => {
    if (!(await ask({ title: 'Reset the PC specs?', body: 'Every name goes back to the one found on this PC, and the parts you added (case, power supply, …) are removed, on all devices.', ok: 'Reset', danger: true }))) return;
    try { await setSpecEdits({ values: {}, extra: [] }); setValues({}); setExtra(withSuggested([])); setMsg('Reset.'); } catch (err) { setMsg(`Not reset: ${errorText(err)}`); }
  };
  return (
    <form className="specs-edit" onSubmit={submit}>
      <p className="hint">{found.length ? 'Found on this PC. Change any name; ↺ puts the found one back.' : 'This PC reported no specs (its agent may need an update).'}</p>
      {found.map((r) => (
        <div className="own" key={r.key}>
          <span>{r.label}</span>
          <NameInput row={r} value={values[r.key] ?? r.value} set={(v) => setValues({ ...values, [r.key]: v })} />
        </div>
      ))}
      <p className="hint">Parts a PC can't detect. Fill in what you have.</p>
      {extra.map((r, i) => (
        <div className="own" key={i}>
          <input type="text" maxLength={30} aria-label="Part" placeholder="Part" value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} />
          <input type="text" maxLength={MAX} aria-label={`${r.label || 'Part'}: name`} placeholder="Name or model" value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} />
        </div>
      ))}
      <div className="row">
        <button className="primary">Save</button>
        <button type="button" onClick={() => setExtra([...extra, { label: '', value: '' }])}>Add part</button>
        <button type="button" onClick={reset}>Reset all</button>
        <span className="hint" role="status">{msg}</span>
      </div>
    </form>
  );
}

// Which spec rows belong to a Stats tile.
const TILE_ROWS: Partial<Record<BlockId, (key: string) => boolean>> = {
  cpu: (k) => k === 'cpu',
  gpu: (k) => k === 'gpu',
  mem: (k) => k === 'ram',
  drives: (k) => k.startsWith('nvme-'),
};

// Name boxes on a tile while the layout is edited. names = typed so far, not saved yet.
export function TileNames({ id, names, set }: { id: BlockId; names: Record<string, string>; set: (n: Record<string, string>) => void }) {
  const { agent, specEdits } = useApp();
  const mine = TILE_ROWS[id];
  if (!mine || !specEdits) return null;
  return (
    <>
      {(agent?.specs ?? []).filter((r) => mine(r.key)).map((r) => (
        <div className="tile-name" key={r.key}>
          <NameInput row={r} value={names[r.key] ?? specEdits.values[r.key] ?? r.value} set={(v) => set({ ...names, [r.key]: v })} />
        </div>
      ))}
    </>
  );
}
