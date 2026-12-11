// Past stress tests list and expandable inline report (numbers, errors, charts, delete).
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { StressEnd, StressKind, StressPoint, StressRun, StressRunInfo } from '../../../shared/stress.ts';
import { api, errorText } from '../api.ts';
import { ask } from '../dialog.tsx';
import { dateTime, ghz, n0, n1 } from '../format.ts';
import { LineChart } from '../LineChart.tsx';
import { useApp } from '../state.tsx';
import { Card, Err, Kv } from '../ui.tsx';

export const STRESS_KIND_TEXT: Record<StressKind, string> = {
  cpu: 'CPU',
  memory: 'Memory',
  both: 'CPU + memory',
  gpu: 'GPU',
  'cpu-gpu': 'CPU + GPU',
};

export function mmss(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function pickShownFans(
  ids: string[],
  shownPref: string[] | null,
  activeRpm: (id: string) => number | null | undefined,
): string[] {
  if (shownPref) return ids.filter((id) => shownPref.includes(id));
  return ids.filter((id) => id === 'gpu' || (activeRpm(id) ?? 0) > 0);
}

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  if (s % 60 === 0) return `${s / 60} min`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function lengthText(r: StressRunInfo): string {
  const asked = fmtDur(r.seconds);
  if (r.endedAt == null) return `– / ${asked}`;
  const raw = Math.max(0, Math.round((r.endedAt - r.startedAt) / 1000));
  const actual = r.end === 'done' && Math.abs(raw - r.seconds) <= 2 ? r.seconds : raw;
  return `${fmtDur(actual)} / ${asked}`;
}

type ResultBadge = { cls: 'ok' | 'warm' | 'hot' | 'off'; text: string };

const END_BADGE: Record<StressEnd, ResultBadge> = {
  done: { cls: 'ok', text: 'Passed' },
  stopped: { cls: 'off', text: 'Stopped by you' },
  'too-hot': { cls: 'hot', text: 'Too hot' },
  'no-sensor': { cls: 'warm', text: 'No sensor' },
  'low-memory': { cls: 'warm', text: 'Low memory' },
  'fan-test': { cls: 'off', text: 'Fan test' },
  game: { cls: 'off', text: 'Game started' },
  disconnected: { cls: 'warm', text: 'Disconnected' },
  failed: { cls: 'hot', text: 'Failed' },
};

export function resultBadge(r: Pick<StressRunInfo, 'end' | 'errors'>): ResultBadge {
  if (r.errors.length > 0) return { cls: 'hot', text: 'Errors found' };
  if (!r.end) return { cls: 'off', text: 'Ended' };
  return END_BADGE[r.end];
}

function listMaxTemp(r: StressRunInfo): { text: string; title?: string } {
  if (r.kind === 'gpu') {
    const g = r.summary.gpu?.temp.max;
    return { text: g != null ? `${n0(g)} °C` : '–' };
  }
  if (r.kind === 'cpu-gpu') {
    const c = r.summary.temp.max;
    const g = r.summary.gpu?.temp.max;
    return {
      text: c != null || g != null ? `${n0(c)} / ${n0(g)} °C` : '–',
      title: 'CPU / GPU hotspot',
    };
  }
  return { text: r.summary.temp.max != null ? `${n0(r.summary.temp.max)} °C` : '–' };
}

function listAvgWatts(r: StressRunInfo): { text: string; title?: string } {
  if (r.kind === 'gpu') {
    const g = r.summary.gpu?.watts.avg;
    return { text: g != null ? `${n0(g)} W` : '–' };
  }
  if (r.kind === 'cpu-gpu') {
    const c = r.summary.watts.avg;
    const g = r.summary.gpu?.watts.avg;
    return {
      text: c != null || g != null ? `${n0(c)} / ${n0(g)} W` : '–',
      title: 'CPU / GPU',
    };
  }
  return { text: r.summary.watts.avg != null ? `${n0(r.summary.watts.avg)} W` : '–' };
}

export function StressRuns({ agentId, finishTick }: { agentId: string; finishTick: number }) {
  const [runs, setRuns] = useState<StressRunInfo[] | null>(null);
  const [err, setErr] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, StressRun>>({});
  const [detailErr, setDetailErr] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const alive = useRef(true);
  const agentRef = useRef(agentId);
  agentRef.current = agentId;
  const handledFinish = useRef(finishTick);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Load past tests list (and open newest when a live test just finished).
  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    const shouldOpenNewest = finishTick > handledFinish.current;
    handledFinish.current = finishTick;

    api<StressRunInfo[]>(`/api/stress?agent=${encodeURIComponent(agentId)}`)
      .then((list) => {
        if (cancelled || !alive.current) return;
        setRuns(list);
        setErr('');
        if (shouldOpenNewest && list[0]) setOpenId(list[0].id);
      })
      .catch((e) => {
        if (cancelled || !alive.current) return;
        setErr(errorText(e));
      });

    return () => { cancelled = true; };
  }, [agentId, finishTick]);

  // Fetch full report (with points) when a row is opened.
  const fetchRun = (id: string) => {
    if (!agentId) return () => {};
    let cancelled = false;
    setLoadingId(id);
    setDetailErr((prev) => { const next = { ...prev }; delete next[id]; return next; });

    api<StressRun>(`/api/stress/run?agent=${encodeURIComponent(agentId)}&id=${encodeURIComponent(id)}`)
      .then((run) => {
        if (cancelled || !alive.current || agentRef.current !== agentId) return;
        setDetails((prev) => ({ ...prev, [id]: run }));
        setLoadingId((cur) => (cur === id ? null : cur));
      })
      .catch((e) => {
        if (cancelled || !alive.current || agentRef.current !== agentId) return;
        setDetailErr((prev) => ({ ...prev, [id]: errorText(e) }));
        setLoadingId((cur) => (cur === id ? null : cur));
      });

    return () => { cancelled = true; };
  };

  useEffect(() => {
    if (!openId || details[openId]) return;
    return fetchRun(openId);
  }, [agentId, openId]);

  const toggle = (id: string) => setOpenId((cur) => (cur === id ? null : id));

  const onDelete = async (info: StressRunInfo) => {
    const forAgent = agentId;
    const yes = await ask({
      title: 'Delete this test report?',
      body: `Deletes the ${STRESS_KIND_TEXT[info.kind].toLowerCase()} test from ${dateTime(info.startedAt)} on ${forAgent}. This cannot be undone.`,
      ok: 'Delete report',
      danger: true,
    });
    if (!yes || !alive.current || agentRef.current !== forAgent) return;
    setDeletingId(info.id);
    try {
      await api(`/api/stress/run?agent=${encodeURIComponent(forAgent)}&id=${encodeURIComponent(info.id)}`, { method: 'DELETE' });
      if (!alive.current || agentRef.current !== forAgent) return;
      setRuns((prev) => (prev ? prev.filter((x) => x.id !== info.id) : prev));
      setDetails((prev) => { const next = { ...prev }; delete next[info.id]; return next; });
      setDetailErr((prev) => { const next = { ...prev }; delete next[info.id]; return next; });
      setOpenId((cur) => (cur === info.id ? null : cur));
    } catch (e) {
      if (!alive.current || agentRef.current !== forAgent) return;
      setDetailErr((prev) => ({ ...prev, [info.id]: errorText(e) }));
    } finally {
      if (alive.current && agentRef.current === forAgent) setDeletingId(null);
    }
  };

  return (
    <Card title="Past tests">
      <Err msg={err} />
      {!runs ? (
        !err && <p className="dim" style={{ margin: 0 }}>Loading…</p>
      ) : runs.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>No tests yet.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="nets">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>Length</th>
                  <th>Result</th>
                  <th className="num">Highest temp</th>
                  <th className="num">Avg watts</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const isOpen = openId === r.id;
                  const res = resultBadge(r);
                  const throttled = (r.throttled ?? 0) > 0 ? r.throttled : null;
                  const maxTemp = listMaxTemp(r);
                  const avgWatts = listAvgWatts(r);
                  return (
                    <Fragment key={r.id}>
                      <tr>
                        <td className="n-full">
                          <button
                            type="button"
                            className="net-app"
                            aria-expanded={isOpen}
                            onClick={() => toggle(r.id)}
                          >
                            <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                            <span className="name">{dateTime(r.startedAt)}</span>
                          </button>
                        </td>
                        <td>{STRESS_KIND_TEXT[r.kind]}</td>
                        <td className="mono">{lengthText(r)}</td>
                        <td className="n-full">
                          <span className="stress-chips">
                            <span className={`chip ${res.cls}`}>{res.text}</span>
                            {throttled !== null && <span className="chip warm">Slowed down by heat {throttled}×</span>}
                          </span>
                        </td>
                        <td className="num" title={maxTemp.title}>
                          <span className="sm-only dim">max </span>
                          {maxTemp.text}
                        </td>
                        <td className="num" title={avgWatts.title}>
                          <span className="sm-only dim">avg </span>
                          {avgWatts.text}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="stress-rep-row">
                          <td colSpan={6} className="n-full">
                            <RunReport
                              info={r}
                              run={details[r.id] ?? null}
                              loading={loadingId === r.id}
                              err={detailErr[r.id] ?? ''}
                              deleting={deletingId === r.id}
                              onRetry={() => fetchRun(r.id)}
                              onDelete={() => onDelete(r)}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="hint">
            {runs.some((r) => r.kind === 'gpu')
              ? 'Passed only means no errors were found (not checked by the GPU test) and the test ran to the end.'
              : 'Passed only means no errors were found and the test ran to the end.'}
          </p>
        </>
      )}
    </Card>
  );
}

