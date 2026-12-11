import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STRESS_KINDS,
  isStressKind,
  summarize,
  thin,
  usesCpu,
  usesGpu,
  usesMemory,
  type StressPoint,
  type StressRun,
} from '../apps/shared/stress.ts';
import { createWatch } from '../apps/agent/src/modules/stress/watch.ts';
import {
  GPU_SHADER,
  cleanStressError,
  gpuArgs,
  isStressError,
  memoryToUse,
  stressArgs,
} from '../apps/agent/src/modules/stress/linux.ts';

const dbFile = join(tmpdir(), `pc-dashboard-test-stress-${process.pid}.db`);
for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true });
process.env.DB_PATH = dbFile;

const { db } = await import('../apps/core/src/db.ts');
const { saveRun, listRuns, getRun, deleteRun } = await import('../apps/core/src/stress.ts');

after(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true });
});

const okSample = { cpuTemp: 70 as number | null, freeGb: 8, fanTest: false, game: false };

test('watch: triggers on streaks, resets counters when cleared, and stops immediately on fanTest/game', () => {
  const w = createWatch({ stopCpu: 95 });

  // 2 hot samples + 1 cool -> counter resets, needs 3 hot in a row
  assert.equal(w({ ...okSample, cpuTemp: 95 }), null);
  assert.equal(w({ ...okSample, cpuTemp: 98 }), null);
  assert.equal(w({ ...okSample, cpuTemp: 94.9 }), null);
  assert.equal(w({ ...okSample, cpuTemp: 95 }), null);
  assert.equal(w({ ...okSample, cpuTemp: 96 }), null);
  assert.equal(w({ ...okSample, cpuTemp: 97 })?.end, 'too-hot');

  // 4 nulls + 1 reading -> resets, needs 5 nulls in a row
  const wSensor = createWatch({ stopCpu: 95 });
  for (let i = 0; i < 4; i++) assert.equal(wSensor({ ...okSample, cpuTemp: null }), null);
  assert.equal(wSensor(okSample), null);
  for (let i = 0; i < 4; i++) assert.equal(wSensor({ ...okSample, cpuTemp: null }), null);
  assert.equal(wSensor({ ...okSample, cpuTemp: null })?.end, 'no-sensor');

  // 1 low-mem + 1 ok -> resets, needs 2 in a row
  const wMem = createWatch({ stopCpu: 95 });
  assert.equal(wMem({ ...okSample, freeGb: 0.9 }), null);
  assert.equal(wMem({ ...okSample, freeGb: 1.0 }), null);
  assert.equal(wMem({ ...okSample, freeGb: 0.8 }), null);
  assert.equal(wMem({ ...okSample, freeGb: 0.5 })?.end, 'low-memory');

  // Immediate stops
  assert.equal(createWatch({ stopCpu: 95 })({ ...okSample, fanTest: true })?.end, 'fan-test');
  assert.equal(createWatch({ stopCpu: 95 })({ ...okSample, game: true })?.end, 'game');
});

test('summarize: skips nulls, rounds to 1 decimal, and returns null when empty', () => {
  assert.deepEqual(summarize([]), {
    temp: { start: null, avg: null, max: null },
    watts: { start: null, avg: null, max: null },
    mhz: { start: null, min: null, avg: null, max: null },
    fans: {},
  });

  const pts: StressPoint[] = [
    { t: 0, temp: null, watts: 45.04, mhz: 4800, usage: 100, fans: { f1: 1000, f2: null } },
    { t: 1, temp: 60.12, watts: null, mhz: 4500, usage: 100, fans: { f1: 1500, f2: null } },
    { t: 2, temp: 80.56, watts: 95.33, mhz: 4650, usage: 100, fans: { f1: null, f2: null } },
  ];
  assert.deepEqual(summarize(pts), {
    temp: { start: 60.1, avg: 70.3, max: 80.6 },
    watts: { start: 45, avg: 70.2, max: 95.3 },
    mhz: { start: 4800, min: 4500, avg: 4650, max: 4800 },
    fans: {
      f1: { avg: 1250, max: 1500 },
      f2: { avg: null, max: null },
    },
  });
});

test('thin: keeps short arrays intact and spaces longer ones evenly keeping first and last', () => {
  assert.deepEqual(thin([1, 2, 3], 5), [1, 2, 3]);
  const hundred = Array.from({ length: 100 }, (_, i) => i);
  const out = thin(hundred, 5);
  assert.equal(out.length, 5);
  assert.equal(out[0], 0);
  assert.equal(out.at(-1), 99);
  assert.deepEqual(out, [0, 25, 50, 74, 99]);
});

