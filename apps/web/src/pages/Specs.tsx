// PC specs card (Stats page): what the agent found + the user's own text and rows (ui.specs, shared by all devices).
import { useState } from 'react';
import type { SpecRow } from '../../../shared/specs.ts';
import { errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { Card, Err } from '../ui.tsx';

// Parts a PC can't report about itself; offered as empty rows in the editor.
const SUGGESTED = ['Case', 'Power supply', 'CPU cooler', 'Case fans'];

export function SpecsCard() {
  const { agentId, specs } = useApp();
  const [editing, setEditing] = useState(false);
  return (
    <Card title="PC specs" right={!editing && agentId && <button className="small" onClick={() => setEditing(true)}>Edit specs</button>}>
      {editing
        ? <SpecsEdit key={agentId} close={() => setEditing(false)} />
        : specs.length
          ? <dl className="specs">{specs.map((r) => <div key={r.key}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
          : <p className="dim">{agentId ? 'This PC reported no specs (its agent may need an update). Press Edit specs to type them in.' : 'No PC is online.'}</p>}
    </Card>
  );
}

function SpecsEdit({ close }: { close: () => void }) {
  const { agent, specEdits, setSpecEdits } = useApp();
  const found: SpecRow[] = agent?.specs ?? [];
  const [values, setValues] = useState(specEdits.values);
  const [extra, setExtra] = useState(() => [
    ...specEdits.extra,
    ...SUGGESTED.filter((l) => !specEdits.extra.some((r) => r.label === l)).map((label) => ({ label, value: '' })),
  ]);
  const [err, setErr] = useState('');
  const setRow = (i: number, r: { label?: string; value?: string }) => setExtra(extra.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const save = async () => {
    const trimmed = Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v);
    const rows = extra.map((r) => ({ label: r.label.trim() || 'Other', value: r.value.trim() })).filter((r) => r.value);
    try { await setSpecEdits({ values: Object.fromEntries(trimmed), extra: rows }); close(); } catch (e) { setErr(`Not saved: ${errorText(e)}`); }
  };
  return (
    <div className="specs-edit">
      {!!found.length && <p className="hint">Found on this PC. Type your own text to replace a line; empty = the found name.</p>}
      {found.map((r) => (
        <label key={r.key}>
          <span>{r.label}</span>
          <input type="text" maxLength={120} placeholder={r.value} value={values[r.key] ?? ''} onChange={(e) => setValues({ ...values, [r.key]: e.target.value })} />
        </label>
      ))}
      <p className="hint">A PC can't detect these parts. Fill in what you want to show; empty lines stay hidden.</p>
      {extra.map((r, i) => (
        <div className="own" key={i}>
          <input type="text" maxLength={30} aria-label="Part" placeholder="Part" value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} />
          <input type="text" maxLength={120} aria-label={`${r.label || 'Part'}: name`} placeholder="Name or model" value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} />
        </div>
      ))}
      <Err msg={err} />
      <div className="row">
        <button className="primary small" onClick={save}>Save</button>
        <button className="small" onClick={close}>Cancel</button>
        <button className="small" style={{ marginLeft: 'auto' }} onClick={() => setExtra([...extra, { label: '', value: '' }])}>Add line</button>
      </div>
    </div>
  );
}
