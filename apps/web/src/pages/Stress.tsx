// Stress test page: availability check, 2 s state poll, start form, live running view, and past runs.
import { useCallback, useEffect, useRef, useState } from 'react';
import { STRESS_MINUTES, usesGpu, type StressKind, type StressRunInfo, type StressState } from '../../../shared/stress.ts';
import { cmd, errorText } from '../api.ts';
import { ask } from '../dialog.tsx';
import { LIMITS, ghz, n0 } from '../format.ts';
import { useApp } from '../state.tsx';
import { Bar, Card, Err, FixBox, Seg, TempChip } from '../ui.tsx';
import { STRESS_KIND_TEXT, StressRuns, mmss, pickShownFans } from './StressRuns.tsx';

const KIND_OPTIONS: [StressKind, string][] = [
  ['cpu', STRESS_KIND_TEXT.cpu],
  ['memory', STRESS_KIND_TEXT.memory],
  ['both', STRESS_KIND_TEXT.both],
  ['gpu', STRESS_KIND_TEXT.gpu],
  ['cpu-gpu', STRESS_KIND_TEXT['cpu-gpu']],
];

export function Stress({ openSettings }: { openSettings: (card: string) => void }) {
  const { agent } = useApp();

  if (!agent) return <section><p className="dim">No PC online.</p></section>;
  const mod = agent.modules.find((m) => m.id === 'stress');
  if (!mod) {
    return (
      <section>
        <p className="warn">The agent on {agent.id} is too old for this page. Update it in Settings → Updates.</p>
      </section>
    );
  }

  return <StressBody key={agent.id} agentId={agent.id} modOk={mod.available.ok} openSettings={openSettings} />;
}

