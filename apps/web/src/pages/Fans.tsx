// Fans page, CoolerControl-style: fan list with a profile picker each, profile list, profile editor
// (Fixed / Graph with draggable points / Mix). The agent owns the real config; we edit a copy and send
// the whole config with fans.setConfig on Save. Refreshes every 2 s while open.
import { useEffect, useRef, useState } from 'react';
import type { FanConfig, FanHeaderState, FanState, FansState, Profile } from '../../../shared/commands.ts';
import { cmd, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { pct } from '../format.ts';
import { Card, Err, FixBox, Seg } from '../ui.tsx';
import { ask } from '../dialog.tsx';
import { CurveEditor } from './CurveEditor.tsx';

const isGpu = (f: FanState): f is Extract<FanState, { id: 'gpu' }> => f.id === 'gpu';

export function Fans() {
  const { agentId } = useApp();
  const [state, setState] = useState<FansState | null>(null);
  const [err, setErr] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Profile | null>(null);

  const refresh = async () => {
    if (!agentId) return;
    try { setState(await cmd(agentId, 'fans.state')); setErr(''); } catch (e) { setErr(errorText(e)); }
  };
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [agentId]);

  // Send the whole config; the agent validates it and answers with the new state. Returns the error text (null = ok).
  async function save(config: FanConfig): Promise<string | null> {
    try { setState(await cmd(agentId, 'fans.setConfig', { config })); return null; }
    catch (e) { return errorText(e); }
  }
  // Run a command that answers with the new fans state (calibrate, test, stop).
  async function job(type: JobType, payload = {}): Promise<string | null> {
    try { setState(await cmd(agentId, type, payload)); return null; } catch (e) { return errorText(e); }
  }

  if (!state) return <section>{err ? <p className="warn">{err}</p> : <p className="dim">Loading…</p>}</section>;

  const edit = (id: string, p: Profile) => { setEditId(id); setDraft(structuredClone(p)); };
  const close = () => { setEditId(null); setDraft(null); };
  const newProfile = () => edit(`p${Date.now().toString(36)}`, { name: 'New profile', type: 'graph', source: 'cpu', points: [[40, 30], [70, 60], [85, 100]], fn: 'standard' });

  return (
    <section>
      {!state.available.ok ? <p className="warn">Fan control unavailable: {state.available.reason}<FixBox command={state.available.fix} /></p>
        : state.readOnly ? <p className="warn">Test mode (AGENT_FANS_READONLY): nothing is written to the fans.</p>
        : err ? <p className="warn">{err}</p> : null}
      <Card title="Fans"><FanList state={state} save={save} job={job} /></Card>
      <Card title="Profiles" right={<button className="small primary" onClick={newProfile}>+ New profile</button>}>
        <ProfileList state={state} editId={editId} draft={draft} onPick={(id) => edit(id, state.config.profiles[id])} />
      </Card>
      {editId && draft && <ProfileEditor key={editId} state={state} id={editId} draft={draft} setDraft={setDraft} save={save} close={close} />}
    </section>
  );
}

// ---------- fan list ----------
type JobType = 'fans.calibrate' | 'fans.test' | 'fans.calibrateStop';
type Save = (c: FanConfig) => Promise<string | null>;
type Job = (type: JobType, payload?: object) => Promise<string | null>;
type ListProps = { state: FansState; save: Save; job: Job };

