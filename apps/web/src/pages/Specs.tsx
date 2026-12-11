// PC specs: the names of the parts. Two places edit the same data (ui.specs, shared by all devices):
//   SpecsCard   Settings: every part, plus the ones a PC can't detect
//   TileNames   Stats -> Edit layout: the name(s) on that tile, saved with the layout
import { useState, type FormEvent } from 'react';
import { cleanValues, type SpecRow } from '../../../shared/specs.ts';
import type { BlockId } from '../statsLayout.ts';
import { errorText } from '../api.ts';
import { useApp } from '../state.tsx';

const MAX = 120;
// Parts a PC can't report about itself; offered as empty rows.
const SUGGESTED = ['Case', 'Power supply', 'CPU cooler', 'Case fans'];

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
  const [extra, setExtra] = useState(() => {
    const own = specEdits?.extra ?? [];
    return [...own, ...SUGGESTED.filter((l) => !own.some((r) => r.label === l)).map((label) => ({ label, value: '' }))];
  });
  const [msg, setMsg] = useState('');
  const setRow = (i: number, r: { label?: string; value?: string }) => setExtra(extra.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const rows = extra.map((r) => ({ label: r.label.trim() || 'Other', value: r.value.trim() })).filter((r) => r.value);
    const v = cleanValues(found, values);
    try { await setSpecEdits({ values: v, extra: rows }); setValues(v); setMsg('Saved.'); } catch (err) { setMsg(`Not saved: ${errorText(err)}`); }
  };
  return (
    <form className="specs-edit" onSubmit={submit}>
      <p className="hint">{found.length ? 'Found on this PC. Change any name; clear it to get the found one back.' : 'This PC reported no specs (its agent may need an update).'}</p>
      {found.map((r) => (
        <label key={r.key}>
          <span>{r.label}</span>
          <input type="text" maxLength={MAX} placeholder={r.value} value={values[r.key] ?? r.value} onChange={(e) => setValues({ ...values, [r.key]: e.target.value })} />
        </label>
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
        <input key={r.key} className="tile-name" type="text" maxLength={MAX} aria-label={`${r.label}: name`} placeholder={r.value}
          value={names[r.key] ?? specEdits.values[r.key] ?? r.value} onChange={(e) => set({ ...names, [r.key]: e.target.value })} />
      ))}
    </>
  );
}
