// Stress test module: runs stress-ng in an isolated low-priority user scope and watches CPU temp,
// free memory, fan tests, and games every second. Off by default in Settings.
import { randomUUID } from 'node:crypto';
import { logger } from '../../../../shared/log.ts';
import type { Availability, Sample } from '../../../../shared/protocol.ts';
import { defaults, type Section, type Values } from '../../../../shared/settings.ts';
import {
  STRESS_KINDS,
  isStressKind,
  summarize,
  thin,
  usesGpu,
  usesMemory,
  type StressEnd,
  type StressKind,
  type StressPoint,
  type StressRun,
  type StressRunInfo,
  type StressState,
} from '../../../../shared/stress.ts';
import { fanJobRunning } from '../fans/index.ts';
import type { AgentModule, Send } from '../types.ts';
import {
  checkAvailable,
  checkGpuAvailable,
  gameRunning,
  memAvailableGb,
  memoryToUse,
  memTotalGb,
  readThrottleCount,
  startTool,
  type ToolExit,
  type ToolHandle,
} from './linux.ts';
import { createWatch, type WatchHit, type WatchInput } from './watch.ts';

const log = logger('stress');

const SETTINGS: Section = {
  id: 'stress',
  title: 'Stress test',
  help: 'Puts heavy load on the CPU, memory and graphics card on purpose to test cooling and stability. Off by default.',
  fields: [
    { key: 'enabled', label: 'Allow stress tests on this PC', type: 'bool', default: false },
    {
      key: 'stopCpu',
      label: 'Stop the test at CPU',
      help: 'Some CPUs, like newer Ryzens, are made to run at 95 °C under full load: set it a little above that.',
      type: 'int',
      min: 60,
      max: 110,
      unit: '°C',
      default: 95,
    },
    {
      key: 'stopGpu',
      label: 'Stop the test at graphics card hotspot',
      help: 'The hottest spot on the chip. Many AMD cards slow themselves down at 110 °C.',
      type: 'int',
      min: 60,
      max: 110,
      unit: '°C',
      default: 105,
    },
    { key: 'maxMinutes', label: 'Longest test', type: 'int', min: 1, max: 60, unit: 'minutes', default: 30 },
  ],
};

type ActiveRun = {
  id: string;
  kind: StressKind;
  seconds: number;
  startedAt: number;
  startThrottle: number | null;
  points: StressPoint[];
  watch: (s: WatchInput) => WatchHit | null;
  chosen: { end: StressEnd; reason: string } | null;
  gameCached: boolean;
  gameChecking: boolean;
  lastGameCheckAt: number;
  tool: ToolHandle;
  done: Promise<void>;
};

let cachedAvailable: Availability | null = null;
function available(): Availability {
  if (cachedAvailable?.ok) return cachedAvailable;
  cachedAvailable = checkAvailable();
  return cachedAvailable;
}

let cachedGpuTools: Availability | null = null;
let lastGpuCheckAt = 0;
function gpuToolsAvailable(): Availability {
  if (cachedGpuTools?.ok) return cachedGpuTools;
  const now = Date.now();
  if (cachedGpuTools && now - lastGpuCheckAt < 60_000) return cachedGpuTools;
  lastGpuCheckAt = now;
  cachedGpuTools = checkGpuAvailable();
  return cachedGpuTools;
}

function gpuTemp(s: Sample | null): number | null {
  return s?.gpu ? (s.gpu.junction ?? s.gpu.edge) : null;
}

function makePoint(t: number, s: Sample, kind: StressKind): StressPoint {
  const pt: StressPoint = {
    t,
    temp: s.cpu.temp,
    watts: s.cpu.watts,
    mhz: s.cpu.mhz,
    usage: s.cpu.usage,
    fans: { ...s.fans },
  };
  if (usesGpu(kind)) {
    pt.gpu = {
      temp: gpuTemp(s),
      watts: s.gpu?.watts ?? null,
      mhz: s.gpu?.mhz ?? null,
      usage: s.gpu?.usage ?? null,
    };
  }
  return pt;
}

function toRunInfo(run: ActiveRun): StressRunInfo {
  return {
    id: run.id,
    kind: run.kind,
    seconds: run.seconds,
    startedAt: run.startedAt,
    endedAt: null,
    end: run.chosen?.end ?? null,
    reason: run.chosen?.reason ?? '',
    errors: [],
    throttled: null,
    summary: summarize(run.points),
  };
}