function FanList({ state, save, job }: ListProps) {
  const { fanLabel } = useApp();
  const [showEmpty, setShowEmpty] = useState(false);
  const [staged, setStaged] = useState<Record<string, string>>({}); // fan -> picked profile ('' = BIOS), not applied yet
  const [errs, setErrs] = useState<Record<string, string>>({});     // fan -> last error
  // headers at 0 rpm that this app doesn't drive are hidden unless asked
  const isEmpty = (f: FanState) => !isGpu(f) && !f.rpm && !f.controllable && !f.profile;
  const empty = state.fans.filter(isEmpty);

  // Every change on a fan row goes through here, so its error shows on that row.
  const report = (fan: string, err: string | null) => setErrs((m) => { const n = { ...m }; if (err) n[fan] = err; else delete n[fan]; return n; });
  const saveFan = (fan: string): Save => async (c) => { const e = await save(c); report(fan, e); return e; };
  const jobFan = (fan: string): Job => async (t, p) => { const e = await job(t, p); report(fan, e); return e; };

  const unstage = (fan: string) => setStaged((m) => { const n = { ...m }; delete n[fan]; return n; });
  async function apply(fan: string) {
    const pid = staged[fan] || null;
    const config = structuredClone(state.config);
    config.assign[fan] = pid;
    if (pid === 'manual') (config.fans[fan] ??= {}).manual ??= state.fans.find((f) => f.id === fan)?.duty ?? 50;
    if (!(await saveFan(fan)(config))) unstage(fan);
  }
  const what = (pid: string) => (pid === 'manual' ? 'a manual speed (slider)' : `"${state.config.profiles[pid]?.name ?? pid}"`);

  return (
    <div className="list">
      {state.fans.filter((f) => showEmpty || !isEmpty(f)).map((f) => {
        const pick = staged[f.id];
        const pending = pick != null && pick !== (f.profile ?? '');
        return (
          <div className={`item ${pending ? 'pending' : ''}`} key={f.id}>
            <FanName id={f.id} sub={`${f.rpm ?? '–'} rpm · ${f.header}`} />
            {f.duty != null && <><div className="bar"><i style={{ width: `${f.duty}%` }} /></div><div className="num">{pct(f.duty)}</div></>}
            {f.controllable ? (
              <select aria-label={`Profile for ${fanLabel(f.id)}`} value={pending ? pick : f.profile ?? ''} onChange={(e) => setStaged({ ...staged, [f.id]: e.target.value })}>
                <option value="">Not managed (BIOS)</option>
                <option value="manual">Manual (slider)</option>
                {Object.entries(state.config.profiles).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}
              </select>
            ) : <span className="badge">read only</span>}
            {!isGpu(f) && <JobButtons f={f} state={state} job={jobFan(f.id)} />}
            {pending && (
              <div className="stage" role="group" aria-label="Confirm the new profile">
                <span>{pick ? <>Let this app drive <b>{fanLabel(f.id)}</b> with {what(pick)}?</> : <>Give <b>{fanLabel(f.id)}</b> back to the BIOS?</>}</span>
                <button className="small primary" onClick={() => apply(f.id)}>Apply</button>
                <button className="small" onClick={() => unstage(f.id)}>Cancel</button>
              </div>
            )}
            <div className="fan-more">{isGpu(f) ? <span>{f.reason}</span> : <FanDetails f={f} state={state} save={saveFan(f.id)} />}</div>
            {errs[f.id] && <div className="fan-err"><Err msg={errs[f.id]} /></div>}
          </div>
        );
      })}
      {empty.length > 0 && (
        <button className="link" onClick={() => setShowEmpty(!showEmpty)}>
          {showEmpty ? 'Hide' : 'Show'} {empty.length} empty header{empty.length > 1 ? 's' : ''} (0 rpm)
        </button>
      )}
    </div>
  );
}

// Fan name with Rename. Same names as Stats → Fans → Customize (ui.fans, shared by all devices).
// An empty name goes back to the default (the header name the agent found).
function FanName({ id, sub }: { id: string; sub: string }) {
  const { fanLabel, fanPrefs, setFanPrefs } = useApp();
  const [edit, setEdit] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const save = async () => {
    const labels = { ...fanPrefs.labels };
    const v = (edit ?? '').trim();
    if (v) labels[id] = v; else delete labels[id];
    try { await setFanPrefs({ ...fanPrefs, labels }); setEdit(null); setErr(''); }
    catch (e) { setErr(`Not saved: ${errorText(e)}`); }
  };
  if (edit == null) return (
    <div className="name">{fanLabel(id)} <button className="link inline" onClick={() => setEdit(fanLabel(id))}>Rename</button><small>{sub}</small></div>
  );
  return (
    <form className="name rename" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <input aria-label="Fan name" autoFocus maxLength={30} value={edit} placeholder="Empty = default name"
        onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setEdit(null); }} />
      <button className="small primary">Save</button>
      <button type="button" className="small" onClick={() => { setEdit(null); setErr(''); }}>Cancel</button>
      <Err msg={err} />
    </form>
  );
}

