// Pure 1 s safety watch during a stress test. Counters reset as soon as a condition clears.
import type { StressEnd } from '../../../../shared/stress.ts';

export type WatchInput = {
  cpuTemp: number | null;
  freeGb: number;
  fanTest: boolean;
  game: boolean;
};

export type WatchHit = {
  end: StressEnd;
  reason: string;
};

export function createWatch(opts: { stopCpu: number | (() => number) }): (s: WatchInput) => WatchHit | null {
  let hot = 0;
  let noSensor = 0;
  let lowMem = 0;

  return (s: WatchInput): WatchHit | null => {
    const limit = typeof opts.stopCpu === 'function' ? opts.stopCpu() : opts.stopCpu;

    if (s.cpuTemp === null) {
      noSensor++;
      hot = 0;
    } else {
      noSensor = 0;
      hot = s.cpuTemp >= limit ? hot + 1 : 0;
    }

    lowMem = s.freeGb < 1 ? lowMem + 1 : 0;

    if (hot >= 3) {
      return { end: 'too-hot', reason: `CPU reached ${s.cpuTemp} °C (stop limit ${limit} °C)` };
    }
    if (noSensor >= 5) {
      return { end: 'no-sensor', reason: 'Could not read the CPU temperature for 5 seconds' };
    }
    if (lowMem >= 2) {
      return { end: 'low-memory', reason: `Free memory dropped below 1 GB (${s.freeGb.toFixed(1)} GB left)` };
    }
    if (s.fanTest) {
      return { end: 'fan-test', reason: 'Stopped because a fan calibration or control test started' };
    }
    if (s.game) {
      return { end: 'game', reason: 'Stopped because a Steam game started' };
    }
    return null;
  };
}
