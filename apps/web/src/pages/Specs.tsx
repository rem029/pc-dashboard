// PC specs: the names of the parts. Two places edit the same data (ui.specs, shared by all devices):
//   SpecsCard   Settings: a list of every part; Edit turns it into a form (plus the parts a PC can't detect)
//   TileNames   Stats -> Edit layout: the name(s) on that tile, saved with the layout
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { cleanValues, type SpecEdits, type SpecRow } from '../../../shared/specs.ts';
import type { BlockId } from '../statsLayout.ts';
import { errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { ask } from '../dialog.tsx';
import { Err } from '../ui.tsx';
import { useUnsaved } from '../unsaved.tsx';

const MAX = 120;
// Parts a PC can't report about itself; the form always has a box for them.
const SUGGESTED = ['Case', 'Power supply', 'CPU cooler', 'Case fans'];

// Text box for a found part. Once changed: the found name below it, and ↺ puts that back. No id = no visible label.
function NameInput({ row, value, set, id }: { row: SpecRow; value: string; set: (v: string) => void; id?: string }) {
  const changed = value !== row.value;
  return (
    <div className="name-input">
      <input id={id} type="text" maxLength={MAX} aria-label={id ? undefined : `${row.label}: name`} placeholder={row.value} value={value} onChange={(e) => set(e.target.value)} />
      {changed && <button type="button" className="small" aria-label={`Reset ${row.label} to ${row.value}`} title="Back to the found name" onClick={() => set(row.value)}>↺</button>}
      {changed && <span className="found">Found: {row.value}</span>}
    </div>
  );
}

export function SpecsCard() {
  const { agentId, specEdits } = useApp();
  return (
    <div className="card specs-card">
      <div className="card-h"><h2>PC specs</h2>{agentId && <span className="badge">PC: {agentId}</span>}</div>
      {!agentId ? <p className="dim">No PC is online.</p>
        : !specEdits ? <p className="dim">Loading…</p> // never show an empty form: saving it would wipe the stored names
          : <Specs key={agentId} />}
    </div>
  );
}

function Specs() {
  const { specs, specEdits } = useApp();
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState(''); // what the form did last
  if (editing) return <SpecsForm close={(m) => { setMsg(m); setEditing(false); }} />;
  const missing = SUGGESTED.filter((l) => !specEdits?.extra.some((r) => r.label === l));
  return (
    <>
      {specs.length
        ? <dl className="specs">{specs.map((r) => <div key={r.key}><dt>{r.label}</dt><dd>{r.value}{r.detail && <small>{r.detail}</small>}</dd></div>)}</dl>
        : <p className="dim">This PC reported no specs (its agent may need an update). You can still add parts yourself.</p>}
      {missing.length > 0 && <p className="hint">Not listed, because a PC can't detect them: {missing.join(', ')}. Press Edit to add them.</p>}
      <div className="row">
        <button type="button" autoFocus={msg !== ''} onClick={() => setEditing(true)}>Edit</button>
        <span className="hint" role="status">{msg}</span>
      </div>
    </>
  );
}

type Added = { id: number; label: string; value: string };

function SpecsForm({ close }: { close: (msg: string) => void }) {
  const { agent, specEdits, setSpecEdits } = useApp();
  const found: SpecRow[] = agent?.specs ?? [];
  const extra = specEdits?.extra ?? [];
  const first = (label: string) => extra.findIndex((r) => r.label === label);
  const [values, setValues] = useState(specEdits?.values ?? {});
  const [suggested, setSuggested] = useState<Record<string, string>>(() => Object.fromEntries(SUGGESTED.map((l) => [l, extra[first(l)]?.value ?? ''])));
  const [added, setAdded] = useState<Added[]>(() => extra.map((r, i) => ({ ...r, id: i })).filter((r) => !SUGGESTED.includes(r.label) || first(r.label) !== r.id));
  const [err, setErr] = useState('');

  const toSave = (): SpecEdits => ({
    values: cleanValues(found, values),
    extra: [...SUGGESTED.map((label) => ({ label, value: suggested[label] })), ...added]
      .map((r) => ({ label: r.label.trim() || 'Other', value: r.value.trim() })).filter((r) => r.value),
  });
  const now = JSON.stringify(toSave());
  const [start] = useState(now);
  const unsaved = now !== start;
  useUnsaved(unsaved ? 'The PC specs you changed are not saved yet.' : '');

  // The Edit button is gone now: keep the keyboard here (the form, not a box: that would open a phone's keyboard).
  const form = useRef<HTMLFormElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => form.current?.focus({ preventScroll: true }), []);

  const setRow = (id: number, r: Partial<Added>) => setAdded(added.map((x) => (x.id === id ? { ...x, ...r } : x)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try { await setSpecEdits(toSave()); close('Saved.'); } catch (x) { setErr(`Not saved: ${errorText(x)}`); }
  };
  const reset = async () => {
    if (!(await ask({ title: 'Reset the PC specs?', body: 'Every name goes back to the one found on this PC, and the parts you added (case, power supply, …) are removed, on all devices.', ok: 'Reset', danger: true }))) return;
    try { await setSpecEdits({ values: {}, extra: [] }); close('Reset.'); } catch (x) { setErr(`Not reset: ${errorText(x)}`); }
  };
  return (
    <form className="specs-edit" ref={form} tabIndex={-1} aria-label="Edit PC specs" onSubmit={submit}>
      {found.length > 0 && <h3>Found on this PC</h3>}
      <div className="specs">
        {found.map((r) => (
          <div key={r.key}>
            <label htmlFor={`spec-${r.key}`}>{r.label}{r.detail && <small>{r.detail}</small>}</label>
            <NameInput id={`spec-${r.key}`} row={r} value={values[r.key] ?? r.value} set={(v) => setValues({ ...values, [r.key]: v })} />
          </div>
        ))}
      </div>
      <h3>Parts a PC can't detect</h3>
      <div className="specs">
        {SUGGESTED.map((l) => (
          <div key={l}>
            <label htmlFor={`spec-${l}`}>{l}</label>
            <input id={`spec-${l}`} type="text" maxLength={MAX} placeholder="Name or model" value={suggested[l]} onChange={(e) => setSuggested({ ...suggested, [l]: e.target.value })} />
          </div>
        ))}
        {added.map((r) => (
          <div className="added" key={r.id} role="group" aria-label={r.label || 'New part'}>
            <label>Part<input type="text" maxLength={30} autoFocus={!r.label} placeholder="Monitor" value={r.label} onChange={(e) => setRow(r.id, { label: e.target.value })} /></label>
            <label>Name<input type="text" maxLength={MAX} placeholder="Name or model" value={r.value} onChange={(e) => setRow(r.id, { value: e.target.value })} /></label>
            <button type="button" className="small" aria-label={`Remove ${r.label || 'this part'}`} title="Remove" onClick={() => { setAdded(added.filter((x) => x.id !== r.id)); addBtn.current?.focus(); }}>✕</button>
          </div>
        ))}
      </div>
      <button type="button" className="small add" ref={addBtn} onClick={() => setAdded([...added, { id: Math.max(extra.length, ...added.map((x) => x.id + 1)), label: '', value: '' }])}>+ Add part</button>
      <Err msg={err} />
      <div className="row">
        <button className="primary">Save</button>
        <button type="button" onClick={() => close('')}>Cancel</button>
        <span className="hint" role="status">{unsaved ? 'Not saved yet' : ''}</span>
        <button type="button" className="small reset" onClick={reset}>Reset all</button>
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
        <div className="tile-name" key={r.key} onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.target.blur(); }}>
          <NameInput row={r} value={names[r.key] ?? specEdits.values[r.key] ?? r.value} set={(v) => set({ ...names, [r.key]: v })} />
        </div>
      ))}
    </>
  );
}
