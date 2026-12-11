// Stress test types and pure helpers, shared by agent, core and browser.
import type { Availability } from './protocol.ts';

export const STRESS_KINDS = ['cpu', 'memory', 'both', 'gpu', 'cpu-gpu'] as const;
export type StressKind = (typeof STRESS_KINDS)[number];
export const STRESS_MINUTES = [1, 5, 15, 30] as const;

export const usesCpu = (kind: StressKind): boolean => kind === 'cpu' || kind === 'both' || kind === 'cpu-gpu';
export const usesMemory = (kind: StressKind): boolean => kind === 'memory' || kind === 'both';
export const usesGpu = (kind: StressKind): boolean => kind === 'gpu' || kind === 'cpu-gpu';

export type StressEnd =
  | 'done'
  | 'stopped'
  | 'too-hot'
  | 'no-sensor'
  | 'low-memory'
  | 'fan-test'
  | 'game'
  | 'disconnected'
  | 'failed';

export type StressPoint = {
  t: number; // seconds since start
  temp: number | null;
  watts: number | null;
  mhz: number | null;
  usage: number | null;
  fans: Record<string, number | null>;
  gpu?: {
    temp: number | null; // hotspot
    watts: number | null;
    mhz: number | null;
    usage: number | null;
  };
};

export type MinMax = {
  start: number | null;
  avg: number | null;
  max: number | null;
};

export type StressSummary = {
  temp: MinMax;
  watts: MinMax;
  mhz: MinMax & { min: number | null };
  fans: Record<string, { avg: number | null; max: number | null }>;
  gpu?: {
    temp: MinMax;
    watts: MinMax;
    mhz: MinMax & { min: number | null };
  };
};

export type StressRun = {
  id: string;
  kind: StressKind;
  seconds: number;
  startedAt: number;
  endedAt: number | null;
  end: StressEnd | null;
  reason: string;          // plain English, '' when done
  errors: string[];        // calculation/memory errors reported by the tool, max 20
  throttled: number | null; // times the CPU slowed down from heat during the run; null = not reported
  summary: StressSummary;
  points: StressPoint[];
};

export type StressRunInfo = Omit<StressRun, 'points'>;

export type StressState = {
  enabled: boolean;
  stopCpu: number;
  stopGpu?: number;
  maxMinutes: number;
  running: StressRunInfo | null;
  blocked: string | null;
  gpu?: Availability;
};

export function isStressKind(v: unknown): v is StressKind {
  return (STRESS_KINDS as readonly unknown[]).includes(v);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function numberStats(vals: (number | null)[]): MinMax & { min: number | null } {
  const nums = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return { start: null, min: null, avg: null, max: null };
  let min = nums[0];
  let max = nums[0];
  let sum = 0;
  for (const n of nums) {
    if (n < min) min = n;
    if (n > max) max = n;
    sum += n;
  }
  return {
    start: round1(nums[0]),
    min: round1(min),
    avg: round1(sum / nums.length),
    max: round1(max),
  };
}

export function summarize(points: readonly StressPoint[]): StressSummary {
  const t = numberStats(points.map((p) => p.temp));
  const w = numberStats(points.map((p) => p.watts));
  const m = numberStats(points.map((p) => p.mhz));
  const fanIds = new Set<string>();
  for (const p of points) {
    for (const k of Object.keys(p.fans)) fanIds.add(k);
  }
  const fans: Record<string, { avg: number | null; max: number | null }> = {};
  for (const id of fanIds) {
    const f = numberStats(points.map((p) => p.fans[id] ?? null));
    fans[id] = { avg: f.avg, max: f.max };
  }
  const summary: StressSummary = {
    temp: { start: t.start, avg: t.avg, max: t.max },
    watts: { start: w.start, avg: w.avg, max: w.max },
    mhz: m,
    fans,
  };
  if (points.some((p) => p.gpu !== undefined)) {
    const gt = numberStats(points.map((p) => p.gpu?.temp ?? null));
    const gw = numberStats(points.map((p) => p.gpu?.watts ?? null));
    const gm = numberStats(points.map((p) => p.gpu?.mhz ?? null));
    summary.gpu = {
      temp: { start: gt.start, avg: gt.avg, max: gt.max },
      watts: { start: gw.start, avg: gw.avg, max: gw.max },
      mhz: gm,
    };
  }
  return summary;
}

export function thin<T>(points: readonly T[], max = 300): T[] {
  if (max <= 0) return [];
  if (points.length <= max) return [...points];
  if (max === 1) return [points[0]];
  const last = points.length - 1;
  return Array.from({ length: max }, (_, i) => points[Math.round((i * last) / (max - 1))]);
}
