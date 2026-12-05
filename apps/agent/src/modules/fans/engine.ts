// Fan engine: pure functions, no file access (tested in test/fans-engine.test.ts).
// Profiles (CoolerControl-style): fixed %, graph (temp -> % curve), mix (max/avg of other profiles).
// Each fan header gets one profile, "manual" (slider) or nothing (= not managed, BIOS keeps control).

export type Point = [number, number]; // [°C, %]
export type Fn = 'standard' | 'smooth';
export type Profile =
  | { name: string; type: 'fixed'; duty: number; fn: Fn }
  | { name: string; type: 'graph'; source: string; points: Point[]; fn: Fn }
  | { name: string; type: 'mix'; members: string[]; mix: 'max' | 'avg'; fn: Fn };
// manual = slider %, scale = map 0-100 % onto the spinning range, pump = never below the pump floor, no calibration
export type FanOpts = { manual?: number; scale?: boolean; pump?: boolean };
export type FanConfig = {
  profiles: Record<string, Profile>;
  assign: Record<string, string | null>; // fan id -> profile id | 'manual' | null
  fans: Record<string, FanOpts>;
  allow: Record<string, boolean>;        // fan id -> the user turned on "Allow control"
};
export type TestResult = { at: string; ok: boolean; rpmFull: number; rpmHalf: number; note?: string };
export type Calibration = { at: string; maxRpm: number; stopPct: number; startPct: number; points: [number, number][] }; // [%, rpm]
export type Limits = { hardFloor: number; pumpFloor: number };

// Defaults: a CPU curve, a GPU curve and their max for case fans. Nothing is assigned until the user picks it.
export const DEFAULT_CONFIG: FanConfig = {
  profiles: {
    cpuCurve: { name: 'CPU curve', type: 'graph', source: 'cpu', points: [[40, 30], [60, 40], [75, 65], [85, 100]], fn: 'standard' },
    gpuCurve: { name: 'GPU curve', type: 'graph', source: 'gpuJunction', points: [[45, 30], [65, 45], [80, 75], [90, 100]], fn: 'standard' },
    caseFans: { name: 'Case fans (max CPU/GPU)', type: 'mix', members: ['cpuCurve', 'gpuCurve'], mix: 'max', fn: 'smooth' },
    full: { name: 'Full speed', type: 'fixed', duty: 100, fn: 'standard' },
  },
  assign: {},
  fans: {},
  allow: {},
};

// What validate() needs to know about this PC. sources = null skips the temp source check (used when loading
// the saved file: a drive that is gone must not wipe the whole config; its curve then reads null -> 100 %).
export type ValidateCtx = { headers: string[]; sources: string[] | null; tests: Record<string, TestResult> };