test('stressArgs and cleanStressError', () => {
  const dir = tmpdir();
  assert.deepEqual(stressArgs('cpu', 60, 4), [
    '--cpu', '0', '--cpu-method', 'all',
    '--verify', '--timeout', '60s', '--temp-path', dir,
  ]);
  assert.deepEqual(stressArgs('memory', 300, 2.5), [
    '--vm', '4', '--vm-bytes', '2560M', '--vm-keep',
    '--verify', '--timeout', '300s', '--temp-path', dir,
  ]);
  assert.deepEqual(stressArgs('both', 120, 4), [
    '--cpu', '0', '--cpu-method', 'all',
    '--vm', '4', '--vm-bytes', '4096M', '--vm-keep',
    '--verify', '--timeout', '120s', '--temp-path', dir,
  ]);
  assert.equal(cleanStressError('stress-ng: fail:  [1234] vm: bad byte'), 'vm: bad byte');
});

test('memoryToUse: reserves max(4, 15% of total) and refuses below 1 GB', () => {
  assert.equal(memoryToUse(10, 16), 6);     // reserve max(4, 2.4) = 4
  assert.equal(memoryToUse(10, 32), 5.2);   // reserve max(4, 4.8) = 4.8
  assert.equal(memoryToUse(5.8, 32), 1);    // exact 1.0 boundary (no float underflow)
  assert.equal(memoryToUse(4.99, 16), null);
  assert.equal(memoryToUse(10, 64), null);  // reserve 9.6 -> 0.4 < 1
});

test('core stress storage: saveRun INSERT OR IGNORE, listRuns strips points, getRun and deleteRun', () => {
  const mk = (id: string, startedAt: number): StressRun => ({
    id,
    kind: 'cpu',
    seconds: 60,
    startedAt,
    endedAt: startedAt + 60_000,
    end: 'done',
    reason: '',
    errors: [],
    throttled: 0,
    summary: summarize([]),
    points: [{ t: 0, temp: 55, watts: 40, mhz: 4500, usage: 99, fans: {} }],
  });

  assert.equal(saveRun('pc1', mk('r1', 1000)), true);
  assert.equal(saveRun('pc1', mk('r1', 9999)), false); // INSERT OR IGNORE
  assert.equal(saveRun('pc1', mk('r2', 2000)), true);

  const list = listRuns('pc1');
  assert.deepEqual(list.map((r) => r.id), ['r2', 'r1']);
  assert.equal('points' in list[0], false);

  assert.equal(getRun('pc1', 'r1')?.points.length, 1);
  assert.equal(deleteRun('pc1', 'r1'), true);
  assert.equal(getRun('pc1', 'r1'), null);
});

test('usesCpu, usesMemory, usesGpu helpers across all stress kinds', () => {
  assert.deepEqual(STRESS_KINDS, ['cpu', 'memory', 'both', 'gpu', 'cpu-gpu']);
  for (const k of STRESS_KINDS) assert.equal(isStressKind(k), true);
  assert.equal(isStressKind('other'), false);

  assert.deepEqual(STRESS_KINDS.filter(usesCpu), ['cpu', 'both', 'cpu-gpu']);
  assert.deepEqual(STRESS_KINDS.filter(usesMemory), ['memory', 'both']);
  assert.deepEqual(STRESS_KINDS.filter(usesGpu), ['gpu', 'cpu-gpu']);
});