function StressBody({
  agentId,
  modOk,
  openSettings,
}: {
  agentId: string;
  modOk: boolean;
  openSettings: (card: string) => void;
}) {
  const [state, setState] = useState<StressState | null>(null);
  const [stateErr, setStateErr] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [kind, setKind] = useState<StressKind>('cpu');
  const [minutes, setMinutes] = useState('5');
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [finishTick, setFinishTick] = useState(0);
  const [announce, setAnnounce] = useState('');

  const alive = useRef(true);
  const reqSeq = useRef(0);
  const prevRunningId = useRef<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const loadState = useCallback(async (force = false) => {
    if (!modOk || !agentId) return;
    if (!force && document.visibilityState !== 'visible') return;
    const seq = ++reqSeq.current;
    try {
      const next = await cmd(agentId, 'stress.state');
      if (!alive.current || seq !== reqSeq.current) return;
      if (prevRunningId.current !== null && next.running === null) {
        setStopping(false);
        setAnnounce('Stress test ended.');
        setFinishTick((n) => n + 1);
      }
      prevRunningId.current = next.running?.id ?? null;
      setState(next);
      setStateErr('');
    } catch (e) {
      if (!alive.current || seq !== reqSeq.current) return;
      setState(null);
      setStateErr(errorText(e));
    }
  }, [agentId, modOk]);

  useEffect(() => {
    if (!modOk) return;
    void loadState(true);
    const timer = setInterval(() => { void loadState(); }, 2000);
    const onVis = () => { if (document.visibilityState === 'visible') void loadState(true); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [modOk, loadState]);

  const startTest = async (chosenKind: StressKind, chosenMinutes: number) => {
    const gpu = usesGpu(chosenKind);
    const yes = await ask({
      title: `Start stress test on ${agentId}?`,
      body: (
        <>
          <p>
            You run this test at your own risk. The PC gets hot, loud and slow for {chosenMinutes}{' '}
            {chosenMinutes === 1 ? 'minute' : 'minutes'}.
          </p>
          {gpu ? (
            <>
              <p>The screen can stutter during a GPU test. It checks heat and stability, not the card's memory.</p>
              <p>If the card is unstable the screen can go black or the PC can freeze, so save your work first.</p>
            </>
          ) : (
            <p>Save your work first. An unstable PC can freeze or restart.</p>
          )}
        </>
      ),
      ok: 'Start test',
      danger: true,
    });
    if (!yes || !alive.current) return;
    setStarting(true);
    setActionErr('');
    setAnnounce('');
    try {
      await cmd(agentId, 'stress.start', { kind: chosenKind, seconds: chosenMinutes * 60 });
      if (!alive.current) return;
      await loadState(true);
    } catch (e) {
      if (!alive.current) return;
      setActionErr(errorText(e));
      void loadState(true);
    } finally {
      if (alive.current) setStarting(false);
    }
  };

  const stopTest = async () => {
    setStopping(true);
    setActionErr('');
    try {
      await cmd(agentId, 'stress.stop');
      if (!alive.current) return;
      await loadState(true);
    } catch (e) {
      if (!alive.current) return;
      setStopping(false);
      setActionErr(errorText(e));
      void loadState(true);
    }
  };

  return (
    <section>
      <p className={announce ? 'hint' : 'sr-only'} role="status" aria-live="polite">{announce}</p>

      {modOk && (
        stateErr ? (
          <Err msg={stateErr} />
        ) : !state ? (
          <p className="dim">Loading…</p>
        ) : state.running ? (
          <RunningCard
            agentId={agentId}
            running={state.running}
            stopCpu={state.stopCpu}
            stopGpu={state.stopGpu ?? 105}
            stopping={stopping || state.running.end !== null}
            err={actionErr}
            onStop={stopTest}
          />
        ) : !state.enabled ? (
          <Card title="Stress test" right={<span className="chip off">Off</span>}>
            <p style={{ marginTop: 0 }}>
              Loads the CPU, memory and graphics card on purpose to check cooling and stability. The PC gets hot, loud and slow while a test runs.
            </p>
            <div className="row" style={{ marginBottom: 0 }}>
              <button type="button" onClick={() => openSettings(`${agentId}/stress`)}>Open settings</button>
            </div>
          </Card>
        ) : (
          <NewTestCard
            state={state}
            kind={kind}
            setKind={setKind}
            minutes={minutes}
            setMinutes={setMinutes}
            starting={starting}
            err={actionErr}
            onStart={startTest}
          />
        )
      )}

      <StressRuns agentId={agentId} finishTick={finishTick} />
    </section>
  );
}

function NewTestCard({
  state,
  kind,
  setKind,
  minutes,
  setMinutes,
  starting,
  err,
  onStart,
}: {
  state: StressState;
  kind: StressKind;
  setKind: (k: StressKind) => void;
  minutes: string;
  setMinutes: (m: string) => void;
  starting: boolean;
  err: string;
  onStart: (k: StressKind, mins: number) => void;
}) {
  const minuteList: number[] = STRESS_MINUTES.filter((m) => m <= state.maxMinutes);
  if (state.maxMinutes >= 1 && !minuteList.includes(state.maxMinutes)) {
    minuteList.push(state.maxMinutes);
  }
  const chosenMinutes = minuteList.includes(Number(minutes)) ? Number(minutes) : (minuteList[0] ?? 1);
  const lengthOptions: [string, string][] = minuteList.map((m) => [String(m), `${m} min`]);
  const gpuPicked = usesGpu(kind);
  const gpuBlock = gpuPicked && !state.gpu?.ok
    ? (state.gpu
        ? { reason: state.gpu.reason ?? 'GPU test is not available on this PC', fix: state.gpu.fix }
        : { reason: 'Update the dashboard on this PC to use the GPU test', fix: undefined })
    : null;
  const stopLimitsText = gpuPicked
    ? `CPU ${state.stopCpu} °C or GPU hotspot ${state.stopGpu ?? 105} °C`
    : `${state.stopCpu} °C`;

  return (
    <Card title="New test">
      <div className="field stress-kinds">
        What
        <Seg value={kind} options={KIND_OPTIONS} onChange={setKind} />
      </div>
      <div className="field">
        Length
        <Seg value={String(chosenMinutes)} options={lengthOptions} onChange={setMinutes} />
      </div>
      {gpuBlock && (
        <p className="warn">
          {gpuBlock.reason}
          <FixBox command={gpuBlock.fix} />
        </p>
      )}
      <p className="hint">
        Run these tests at your own risk. They push the CPU, memory or graphics card to the limit, and an unstable PC can freeze, restart or lose unsaved work. Save your work first.
      </p>
      {gpuPicked && (
        <p className="hint">
          The screen can stutter during a GPU test. It checks heat and stability, not the card's memory.
        </p>
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={starting || !!state.blocked || !!gpuBlock}
          onClick={() => onStart(kind, chosenMinutes)}
        >
          {starting ? 'Starting…' : 'Start test'}
        </button>
        {state.blocked && <span className="dim">{state.blocked}</span>}
      </div>
      <Err msg={err} />
      <p className="hint" style={{ marginBottom: 0 }}>
        Stops by itself at {stopLimitsText}, when a sensor can't be read, when memory runs low or a Steam game starts.
      </p>
    </Card>
  );
}

// The state is asked every 2 s, the live value comes every second: never show "highest" below "now".
const highest = (max: number | null | undefined, live: number | null | undefined) =>
  max == null && live == null ? null : Math.max(max ?? 0, live ?? 0);

function RunningCard({
  agentId,
  running,
  stopCpu,
  stopGpu,
  stopping,
  err,
  onStop,
}: {
  agentId: string;
  running: StressRunInfo;
  stopCpu: number;
  stopGpu: number;
  stopping: boolean;
  err: string;
  onStop: () => void;
}) {
  const { sample, fanPrefs, fanLabel } = useApp();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running.id]);

  const elapsedMs = Math.max(0, now - running.startedAt);
  const leftSec = Math.max(0, Math.ceil(running.seconds - elapsedMs / 1000));
  const progressPct = running.seconds > 0 ? Math.min(100, (elapsedMs / (running.seconds * 1000)) * 100) : 0;

  const fanIds = [...new Set([...Object.keys(sample?.fans ?? {}), ...Object.keys(running.summary.fans)])];
  const shownFans = pickShownFans(
    fanIds,
    fanPrefs.shown,
    (id) => Math.max(sample?.fans[id] ?? 0, running.summary.fans[id]?.max ?? 0),
  );

  const hasGpu = usesGpu(running.kind);
  const liveGpuTemp = sample?.gpu ? (sample.gpu.junction ?? sample.gpu.edge) : null;

  const cpuRows = (
    <>
      <tr>
        <td>CPU temperature <small className="dim" style={{ display: 'inline' }}>(limit {stopCpu} °C)</small></td>
        <td className="num">{n0(sample?.cpu.temp)} °C</td>
        <td className="num">{n0(highest(running.summary.temp.max, sample?.cpu.temp))} °C</td>
      </tr>
      <tr>
        <td>CPU power</td>
        <td className="num">{n0(sample?.cpu.watts)} W</td>
        <td className="num">{n0(highest(running.summary.watts.max, sample?.cpu.watts))} W</td>
      </tr>
      <tr>
        <td>CPU clock</td>
        <td className="num">{ghz(sample?.cpu.mhz)} GHz</td>
        <td className="num">{ghz(highest(running.summary.mhz.max, sample?.cpu.mhz))} GHz</td>
      </tr>
    </>
  );

  const gpuRows = hasGpu ? (
    <>
      <tr>
        <td>GPU hotspot <small className="dim" style={{ display: 'inline' }}>(limit {stopGpu} °C)</small></td>
        <td className="num">{n0(liveGpuTemp)} °C</td>
        <td className="num">{n0(highest(running.summary.gpu?.temp.max, liveGpuTemp))} °C</td>
      </tr>
      <tr>
        <td>GPU power</td>
        <td className="num">{n0(sample?.gpu?.watts)} W</td>
        <td className="num">{n0(highest(running.summary.gpu?.watts.max, sample?.gpu?.watts))} W</td>
      </tr>
      <tr>
        <td>GPU clock</td>
        <td className="num">{ghz(sample?.gpu?.mhz)} GHz</td>
        <td className="num">{ghz(highest(running.summary.gpu?.mhz.max, sample?.gpu?.mhz))} GHz</td>
      </tr>
    </>
  ) : null;

  return (
    <Card
      title="Running test"
      right={
        <span className="stress-chips">
          <span className="badge">{STRESS_KIND_TEXT[running.kind]}</span>
          {running.kind !== 'gpu' && <TempChip v={sample?.cpu.temp} lim={LIMITS.cpu} name="CPU" />}
          {hasGpu && <TempChip v={liveGpuTemp} lim={LIMITS.gpuJunction} name="GPU" />}
        </span>
      }
    >
      <div className="stress-timer">
        <div className="v">
          {stopping ? 'Stopping…' : mmss(leftSec)}
          {!stopping && <small> left</small>}
        </div>
        <span className="dim mono">{mmss(running.seconds)} total</span>
      </div>

      <Bar pct={progressPct} />

      <div className="row">
        <button type="button" className="danger stress-stop" disabled={stopping} onClick={onStop}>
          {stopping ? 'Stopping…' : 'Stop test'}
        </button>
      </div>

      <Err msg={err} />

      <div className="table-wrap">
        <table className="stress-live">
          <thead>
            <tr>
              <th>Sensor</th>
              <th className="num">Now</th>
              <th className="num">Highest so far</th>
            </tr>
          </thead>
          <tbody>
            {running.kind === 'gpu' ? <>{gpuRows}{cpuRows}</> : <>{cpuRows}{gpuRows}</>}
            {shownFans.map((id) => (
              <tr key={id}>
                <td>{fanLabel(id)}</td>
                <td className="num">{n0(sample?.fans[id])} rpm</td>
                <td className="num">{n0(highest(running.summary.fans[id]?.max, sample?.fans[id]))} rpm</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="hint" style={{ marginBottom: 0 }}>
        Closing this page doesn't stop the test on {agentId}.
      </p>
    </Card>
  );
}