export function stressModule(send: Send): AgentModule {
  let settings: Values = defaults(SETTINGS);
  let lastSample: Sample | null = null;
  let active: ActiveRun | null = null;
  let starting = false;
  let lastRun: StressRun | null = null;
  let disconnectSeq = 0;

  process.on('exit', () => {
    active?.tool.kill();
  });

  const stopCpu = () => Number(settings.stopCpu);
  const stopGpu = () => Number(settings.stopGpu);
  const maxMinutes = () => Number(settings.maxMinutes);

  function gpuState(): Availability {
    if (!lastSample?.gpu || gpuTemp(lastSample) === null) {
      return { ok: false, reason: 'No graphics card with a readable temperature found on this PC' };
    }
    return gpuToolsAvailable();
  }

  function gpuBlockReason(): string | null {
    const g = gpuState();
    if (!g.ok) return g.reason ?? 'GPU stress test is not available on this PC';
    const gt = gpuTemp(lastSample);
    if (gt !== null && gt >= stopGpu()) {
      return `Graphics card is already at ${gt} °C (stop limit is ${stopGpu()} °C)`;
    }
    return null;
  }

  function finish(run: ActiveRun, end: StressEnd, reason: string): Promise<void> {
    if (!run.chosen) run.chosen = { end, reason };
    run.tool.stop();
    return run.done;
  }

  function syncBlockReason(): string | null {
    if (!settings.enabled) return 'Turn on "Allow stress tests on this PC" in Settings first';
    if (!lastSample || lastSample.cpu.temp === null) return 'CPU temperature cannot be read on this PC';
    if (lastSample.cpu.temp >= stopCpu()) {
      return `CPU is already at ${lastSample.cpu.temp} °C (stop limit is ${stopCpu()} °C)`;
    }
    if (fanJobRunning()) return 'Wait for the fan calibration or control test to finish first';
    if (memAvailableGb() < 1) return 'Less than 1 GB of free memory is available';
    return null;
  }

  async function state(): Promise<StressState> {
    let blocked: string | null = null;
    if (!active) {
      blocked = starting
        ? 'A stress test is starting'
        : syncBlockReason() ?? ((await gameRunning()) ? 'Close the running Steam game first' : null);
    }
    return {
      enabled: Boolean(settings.enabled),
      stopCpu: stopCpu(),
      stopGpu: stopGpu(),
      maxMinutes: maxMinutes(),
      running: active ? toRunInfo(active) : null,
      blocked,
      gpu: gpuState(),
    };
  }

  async function start(payload: any): Promise<StressRunInfo> {
    const kind: unknown = payload?.kind;
    const seconds: unknown = payload?.seconds;
    if (!isStressKind(kind)) throw new Error(`Pick a stress test kind: ${STRESS_KINDS.join(', ')}`);
    const maxSec = maxMinutes() * 60;
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 10 || seconds > maxSec) {
      throw new Error(`Test length must be a whole number of seconds between 10 and ${maxSec}`);
    }
    if (starting || active) throw new Error('A stress test is already running');

    starting = true;
    const seq = disconnectSeq;
    try {
      const pre = syncBlockReason() ?? (usesGpu(kind) ? gpuBlockReason() : null);
      if (pre) throw new Error(pre);
      if (await gameRunning()) throw new Error('Close the running Steam game first');
      if (seq !== disconnectSeq) throw new Error('Disconnected from core while starting');
      if (active) throw new Error('A stress test is already running');
      const after = syncBlockReason() ?? (usesGpu(kind) ? gpuBlockReason() : null);
      if (after) throw new Error(after);

      let memGb = 1;
      if (usesMemory(kind)) {
        const use = memoryToUse(memAvailableGb(), memTotalGb());
        if (use === null) throw new Error('Not enough free memory for a memory test (close heavy apps first)');
        memGb = use;
      }

      const startedAt = Date.now();
      const id = randomUUID();
      const startThrottle = kind === 'gpu' ? null : readThrottleCount();
      const points = lastSample ? [makePoint(0, lastSample, kind)] : [];

      let resolveDone!: () => void;
      const done = new Promise<void>((r) => { resolveDone = r; });

      let run: ActiveRun | null = null;
      const onToolEnd = (exit: ToolExit) => {
        if (!run) return;
        const endedAt = Date.now();
        const ranWholeTime = (endedAt - run.startedAt) / 1000 >= run.seconds - 1;
        const errors = [...exit.errors];
        const verifyFail = run.kind !== 'gpu' && exit.code === 2;
        let end: StressEnd;
        let reason: string;

        if (run.chosen) {
          end = run.chosen.end;
          reason = run.chosen.reason;
        } else if (errors.length > 0 || verifyFail) {
          if (verifyFail && !errors.length) {
            errors.push(exit.tail || 'The load tool reported a verification failure');
          }
          if (ranWholeTime) {
            end = 'done';
            reason = '';
          } else {
            end = 'failed';
            reason = errors[0] ?? (exit.tail || `The load tool exited early (code ${exit.code ?? exit.signal})`);
          }
        } else if (exit.code === 0) {
          end = 'done';
          reason = '';
        } else {
          end = 'failed';
          reason = exit.tail || (exit.signal ? `The load tool stopped (${exit.signal})` : `The load tool failed (code ${exit.code})`);
        }

        const nowThrottle = run.startThrottle !== null ? readThrottleCount() : null;
        const throttled = run.startThrottle !== null && nowThrottle !== null
          ? Math.max(0, nowThrottle - run.startThrottle)
          : null;

        const finalRun: StressRun = {
          id: run.id,
          kind: run.kind,
          seconds: run.seconds,
          startedAt: run.startedAt,
          endedAt,
          end,
          reason,
          errors: errors.slice(0, 20),
          throttled,
          summary: summarize(run.points),
          points: thin(run.points),
        };

        if (active === run) active = null;
        lastRun = finalRun;
        log.info(`stress test ${finalRun.id} ended (${finalRun.end})`, { kind: finalRun.kind, reason: finalRun.reason });
        send('stress.done', finalRun);
        resolveDone();
      };

      let earlyExit: ToolExit | null = null;
      const tool = startTool(kind, seconds, memGb, (exit) => {
        if (!run) { earlyExit = exit; return; }
        onToolEnd(exit);
      });

      run = {
        id,
        kind,
        seconds,
        startedAt,
        startThrottle,
        points,
        watch: createWatch({ stopCpu, stopGpu }),
        chosen: null,
        gameCached: false,
        gameChecking: false,
        lastGameCheckAt: startedAt,
        tool,
        done,
      };
      active = run;
      log.info(`stress test ${id} started`, { kind, seconds, memGb });
      if (earlyExit) onToolEnd(earlyExit);
      return toRunInfo(run);
    } finally {
      starting = false;
    }
  }

  return {
    id: 'stress',
    title: 'Stress test',
    available,
    settings: SETTINGS,
    applySettings: (v) => {
      settings = v;
      if (!v.enabled && active) {
        void finish(active, 'stopped', 'Stress tests were turned off in Settings');
      }
    },
    tick: (sample) => {
      try {
        lastSample = sample;
        const run = active;
        if (!run) return;

        const t = Math.max(0, Math.round((sample.ts - run.startedAt) / 1000));
        const pt = makePoint(t, sample, run.kind);
        if (run.points.at(-1)?.t === t) run.points[run.points.length - 1] = pt;
        else run.points.push(pt);

        const now = Date.now();
        if (now - run.lastGameCheckAt >= 5000 && !run.gameChecking) {
          run.gameChecking = true;
          run.lastGameCheckAt = now;
          gameRunning()
            .then((g) => { run.gameCached = g; })
            .catch(() => {})
            .finally(() => { run.gameChecking = false; });
        }

        const hit = run.watch({
          cpuTemp: sample.cpu.temp,
          freeGb: memAvailableGb(),
          fanTest: fanJobRunning(),
          game: run.gameCached,
          ...(usesGpu(run.kind)
            ? { gpu: { temp: gpuTemp(sample), usage: sample.gpu?.usage ?? null } }
            : {}),
        });
        if (hit) void finish(run, hit.end, hit.reason);
      } catch (e) {
        log.error('stress tick error', e);
      }
    },
    onDisconnect: () => {
      disconnectSeq++;
      if (active) {
        void finish(active, 'disconnected', 'The dashboard went away, so nobody could have pressed Stop');
      }
    },
    commands: {
      'stress.state': () => state(),
      'stress.start': (p) => start(p),
      'stress.stop': async () => {
        if (active) await finish(active, 'stopped', 'Stopped by you');
        return state();
      },
      'stress.last': () => lastRun,
    },
  };
}