// Throws with a readable message if a config (from the UI or the file) is wrong. Returns a cleaned copy.
export function validateConfig(input: unknown, ctx: ValidateCtx): FanConfig {
  const c = structuredClone(input) as any;
  if (!c || typeof c.profiles !== 'object' || typeof c.assign !== 'object') throw new Error('config needs profiles + assign');
  c.fans ??= {};
  c.allow ??= {};
  const isHeader = (fan: string) => ctx.headers.includes(fan);
  for (const [fan, on] of Object.entries<any>(c.allow)) {
    if (!isHeader(fan)) throw new Error(`${fan}: not a fan header on this PC`);
    if (typeof on !== 'boolean') throw new Error(`${fan}: allow must be true/false`);
    if (on && !ctx.tests[fan]?.ok) throw new Error(`${fan}: run "Test control" first, it has to pass`);
  }
  for (const [fan, o] of Object.entries<any>(c.fans)) {
    if (!isHeader(fan)) throw new Error(`${fan}: not a fan header on this PC`);
    if (o.manual !== undefined && !(o.manual >= 0 && o.manual <= 100)) throw new Error(`${fan}: manual speed must be 0-100 %`);
    if (o.scale !== undefined && typeof o.scale !== 'boolean') throw new Error(`${fan}: scale must be true/false`);
    if (o.pump !== undefined && typeof o.pump !== 'boolean') throw new Error(`${fan}: pump must be true/false`);
  }
  for (const [id, p] of Object.entries<any>(c.profiles)) {
    if (!/^[\w-]{1,40}$/.test(id) || id === 'manual') throw new Error(`bad profile id ${id}`);
    if (typeof p.name !== 'string' || !p.name.trim()) throw new Error(`profile ${id}: name missing`);
    if (!['standard', 'smooth'].includes(p.fn)) throw new Error(`profile ${p.name}: bad function`);
    if (p.type === 'fixed') {
      if (!(p.duty >= 0 && p.duty <= 100)) throw new Error(`${p.name}: duty must be 0-100`);
    } else if (p.type === 'graph') {
      if (typeof p.source !== 'string' || (ctx.sources && !ctx.sources.includes(p.source))) throw new Error(`${p.name}: unknown temp source ${p.source}`);
      if (!Array.isArray(p.points) || p.points.length < 2 || p.points.length > 12) throw new Error(`${p.name}: needs 2-12 points`);
      for (const [t, d] of p.points) if (!(t >= 0 && t <= 120 && d >= 0 && d <= 100)) throw new Error(`${p.name}: points must be 0-120 °C, 0-100 %`);
      p.points.sort((a: Point, b: Point) => a[0] - b[0]);
    } else if (p.type === 'mix') {
      if (!['max', 'avg'].includes(p.mix)) throw new Error(`${p.name}: mix must be max or avg`);
      if (!Array.isArray(p.members) || !p.members.length) throw new Error(`${p.name}: pick at least one profile to mix`);
      for (const m of p.members) {
        if (!c.profiles[m] || c.profiles[m].type === 'mix') throw new Error(`${p.name}: can only mix existing fixed/graph profiles`);
      }
    } else throw new Error(`profile ${id}: unknown type ${p.type}`);
  }
  for (const [fan, pid] of Object.entries<any>(c.assign)) {
    if (!isHeader(fan)) throw new Error(`${fan}: not a fan header on this PC`);
    if (pid === null) continue;
    if (c.allow[fan] !== true) throw new Error(`${fan}: turn on "Allow control" first`);
    if (pid !== 'manual' && !(String(pid) in c.profiles)) throw new Error(`${fan}: profile ${pid} doesn't exist`);
  }
  return c as FanConfig;
}

export function interp(points: Point[], t: number): number {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t0, p0] = points[i - 1], [t1, p1] = points[i];
    if (t <= t1) return p0 + ((p1 - p0) * (t - t0)) / (t1 - t0);
  }
  return points.at(-1)![1];
}

// Target % of a profile for the current temps. null = a sensor couldn't be read (caller goes to 100 %).
export function profileDuty(config: FanConfig, id: string, temps: Record<string, number | null>): number | null {
  const p = config.profiles[id];
  if (!p) return null;
  if (p.type === 'fixed') return p.duty;
  if (p.type === 'graph') {
    const t = temps[p.source];
    return typeof t === 'number' && t > 0 ? interp(p.points, t) : null;
  }
  const vals = p.members.map((m) => profileDuty(config, m, temps));
  if (vals.some((v) => v === null)) return null;
  const nums = vals as number[];
  return p.mix === 'max' ? Math.max(...nums) : nums.reduce((a, b) => a + b, 0) / nums.length;
}

// Lowest % a fan may run at: pump -> pump floor; calibrated -> just above where it stops and at least where it
// starts again (so it never stalls); else the hard floor.
export function floorOf(opts: FanOpts | undefined, cal: Calibration | undefined, limits: Limits): number {
  if (opts?.pump) return limits.pumpFloor;
  return cal ? Math.min(60, Math.max(10, cal.startPct, cal.stopPct + 5)) : limits.hardFloor;
}

// Profile/manual % -> % written to the fan (floor, optional mapping onto the spinning range).
export function toFanPct(d: number, opts: FanOpts | undefined, cal: Calibration | undefined, limits: Limits): number {
  const floor = floorOf(opts, cal, limits);
  const out = opts?.scale && cal ? floor + (d * (100 - floor)) / 100 : d;
  return Math.max(floor, Math.min(100, out));
}

// One smoothing step. smooth: up fast, down slowly (no fan pumping). standard: follow the target directly.
export function smoothStep(current: number | undefined, target: number, fn: Fn): number {
  const cur = current ?? target;
  if (fn !== 'smooth') return target;
  return cur + (target - cur) * (target > cur ? 0.5 : 0.1);
}