// Stop while a calibration/test runs on this fan, else Calibrate (allowed fans) and/or Test control.
function JobButtons({ f, state, job }: { f: FanHeaderState; state: FansState; job: Job }) {
  const { fanLabel } = useApp();
  const cal = state.calibrating;
  if (cal?.fan === f.id) return <button className="small danger" onClick={() => job('fans.calibrateStop')}>Stop</button>;
  const calibrate = async () => {
    if (await ask({
      title: `Calibrate ${fanLabel(f.id)}?`,
      body: <>
        <p>The fan runs at 100%, slows down step by step until it stops, then speeds up until it starts again. About 2 minutes, and you will hear it.</p>
        <p>It stops by itself if the CPU or GPU gets too hot.</p>
      </>,
      ok: 'Start calibration',
    })) job('fans.calibrate', { fan: f.id });
  };
  const test = async () => {
    if (await ask({
      title: `Test ${fanLabel(f.id)}?`,
      body: 'Checks that this app can control the fan: it runs at 100%, then 50% for a few seconds, then goes back to how it was. About 15 seconds.',
      ok: 'Start test',
    })) job('fans.test', { fan: f.id });
  };
  return (
    <>
      {f.controllable && f.canCalibrate && <button className="small" disabled={!!cal} onClick={calibrate}>Calibrate</button>}
      {f.allowSwitch && f.writable && !f.controllable && <button className="small" disabled={!!cal} onClick={test}>Test control</button>}
    </>
  );
}

// The line under a fan header: job status, test result, allow/pump switches, calibration, manual slider.
function FanDetails({ f, state, save }: { f: FanHeaderState; state: FansState; save: Save }) {
  const { fanLabel } = useApp();
  const cal = state.calibrating, c = f.calibration, opt = state.config.fans?.[f.id] ?? {};
  const t = f.test;

  const setOpt = async (key: 'scale' | 'pump' | 'manual', v: boolean | number) => {
    const config = structuredClone(state.config);
    (config.fans[f.id] ??= {})[key] = v as never;
    await save(config);
  };
  const setAllow = async (on: boolean) => {
    if (on && !(await ask({
      title: `Allow control of ${fanLabel(f.id)}?`,
      body: `It will never go below ${f.floor}%. Nothing changes until you pick a profile for it.`,
      ok: 'Allow control',
    }))) return;
    const config = structuredClone(state.config);
    (config.allow ??= {})[f.id] = on;
    if (!on) config.assign[f.id] = null; // not allowed -> back to BIOS
    await save(config);
  };
  // Turning the pump flag off removes its floor: ask first. Turning it on only makes things safer.
  const setPump = async (on: boolean) => {
    if (!on && !(await ask({
      title: `${fanLabel(f.id)} is not a pump?`,
      body: <>
        <p>Without this, the lowest speed used drops from {state.pumpFloor}% to {state.hardFloor}%{f.profile ? ', right away' : ''}.</p>
        <p>A cooler pump that runs too slowly can let the CPU overheat. Only untick this if nothing but a fan is plugged in here.</p>
      </>,
      ok: 'It is not a pump',
      danger: true,
    }))) return;
    await setOpt('pump', on);
  };

  const showCal = f.canCalibrate && f.controllable; // pumps and not-allowed fans have no calibration line
  return (
    <>
      {cal?.fan === f.id ? <span><b>{cal.kind === 'test' ? 'Testing control…' : 'Calibrating…'}</b> {cal.step} · {cal.rpm ?? '–'} rpm</span>
        : state.calError?.fan === f.id ? <span><b>Stopped:</b> {state.calError.message}</span> : null}
      {f.allowSwitch && (
        <>
          {!f.writable
            ? <span><b>Needs a one-time sudo command</b> (gives your user write access, then reload this page):<FixBox command={f.fix} /></span>
            : <span>{!t ? 'Not tested yet' : t.note ? `Test passed (${t.note})` : <>Test {t.ok ? 'passed' : <b>failed</b>}: {t.rpmFull} rpm at 100%, {t.rpmHalf} rpm at 50%</>}</span>}
          <span><label><input type="checkbox" checked={f.controllable} disabled={!(t?.ok || f.controllable)} onChange={(e) => setAllow(e.target.checked)} /> Allow control</label></span>
          <span><label><input type="checkbox" checked={f.pump} onChange={(e) => setPump(e.target.checked)} /> Pump (never below {state.pumpFloor}%, no calibration)</label></span>
        </>
      )}
      {showCal && c && (
        <>
          <span>{c.stopPct === 0 ? 'Never stops (spins even at 0%)' : `Starts at ${c.startPct}% · stops below ${c.stopPct}%`} · max {c.maxRpm} rpm · lowest speed used {f.floor}%</span>
          <span><label><input type="checkbox" checked={!!opt.scale} onChange={(e) => setOpt('scale', e.target.checked)} /> Map 0–100% onto the spinning range</label></span>
        </>
      )}
      {showCal && !c && cal?.fan !== f.id && <span>Not calibrated · lowest speed used {f.floor}%</span>}
      {f.profile === 'manual' && <ManualSlider value={opt.manual ?? 50} commit={(v) => setOpt('manual', v)} />}
    </>
  );
}

