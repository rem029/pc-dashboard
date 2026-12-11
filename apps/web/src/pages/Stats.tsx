// Stats page: blocks (CPU, GPU, memory, power, drives, fans, top processes, network, history) placed by the device's layout (statsLayout.ts).
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Sample } from '../../../shared/protocol.ts';
import { cleanValues } from '../../../shared/specs.ts';
import type { HistoryReply } from '../../../shared/api.ts';
import { api, cmd, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { useUnsaved } from '../unsaved.tsx';
import { LIMITS, ghz, n0, n1, usageLevel } from '../format.ts';
import { Bar, Card, Err, Kv, Seg, TempChip } from '../ui.tsx';
import { ask } from '../dialog.tsx';
import { LineChart } from '../LineChart.tsx';
import { setView, useLayout, useView } from '../prefs.ts';
import { BLOCKS, cleanLayout, flexFor, type BlockId, type Layout } from '../statsLayout.ts';
import { CellBar, EditBar, HiddenTray, RowTools, SepEdit, useLayoutDrag } from './StatsLayoutEdit.tsx';
import { NetCard } from './NetCard.tsx';
import { TileNames } from './Specs.tsx';
import { coresHint, groupProcs, withAppNames } from './procs.ts';
import type { Page } from '../App.tsx';

// Part names typed in Edit layout and not saved yet (by spec row key), so the tile shows them while typing.
const TypedNames = createContext<Record<string, string>>({});

export function Stats({ go }: { go: (p: Page) => void }) {
  const { sample, sampleAt, stale, connected, agentId, agent, specEdits, setSpecEdits } = useApp();
  const saved = useLayout();
  const [draft, setDraft] = useState<Layout | null>(null); // set while editing: the page itself is the editor
  const [names, setNames] = useState<Record<string, string>>({}); // part names typed while editing
  const editing = draft != null;
  useUnsaved(Object.keys(names).length ? 'The part names you typed are not saved yet.' : '');
  const closeEdit = () => { setDraft(null); setNames({}); };
  const saveNames = async () => {
    if (specEdits && Object.keys(names).length) await setSpecEdits({ ...specEdits, values: cleanValues(agent?.specs ?? [], { ...specEdits.values, ...names }) });
  };
  const layout = draft ?? saved;
  const dnd = useLayoutDrag(layout, setDraft);
  const since = new Date(sampleAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  // No GPU on this PC = no empty cell (while editing it shows, so it can be moved or hidden).
  const shows = (id: BlockId) => editing || id !== 'gpu' || !sample || !!sample.gpu;
  const empty = !layout.some((r) => r.type === 'row' && r.items.length);
  const blockRows = layout.map((r, i) => (r.type === 'row' ? i : -1)).filter((i) => i >= 0);

  const row = (r: Layout[number], ri: number) => {
    if (r.type === 'sep') return editing
      ? <SepEdit dnd={dnd} ri={ri} label={r.label} key={`r${ri}`} />
      : <div className="lsep" key={`r${ri}`}>{r.label && <span>{r.label}</span>}</div>;
    const items = r.items.filter((it) => shows(it.id));
    if (!editing && !items.length) return null;
    const spot = dnd.spotIn(ri);
    return (
      <div className={`lrow-wrap${dnd.liftedRow === ri ? ' lifted' : ''}${spot >= 0 ? ' drop-in' : ''}`} key={`r${ri}`} data-row data-drop="row" data-ri={ri}>
        {editing && <RowTools dnd={dnd} ri={ri} n={blockRows.indexOf(ri) + 1} />}
        <div className="lrow">
          {items.map((it, ii) => (
            <div key={it.id} data-chip style={flexFor(it.w, 14)}
              className={`lcell${stale && STALE_GREY.has(it.id) ? ' stale' : ''}${dnd.liftedBlock === it.id ? ' lifted' : ''}${spot === ii ? ' drop-before' : ''}${spot === items.length && ii === items.length - 1 ? ' drop-after' : ''}`}>
              {editing && <CellBar dnd={dnd} ri={ri} ii={ii} id={it.id} w={it.w} />}
              {editing && <TileNames id={it.id} names={names} set={setNames} />}
              <div className="lcell-body"><Block id={it.id} go={go} /></div>
            </div>
          ))}
          {editing && !items.length && <div className="lrow-empty">Empty row: drop a block here (removed when saved).</div>}
        </div>
      </div>
    );
  };

  return (
    <TypedNames.Provider value={names}>
    <section>
      {sample && stale && (
        <p className="warn stale-note" role="status">
          No live data {connected ? `from ${agentId}` : '(this page lost its connection)'} since {since}. The values below are old.
        </p>
      )}
      {editing
        ? <EditBar draft={draft} onChange={setDraft} saveNames={saveNames} close={closeEdit} />
        : <div className="layout-bar"><button className="small" onClick={() => setDraft(cleanLayout(saved, true))}>Edit layout</button></div>}
      {editing && <HiddenTray dnd={dnd} render={(id) => <Block id={id} go={go} />} />}
      <div className={`layout${editing ? ' editing' : ''}${dnd.dragging === 'block' ? ' dragging-block' : ''}`} ref={dnd.listRef}>
        {layout.flatMap((r, ri) => (editing ? [dnd.gap(ri), row(r, ri)] : [row(r, ri)]))}
        {editing && dnd.gap(layout.length)}
        {empty && !editing && <p className="dim">Nothing is placed on this page. Press Edit layout to add blocks.</p>}
      </div>
      {dnd.ghost}
    </section>
    </TypedNames.Provider>
  );
}

// Blocks greyed out when the data is old (processes, network and history load on their own).
const STALE_GREY = new Set<BlockId>(['cpu', 'gpu', 'mem', 'power', 'drives', 'fans']);

function Block({ id, go }: { id: BlockId; go: (p: Page) => void }) {
  const { sample } = useApp();
  switch (id) {
    case 'fans': return <FansCard />;
    case 'procs': return (
      <Card title="Top processes" right={<button className="small" onClick={() => go('processes')}>Task manager →</button>}>
        <TopProcs />
      </Card>
    );
    case 'net': return <NetCard open={() => go('network')} />;
    case 'history': return <History />;
  }
  if (!sample) return <div className="card tile"><span className="k">{BLOCKS[id]}</span><p className="dim">Waiting for the first reading…</p></div>;
  switch (id) {
    case 'cpu': return <CpuTile s={sample} />;
    case 'gpu': return <GpuTile s={sample} />;
    case 'mem': return <MemTile s={sample} />;
    case 'power': return <PowerTile s={sample} />;
    case 'drives': return <DrivesTile s={sample} />;
  }
}

// ---------- tiles ----------
// The part's name under a tile's title (from the PC specs).
function PartName({ id }: { id: string }) {
  const { agent, specs } = useApp();
  const typed = useContext(TypedNames)[id];
  // an emptied box = the found name, as it will be after saving
  const name = typed == null ? specs.find((r) => r.key === id)?.value : typed.trim() || agent?.specs.find((r) => r.key === id)?.value;
  return name ? <div className="part" title={name}>{name}</div> : null;
}

const maxSeen: Record<string, number> = {}; // highest value seen this session, for bars without a known maximum
const seen = (key: string, v: number | null | undefined, floor: number) => (maxSeen[key] = Math.max(maxSeen[key] ?? 0, v ?? 0, floor));

function CpuTile({ s }: { s: Sample }) {
  return (
    <div className="card tile">
      <div className="top"><span className="k">Processor</span><TempChip v={s.cpu.temp} lim={LIMITS.cpu} /></div>
      <PartName id="cpu" />
      <div className="v">{n0(s.cpu.usage)}<small>% busy</small></div>
      <Bar pct={s.cpu.usage} cls={usageLevel(s.cpu.usage)} />
      <Kv rows={[['Temperature', `${n0(s.cpu.temp)} °C`], ['Fastest core', `${ghz(s.cpu.mhz)} GHz`], ['Power', `${n0(s.cpu.watts)} W`]]} />
    </div>
  );
}

function GpuTile({ s }: { s: Sample }) {
  const g = s.gpu;
  if (!g) return <div className="card tile"><span className="k">Graphics</span><p className="dim">No graphics card found on this PC.</p></div>;
  return (
    <div className="card tile">
      <div className="top"><span className="k">Graphics</span><TempChip v={g.junction} lim={LIMITS.gpuJunction} /></div>
      <PartName id="gpu" />
      <div className="v">{n0(g.usage)}<small>% busy</small></div>
      <Bar pct={g.usage} cls={usageLevel(g.usage)} />
      <Kv rows={[['Hotspot', `${n0(g.junction)} °C`], ['Edge', `${n0(g.edge)} °C`], ['Clock', `${ghz(g.mhz)} GHz`], ['Power', `${n0(g.watts)} W`]]} />
    </div>
  );
}

function MemTile({ s }: { s: Sample }) {
  const g = s.gpu, m = s.mem;
  const memPct = m.totalGb ? (m.usedGb / m.totalGb) * 100 : 0;
  const vramPct = g?.vramTotalGb ? ((g.vramUsedGb ?? 0) / g.vramTotalGb) * 100 : 0;
  const memChip = memPct >= 90 ? 'hot' : memPct >= 75 ? 'warm' : 'ok';
  return (
    <div className="card tile">
      <div className="top"><span className="k">Memory</span><span className={`chip ${memChip}`}>{n0(memPct)}% used</span></div>
      <PartName id="ram" />
      <div className="v">{n1(m.usedGb)}<small>/ {n0(m.totalGb)} GB</small></div>
      <Bar pct={memPct} cls={usageLevel(memPct)} />
      <Kv rows={[['Free', `${n1(m.totalGb - m.usedGb)} GB`], ...(g ? [['Video memory', `${n1(g.vramUsedGb)} / ${n0(g.vramTotalGb)} GB`] as [string, string]] : [])]} />
      {g && <div className="barline" style={{ marginTop: 6 }}><span>VRAM</span><Bar pct={vramPct} cls="lilac" /><span className="num">{n0(vramPct)}%</span></div>}
    </div>
  );
}

function PowerTile({ s }: { s: Sample }) {
  const g = s.gpu;
  const cpuW = s.cpu.watts ?? 0, gpuW = g?.watts ?? 0;
  return (
    <div className="card tile">
      <div className="top"><span className="k">Power draw</span><span className="chip cool">{g ? 'CPU + GPU' : 'CPU'}</span></div>
      <div className="v">{n0(cpuW + gpuW)}<small>W</small></div>
      <div className="barline"><span>CPU</span><Bar pct={(cpuW / seen('cpuW', cpuW, 65)) * 100} /><span className="num">{n0(s.cpu.watts)} W</span></div>
      {g && <div className="barline"><span>GPU</span><Bar pct={(gpuW / seen('gpuW', gpuW, 100)) * 100} cls="lilac" /><span className="num">{n0(g.watts)} W</span></div>}
      <p className="hint">Chip power only, not the whole PC at the wall. Bars: share of the highest seen.</p>
    </div>
  );
}

function DrivesTile({ s }: { s: Sample }) {
  const { driveLabel, driveModel } = useApp();
  const typed = useContext(TypedNames);
  const name = (k: string) => (typed[k] == null ? driveLabel(k) : typed[k].trim() || driveModel(k));
  return (
    <div className="card tile">
      <div className="top"><span className="k">Storage temps</span></div>
      <div className="list" style={{ marginTop: 8 }}>
        {Object.entries(s.nvme).map(([k, t]) => (
          <div className="drive" key={k}>
            <span>{name(k)}<small>{name(k) !== driveModel(k) ? driveModel(k) : ''}</small></span>
            <TempChip v={t} lim={LIMITS.nvme} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- fans (which are shown + their names: ui.fans in core) ----------
function FansCard() {
  const { sample, fanPrefs, fanLabel, fanHeader } = useApp();
  const [custom, setCustom] = useState(false);
  const fans = sample?.fans ?? {}, managed = sample?.fanCtl ?? {};
  const ids = Object.keys(fans);
  const shown = fanPrefs.shown ? ids.filter((id) => fanPrefs.shown!.includes(id)) : ids.filter((id) => id === 'gpu' || (fans[id] ?? 0) > 0);

  return (
    <Card title="Fans" right={<button className="small" onClick={() => setCustom(!custom)}>Customize</button>}>
      <div className="list">
        {shown.map((id) => {
          const rpm = fans[id];
          const top = seen(`fan:${id}`, rpm, 1500);
          const hint = rpm ? '' : id === 'gpu' ? 'Normal: the GPU fans stop when the card is cool.' : 'Nothing plugged in, or the fan is off.';
          return (
            <div className="item" key={id}>
              <div className="name">{fanLabel(id)}<small>{fanHeader(id)}</small></div>
              <Bar pct={((rpm ?? 0) / top) * 100} cls="lilac" />
              <span className="num">{n0(rpm)} <small className="dim">rpm</small></span>
              {rpm ? (managed[id] != null ? <span className="chip cool">App · {managed[id]}%</span> : <span className="chip ok">Spinning</span>)
                : <span className="chip off">{id === 'gpu' ? 'Idle stop' : 'Stopped'}</span>}
              {hint && <div className="note">{hint}</div>}
            </div>
          );
        })}
        {!shown.length && <p className="dim">No fans selected. Press Customize.</p>}
      </div>
      {custom && <FanCustomize ids={ids} shown={shown} fans={fans} close={() => setCustom(false)} />}
    </Card>
  );
}

function FanCustomize({ ids, shown, fans, close }: { ids: string[]; shown: string[]; fans: Record<string, number | null>; close: () => void }) {
  const { setFanPrefs, fanLabel } = useApp();
  const [on, setOn] = useState<string[]>(shown);
  const [names, setNames] = useState<Record<string, string>>(Object.fromEntries(ids.map((id) => [id, fanLabel(id)])));
  const [err, setErr] = useState('');
  const save = async () => {
    const labels = Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    try { await setFanPrefs({ shown: on, labels }); close(); } catch (e) { setErr(`Not saved: ${errorText(e)}`); }
  };
  const reset = async () => {
    if (!(await ask({ title: 'Reset the fan list?', body: 'Your fan names are removed and the card shows every spinning fan again, on all devices.', ok: 'Reset', danger: true }))) return;
    try { await setFanPrefs({ shown: null, labels: {} }); close(); } catch (e) { setErr(`Not reset: ${errorText(e)}`); }
  };
  return (
    <div className="custom">
      <p className="hint" style={{ margin: 0 }}>Tick the fans to show and give them a name. A fan at 0 rpm is usually an empty header.</p>
      {ids.map((id) => (
        <label key={id}>
          <input type="checkbox" checked={on.includes(id)} onChange={(e) => setOn(e.target.checked ? [...on, id] : on.filter((x) => x !== id))} />
          <input type="text" maxLength={30} value={names[id] ?? ''} onChange={(e) => setNames({ ...names, [id]: e.target.value })} />
          <span className="num">{n0(fans[id])} rpm</span>
        </label>
      ))}
      <Err msg={err} />
      <div className="row"><button className="primary small" onClick={save}>Save</button><button className="small" onClick={close}>Cancel</button><button className="small" style={{ marginLeft: 'auto' }} onClick={reset}>Reset</button></div>
    </div>
  );
}

// ---------- top processes (refreshed every 3 s) ----------
function TopProcs() {
  const { agentId } = useApp();
  const [rows, setRows] = useState<ReturnType<typeof groupProcs>>([]);
  const [ncpu, setNcpu] = useState(1);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!agentId) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await cmd(agentId, 'processes.list');
        if (!alive) return;
        setNcpu(r.ncpu);
        setRows(groupProcs(withAppNames(r.processes)).sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb).slice(0, 6));
        setErr('');
      } catch (e) { if (alive) setErr(errorText(e)); }
    };
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [agentId]);
  if (err) return <p className="err">{err}</p>;
  return (
    <div className="list">
      {rows.map((p) => (
        <div className="item" key={p.name}>
          <div className="name">{p.name}<small>{p.count > 1 && `${p.count} processes · `}{p.memMb >= 1024 ? `${n1(p.memMb / 1024)} GB` : `${p.memMb} MB`} memory</small></div>
          <Bar pct={p.cpu} cls={usageLevel(p.cpu)} />
          <span className="num">{n1(p.cpu)}%{coresHint(p.cpu, ncpu)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- history charts ----------
const CHARTS: { k: string; unit: string; get: (s: Sample) => number | null | undefined; max: number | null; color: string }[] = [
  { k: 'CPU busy', unit: '%', get: (s) => s.cpu.usage, max: 100, color: '--sky' },
  { k: 'GPU busy', unit: '%', get: (s) => s.gpu?.usage, max: 100, color: '--lilac' },
  { k: 'CPU temperature', unit: '°C', get: (s) => s.cpu.temp, max: 100, color: '--yellow' },
  { k: 'GPU hotspot', unit: '°C', get: (s) => s.gpu?.junction, max: 110, color: '--red' },
  { k: 'Power (CPU + GPU)', unit: 'W', get: (s) => (s.cpu.watts ?? 0) + (s.gpu?.watts ?? 0), max: null, color: '--blue' },
  { k: 'Memory used', unit: 'GB', get: (s) => s.mem?.usedGb, max: null, color: '--green' },
];
const RANGES: [string, string, string][] = [ // minutes, option text, "from" label under the chart
  ['1', 'Last minute (live)', '1 min ago'], ['15', '15 minutes', '15 min ago'], ['60', '1 hour', '1 h ago'],
  ['360', '6 hours', '6 h ago'], ['1440', '24 hours', '24 h ago'],
];

function History() {
  const { agentId, live } = useApp();
  const view = useView();
  const [range, setRange] = useState('1');
  const [hist, setHist] = useState<Sample[] | null>(null);

  useEffect(() => {
    setHist(null);
    if (range === '1' || !agentId) return;
    let alive = true;
    const load = () => api<HistoryReply>(`/api/history?agent=${encodeURIComponent(agentId)}&minutes=${range}`)
      .then((h) => { if (alive) setHist(h); }).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [range, agentId]);

  const samples = range === '1' ? live : hist ?? [];
  const xs = useMemo(() => samples.map((s) => s.ts / 1000), [samples]);
  const from = RANGES.find((r) => r[0] === range)![2];

  return (
    <>
      <div className="row" style={{ marginTop: 0 }}>
        <h3 style={{ margin: 0, flex: 1 }}>History</h3>
        <select aria-label="History range" value={range} onChange={(e) => setRange(e.target.value)}>
          {RANGES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <Seg value={view} options={[['list', 'List'], ['grid', 'Grid']]} onChange={setView} />
      </div>
      <div id="charts" className={view === 'grid' ? 'grid' : ''}>
        {CHARTS.map((c) => <StatChart key={c.k} c={c} samples={samples} xs={xs} from={from} height={view === 'grid' ? 130 : 110} />)}
      </div>
    </>
  );
}

function StatChart({ c, samples, xs, from, height }: { c: (typeof CHARTS)[number]; samples: Sample[]; xs: number[]; from: string; height: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ys = useMemo(() => samples.map((s) => { const v = c.get(s); return v == null ? null : Number(v); }), [samples, c]);
  const real = ys.filter((v): v is number => v != null);
  const shown = hover != null ? ys[hover] : real.at(-1);
  const when = hover != null && xs[hover] ? new Date(xs[hover] * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null;
  return (
    <div className="card chart">
      <div className="card-h"><h2>{c.k}</h2><span className="cur">{shown == null ? '–' : `${n1(shown)} ${c.unit}`}{when && <small className="dim"> {when}</small>}</span></div>
      <LineChart xs={xs} ys={ys} color={c.color} unit={c.unit} max={c.max} height={height} onHover={setHover} />
      <div className="foot">
        <span>{from}</span>
        <span>{real.length ? `min ${n0(Math.min(...real))} · avg ${n0(real.reduce((a, b) => a + b, 0) / real.length)} · max ${n0(Math.max(...real))} ${c.unit}` : ''}</span>
        <span>now</span>
      </div>
    </div>
  );
}