test('watch GPU rules: hot 3 s, no-sensor 5 s, idle 10 s, and ignored without gpu', () => {
  const okGpu = { temp: 75 as number | null, usage: 98 as number | null };

  // GPU hotspot >= stopGpu 3 s in a row (resets on cool reading)
  const wHot = createWatch({ stopCpu: 95, stopGpu: () => 105 });
  assert.equal(wHot({ ...okSample, gpu: { ...okGpu, temp: 105 } }), null);
  assert.equal(wHot({ ...okSample, gpu: { ...okGpu, temp: 107 } }), null);
  assert.equal(wHot({ ...okSample, gpu: { ...okGpu, temp: 104.9 } }), null);
  assert.equal(wHot({ ...okSample, gpu: { ...okGpu, temp: 105 } }), null);
  assert.equal(wHot({ ...okSample, gpu: { ...okGpu, temp: 105 } }), null);
  assert.deepEqual(wHot({ ...okSample, gpu: { ...okGpu, temp: 106 } }), {
    end: 'too-hot',
    reason: 'Graphics card reached 106 °C (stop limit 105 °C)',
  });

  // GPU temp null 5 s in a row (resets on valid reading)
  const wSensor = createWatch({ stopCpu: 95, stopGpu: 105 });
  for (let i = 0; i < 4; i++) assert.equal(wSensor({ ...okSample, gpu: { ...okGpu, temp: null } }), null);
  assert.equal(wSensor({ ...okSample, gpu: okGpu }), null);
  for (let i = 0; i < 4; i++) assert.equal(wSensor({ ...okSample, gpu: { ...okGpu, temp: null } }), null);
  assert.deepEqual(wSensor({ ...okSample, gpu: { ...okGpu, temp: null } }), {
    end: 'no-sensor',
    reason: 'Could not read the graphics card temperature for 5 seconds',
  });

  // GPU usage not null and < 30 for 10 s in a row (resets on >= 30 or null)
  const wIdle = createWatch({ stopCpu: 95, stopGpu: 105 });
  for (let i = 0; i < 9; i++) assert.equal(wIdle({ ...okSample, gpu: { ...okGpu, usage: 12 } }), null);
  assert.equal(wIdle({ ...okSample, gpu: { ...okGpu, usage: 30 } }), null); // 30 clears it
  for (let i = 0; i < 9; i++) assert.equal(wIdle({ ...okSample, gpu: { ...okGpu, usage: 0 } }), null);
  assert.equal(wIdle({ ...okSample, gpu: { ...okGpu, usage: null } }), null); // null clears it
  for (let i = 0; i < 9; i++) assert.equal(wIdle({ ...okSample, gpu: { ...okGpu, usage: 29 } }), null);
  assert.deepEqual(wIdle({ ...okSample, gpu: { ...okGpu, usage: 5 } }), {
    end: 'failed',
    reason: 'The load is not reaching the graphics card (it stayed almost idle)',
  });

  // GPU rules are not applied when gpu is omitted
  const wCpuOnly = createWatch({ stopCpu: 95, stopGpu: 60 });
  for (let i = 0; i < 15; i++) assert.equal(wCpuOnly(okSample), null);
});

test('summarize: omits gpu without gpu points and computes summary.gpu when present', () => {
  const cpuOnly: StressPoint[] = [
    { t: 0, temp: 55, watts: 40, mhz: 4500, usage: 99, fans: {} },
  ];
  assert.equal('gpu' in summarize(cpuOnly), false);

  const withGpu: StressPoint[] = [
    { t: 0, temp: 50, watts: 35, mhz: 4200, usage: 20, fans: {}, gpu: { temp: null, watts: 120.04, mhz: 2400, usage: 99 } },
    { t: 1, temp: 52, watts: 36, mhz: 4300, usage: 22, fans: {}, gpu: { temp: 70.14, watts: null, mhz: 2100, usage: 99 } },
    { t: 2, temp: 54, watts: 37, mhz: 4400, usage: 21, fans: {}, gpu: { temp: 84.56, watts: 200.33, mhz: 2250, usage: 100 } },
  ];
  assert.deepEqual(summarize(withGpu).gpu, {
    temp: { start: 70.1, avg: 77.4, max: 84.6 },
    watts: { start: 120, avg: 160.2, max: 200.3 },
    mhz: { start: 2400, min: 2100, avg: 2250, max: 2400 },
  });
});

test('gpuArgs and stressArgs for cpu-gpu', () => {
  assert.deepEqual(stressArgs('cpu-gpu', 60, 4), stressArgs('cpu', 60, 4));

  assert.equal(GPU_SHADER.includes('"'), false);
  assert.equal(GPU_SHADER.startsWith('#version 100\n#ifdef GL_ES\nprecision highp float;\n#endif\n'), true);
  assert.equal(GPU_SHADER.includes('for(int i=0;i<1500;i++)'), true);

  const args = gpuArgs(90);
  assert.deepEqual(args.slice(0, 5), ['-k', '3', '90s', 'gst-launch-1.0', '-q']);
  const fragIdx = args.indexOf('glshader') + 1;
  assert.equal(args[fragIdx], `fragment="${GPU_SHADER}"`);
  assert.equal(args.includes('gldownload'), true);
  assert.equal(args.at(-1), 'sync=false');
});

test('only real failure lines count as errors, not the "failed: 0" summary', () => {
  assert.equal(isStressError('stress-ng: fail:  [12] cpu: prime error detected'), true);
  assert.equal(isStressError('stress-ng: info:  [12] failed: 0'), false);
});