// Local value while dragging (the 2 s refresh must not move it back), sent when let go.
function ManualSlider({ value, commit }: { value: number; commit: (v: number) => void }) {
  const [v, setV] = useState<number | null>(null);
  const shown = v ?? value;
  const done = () => { if (v != null && v !== value) commit(v); setV(null); };
  return (
    <span className="manual">Manual
      <input type="range" min={0} max={100} step={1} value={shown} onChange={(e) => setV(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} />
      <b>{shown}%</b>
    </span>
  );
}

// ---------- profile list ----------
function ProfileList({ state, editId, draft, onPick }: { state: FansState; editId: string | null; draft: Profile | null; onPick: (id: string) => void }) {
  const describe = (p: Profile) => {
    if (p.type === 'fixed') return `Fixed ${p.duty}%`;
    if (p.type === 'graph') return `Graph · ${state.sources[p.source]} (${state.temps[p.source] == null ? '–' : Math.round(state.temps[p.source]!)}°C)`;
    return `Mix (${p.mix}) · ${p.members.map((m) => state.config.profiles[m]?.name ?? m).join(', ')}`;
  };
  // a new, not yet saved profile shows in the list while it is being edited
  const all = { ...state.config.profiles, ...(editId && draft && !state.config.profiles[editId] ? { [editId]: draft } : {}) };
  return (
    <div className="list">
      {Object.entries(all).map(([id, p]) => (
        <div key={id} className={`item ${id === editId ? 'sel' : ''}`} style={{ cursor: 'pointer' }} onClick={() => onPick(id)}>
          <div className="name">{p.name}<small>{describe(p)}{p.fn === 'smooth' && ' · smooth'}</small></div>
          <div className="bar"><i style={{ width: `${state.outputs[id] ?? 0}%` }} /></div><div className="num">{pct(state.outputs[id])}</div>
        </div>
      ))}
    </div>
  );
}

// ---------- profile editor ----------
type EditorProps = { state: FansState; id: string; draft: Profile; setDraft: (p: Profile) => void; save: Save; close: () => void };

function ProfileEditor({ state, id, draft, setDraft, save, close }: EditorProps) {
  const { fanLabel } = useApp();

  // Convert to another type, keeping what makes sense.
  const setType = (t: Profile['type']) => {
    const base = { name: draft.name, fn: draft.fn };
    const d = draft as Partial<Record<string, unknown>>;
    if (t === 'fixed') setDraft({ ...base, type: 'fixed', duty: (d.duty as number) ?? 50 });
    if (t === 'graph') setDraft({ ...base, type: 'graph', source: (d.source as string) ?? 'cpu', points: (d.points as [number, number][]) ?? [[40, 30], [70, 60], [85, 100]] });
    if (t === 'mix') setDraft({ ...base, type: 'mix', mix: (d.mix as 'max' | 'avg') ?? 'max', members: (d.members as string[]) ?? [] });
  };

  const [err, setErr] = useState('');
  const saved = !!state.config.profiles[id];
  const usedBy = [
    ...state.fans.filter((f) => f.profile === id).map((f) => fanLabel(f.id)),
    ...Object.values(state.config.profiles).filter((p) => p.type === 'mix' && p.members.includes(id)).map((p) => p.name),
  ];
  const onSave = async () => {
    const config = structuredClone(state.config);
    config.profiles[id] = draft;
    const e = await save(config);
    if (e) setErr(e); else close();
  };
  const onDelete = async () => {
    if (!(await ask({ title: `Delete "${draft.name}"?`, body: 'No fan uses it, so nothing changes on the PC.', ok: 'Delete profile', danger: true }))) return;
    const config = structuredClone(state.config);
    delete config.profiles[id];
    const e = await save(config);
    if (e) setErr(e); else close();
  };

  const candidates = Object.entries(state.config.profiles).filter(([pid, p]) => pid !== id && p.type !== 'mix');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, []);

  return (
    <div className="card" ref={box}>
      <label className="field">Name <input value={draft.name} maxLength={40} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
      <div className="field">Type <Seg value={draft.type} options={[['fixed', 'Fixed'], ['graph', 'Graph'], ['mix', 'Mix']]} onChange={setType} /></div>
      <div className="field">Function <Seg value={draft.fn} options={[['standard', 'Standard'], ['smooth', 'Smooth']]} onChange={(fn) => setDraft({ ...draft, fn })} />
        <span>{draft.fn === 'smooth' ? 'Speeds up fast, slows down gently (no fan pumping).' : 'Follows the profile directly.'}</span>
      </div>

      {draft.type === 'fixed' && (
        <label className="field">Speed: <b>{draft.duty}%</b>
          <input type="range" min={0} max={100} value={draft.duty} onChange={(e) => setDraft({ ...draft, duty: Number(e.target.value) })} />
        </label>
      )}
      {draft.type === 'graph' && (
        <>
          <label className="field">Temperature source
            <select value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })}>
              {Object.entries(state.sources).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <CurveEditor points={draft.points} onChange={(points) => setDraft({ ...draft, points })} temp={state.temps[draft.source] ?? null} />
        </>
      )}
      {draft.type === 'mix' && (
        <>
          <div className="field">Mix function <Seg value={draft.mix} options={[['max', 'Max'], ['avg', 'Average']]} onChange={(mix) => setDraft({ ...draft, mix })} /></div>
          <div className="field">Profiles to mix
            {candidates.length ? candidates.map(([pid, p]) => (
              <label key={pid}>
                <input type="checkbox" checked={draft.members.includes(pid)}
                  onChange={(e) => setDraft({ ...draft, members: e.target.checked ? [...draft.members, pid] : draft.members.filter((m) => m !== pid) })} />
                {' '}{p.name} <span className="dim">({pct(state.outputs[pid])})</span>
              </label>
            )) : <span>Make a Fixed or Graph profile first.</span>}
          </div>
        </>
      )}

      <Err msg={err} />
      <div className="row">
        <button className="primary" onClick={onSave}>Save</button>
        <button onClick={close}>Cancel</button>
        {saved && <span className="del">
          {usedBy.length > 0 && <span className="hint">Used by {usedBy.join(', ')}</span>}
          <button className="danger" disabled={usedBy.length > 0} onClick={onDelete}>Delete</button>
        </span>}
      </div>
    </div>
  );
}
