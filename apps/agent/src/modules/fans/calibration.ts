// Calibration and "Test control": slow jobs that drive one fan step by step. Only one runs at a time.
// The job object lives in index.ts state; abort is set by Stop or by the panic check in tick().
import type { Calibration, TestResult } from './engine.ts';
import { header, readRpm, writePwm } from './headers-linux.ts';

export type Job = { fan: string; kind: 'calibration' | 'test'; step: string; pct: number; rpm: number | null; abort: string | null };
const STEP_MS = 4000; // how long each calibration step is held before reading the RPM
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Set a %, wait, read the RPM. Checks for Stop / too hot before and after the wait.
async function hold(job: Job, step: string, pct: number, ms = STEP_MS) {
  const h = header(job.fan)!;
  if (job.abort) throw new Error(job.abort);
  Object.assign(job, { step, pct });
  writePwm(h, pct * 2.55);
  await sleep(ms);
  if (job.abort) throw new Error(job.abort);
  job.rpm = readRpm(h);
  return job.rpm;
}

// 100 % then 50 %: the RPM must drop by more than 15 %.
export async function controlTest(job: Job): Promise<TestResult> {
  const rpmFull = await hold(job, 'Full speed', 100, 6000);
  const rpmHalf = await hold(job, 'Half speed', 50, 6000);
  await hold(job, 'Back to full', 100, 3000);
  return { at: new Date().toISOString(), ok: rpmFull > 0 && rpmHalf < rpmFull * 0.85, rpmFull, rpmHalf };
}

// FanControl-style: 100 % -> down in 5 % steps until the fan stops (stop % = lowest that still spins),
// then up in 5 % steps until it spins again (start %).
export async function calibrate(job: Job): Promise<Calibration> {
  const points: [number, number][] = [];
  const maxRpm = await hold(job, 'Full speed', 100, 6000);
  if (!maxRpm) throw new Error('no RPM reading at 100% - is a fan connected to this header?');
  points.push([100, maxRpm]);

  let stopPct = 0, stopped = false;
  for (let p = 95; p >= 0; p -= 5) {
    const r = await hold(job, `Going down: ${p}%`, p);
    points.push([p, r]);
    if (r === 0) { stopped = true; break; }
    stopPct = p;
  }
  let startPct = 0;
  if (stopped) {
    await hold(job, 'Letting it stop fully', 0);
    for (let p = 5; p <= 100; p += 5) {
      if ((await hold(job, `Going up: ${p}%`, p)) > 0) { startPct = p; break; }
    }
  }
  points.sort((a, b) => a[0] - b[0]);
  return { at: new Date().toISOString(), maxRpm, stopPct, startPct, points };
}