const fmtC = (v: number | null) => (v == null ? '–' : `${n0(v)}\u00a0°C`);
const fmtW = (v: number | null) => (v == null ? '–' : `${n0(v)}\u00a0W`);
const fmtClock = (v: number | null) => (v == null ? '–' : `${ghz(v)}\u00a0GHz`);
const fmtRpm = (v: number | null) => (v == null ? '–' : `${n0(v)}\u00a0rpm`);

function RunReport({
  info,
  run,
  loading,
  err,
  deleting,
  onRetry,
  onDelete,
}: {
  info: StressRunInfo;
  run: StressRun | null;
  loading: boolean;
  err: string;
  deleting: boolean;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const { fanPrefs, fanLabel } = useApp();

  if (loading && !run) {
    return <div className="stress-rep"><p className="dim" style={{ margin: 0 }}>Loading…</p></div>;
  }

  if (!run) {
    return (
      <div className="stress-rep">
        <Err msg={err || 'Could not load this report.'} />
        <div className="row" style={{ marginBottom: 0 }}>
          <button type="button" className="small" onClick={onRetry}>Try again</button>
          <button type="button" className="small danger" disabled={deleting} onClick={onDelete}>Delete</button>
        </div>
      </div>
    );
  }

  const s = run.summary;
  const fanIds = Object.keys(s.fans);
  const shownFans = pickShownFans(fanIds, fanPrefs.shown, (id) => s.fans[id]?.max);

  const throttleText = run.throttled === null
    ? (run.kind === 'gpu' ? 'not checked by the GPU test' : 'not reported by this CPU')
    : run.throttled > 0
      ? `${run.throttled}× (slowed down by heat)`
      : '0';

  const cpuRows: [string, string][] = [
    ['CPU temperature', `start\u00a0${fmtC(s.temp.start)} · avg\u00a0${fmtC(s.temp.avg)} · max\u00a0${fmtC(s.temp.max)}`],
    ['CPU power', `avg\u00a0${fmtW(s.watts.avg)} · max\u00a0${fmtW(s.watts.max)}`],
    ['CPU clock', `avg\u00a0${fmtClock(s.mhz.avg)} · min\u00a0${fmtClock(s.mhz.min)}`],
  ];
  const gpuRows: [string, string][] = s.gpu
    ? [
        ['GPU hotspot', `start\u00a0${fmtC(s.gpu.temp.start)} · avg\u00a0${fmtC(s.gpu.temp.avg)} · max\u00a0${fmtC(s.gpu.temp.max)}`],
        ['GPU power', `avg\u00a0${fmtW(s.gpu.watts.avg)} · max\u00a0${fmtW(s.gpu.watts.max)}`],
        ['GPU clock', `avg\u00a0${fmtClock(s.gpu.mhz.avg)} · min\u00a0${fmtClock(s.gpu.mhz.min)}`],
      ]
    : [];

  const summaryRows: [string, string][] = [
    ...(run.kind === 'gpu' ? [...gpuRows, ...cpuRows] : [...cpuRows, ...gpuRows]),
    ...(run.kind === 'gpu' && run.errors.length === 0
      ? [['Calculation errors', 'not checked by the GPU test'] as [string, string]]
      : []),
    ['Heat slowdowns', throttleText],
    ...shownFans.map((id): [string, string] => [
      fanLabel(id),
      `avg\u00a0${fmtRpm(s.fans[id]?.avg ?? null)} · max\u00a0${fmtRpm(s.fans[id]?.max ?? null)}`,
    ]),
  ];

  return (
    <div className="stress-rep">
      {run.reason && <p className="stress-reason"><b>{run.reason}</b></p>}

      {run.errors.length > 0 && (
        <div className="stress-errors">
          <p style={{ margin: 0 }}>
            <b>Errors found.</b> Wrong results under load mean the PC is unstable — usually from an undervolt, an overclock or bad memory.
          </p>
          <ul>
            {run.errors.map((line, i) => <li key={i} className="mono">{line}</li>)}
          </ul>
        </div>
      )}

      <Kv rows={summaryRows} />

      <ReportCharts points={run.points} hasGpu={Boolean(s.gpu)} gpuFirst={run.kind === 'gpu'} />

      <Err msg={err} />
      <div className="row" style={{ marginBottom: 0 }}>
        <span className="hint" style={{ margin: 0 }}>
          {STRESS_KIND_TEXT[info.kind]} · started {dateTime(run.startedAt, true)}
        </span>
        <span className="del">
          <button type="button" className="small danger" disabled={deleting} onClick={onDelete}>Delete</button>
        </span>
      </div>
    </div>
  );
}

type ChartSpec = {
  title: string;
  unit: string;
  color: string;
  max: number | null;
  fmt: (v: number) => string;
  get: (p: StressPoint) => number | null;
};

function ReportCharts({ points, hasGpu, gpuFirst }: { points: StressPoint[]; hasGpu: boolean; gpuFirst: boolean }) {
  const xs = useMemo(() => points.map((p) => p.t), [points]);

  const specs = useMemo<ChartSpec[]>(() => {
    const maxGhz = points.reduce((top, p) => (p.mhz != null && p.mhz / 1000 > top ? p.mhz / 1000 : top), 0);
    const clockTop = Math.max(4, Math.ceil(maxGhz * 1.2));
    const cpuSpecs: ChartSpec[] = [
      { title: 'CPU temperature', unit: '°C', color: '--yellow', max: 100, fmt: (v) => `${n1(v)} °C`, get: (p) => p.temp },
      { title: 'CPU power', unit: 'W', color: '--blue', max: null, fmt: (v) => `${n0(v)} W`, get: (p) => p.watts },
      { title: 'CPU clock', unit: 'GHz', color: '--sky', max: clockTop, fmt: (v) => `${v.toFixed(2)} GHz`, get: (p) => (p.mhz == null ? null : p.mhz / 1000) },
    ];
    if (!hasGpu) return cpuSpecs;

    const maxGpuGhz = points.reduce((top, p) => (p.gpu?.mhz != null && p.gpu.mhz / 1000 > top ? p.gpu.mhz / 1000 : top), 0);
    const gpuClockTop = Math.max(4, Math.ceil(maxGpuGhz * 1.2));
    const gpuSpecs: ChartSpec[] = [
      { title: 'GPU hotspot', unit: '°C', color: '--red', max: 110, fmt: (v) => `${n1(v)} °C`, get: (p) => p.gpu?.temp ?? null },
      { title: 'GPU power', unit: 'W', color: '--lilac', max: null, fmt: (v) => `${n0(v)} W`, get: (p) => p.gpu?.watts ?? null },
      { title: 'GPU clock', unit: 'GHz', color: '--green', max: gpuClockTop, fmt: (v) => `${v.toFixed(2)} GHz`, get: (p) => (p.gpu?.mhz == null ? null : p.gpu.mhz / 1000) },
    ];
    return gpuFirst ? [...gpuSpecs, ...cpuSpecs] : [...cpuSpecs, ...gpuSpecs];
  }, [points, hasGpu, gpuFirst]);

  if (points.length < 2) {
    return <p className="hint">Test was too short for a chart.</p>;
  }

  return (
    <div className="stress-charts">
      {specs.map((spec) => <PointChart key={spec.title} spec={spec} points={points} xs={xs} />)}
    </div>
  );
}

function PointChart({ spec, points, xs }: { spec: ChartSpec; points: StressPoint[]; xs: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const ys = useMemo(() => points.map(spec.get), [points, spec]);
  const real = ys.filter((v): v is number => v != null);
  const shown = hover != null ? ys[hover] : (real.at(-1) ?? null);
  const when = hover != null && xs[hover] != null ? mmss(xs[hover]) : null;
  const end = mmss(xs[xs.length - 1] ?? 0);

  return (
    <div className="card chart stress-chart">
      <div className="card-h">
        <h2>{spec.title}</h2>
        <span className="cur">
          {shown == null ? '–' : spec.fmt(shown)}
          {when && <small className="dim"> {when}</small>}
        </span>
      </div>
      <LineChart xs={xs} ys={ys} color={spec.color} unit={spec.unit} max={spec.max} height={110} onHover={setHover} />
      <div className="foot">
        <span>00:00</span>
        <span>{end}</span>
      </div>
    </div>
  );
}
