// Agent: own fan control, CoolerControl-style: profiles (fixed / graph / mix) assigned per fan.
// Controllable: nct6798 fan2 (chassis) + fan4 (top). fan6 (AIO pump/rad) and the GPU fan are read only.
// A fan with no profile is "not managed": we leave it alone (BIOS / CoolerControl keep control).
//
// Config (profiles + assignments) is saved locally in CONFIG_FILE, so fans keep their curve when core is down.
// Fail-safe: before we first drive a fan, its original pwm*_enable/pwm is saved to STATE_FILE and restored
// when the fan is unassigned, on exit/crash, on a write error, and at the next start if a stale file is left.
// Safety: a sensor that can't be read -> 100%; CPU >= 90 °C or GPU junction >= 100 °C -> 100%;
// never below the fan's floor (20% until calibrated, then from its measured start/stop points).
//
// Calibration (FanControl-style, only when the user presses Calibrate): 100% -> down in 5% steps until the fan
// stops (= stop %), then up in 5% steps until it spins again (= start %). Result in CAL_FILE.
// A fan can also be set to "manual" (assign = 'manual', duty in config.fans[fan].manual).
import { readFileSync, writeFileSync, existsSync, unlinkSync, accessSync, mkdirSync, constants } from 'node:fs';
import { hwmonByName } from './sensors.ts';

export type Point = [number, number]; // [°C, %]
export type Profile =
  | { name: string; type: 'fixed'; duty: number; fn: Fn }
  | { name: string; type: 'graph'; source: Source; points: Point[]; fn: Fn }
  | { name: string; type: 'mix'; members: string[]; mix: 'max' | 'avg'; fn: Fn };
type Fn = 'standard' | 'smooth';
type Source = keyof typeof SOURCES;
type FanOpts = { manual?: number; scale?: boolean }; // scale = map 0-100% onto floor-100% (the range the fan spins in)
type FanConfig = { profiles: Record<string, Profile>; assign: Record<string, string | null>; fans: Record<string, FanOpts> };
type Calibration = { at: string; maxRpm: number; stopPct: number; startPct: number; points: [number, number][] }; // points: [%, rpm]

// Temperature sources a graph profile can follow (read from the agent's 1 s sample).
export const SOURCES = {
  cpu: { label: 'CPU package', get: (s: any) => s.cpu?.temp },
  gpuJunction: { label: 'GPU junction', get: (s: any) => s.gpu?.junction },
  gpuEdge: { label: 'GPU edge', get: (s: any) => s.gpu?.edge },
  nvmeBazzite: { label: 'NVMe Bazzite (XPG)', get: (s: any) => s.nvme?.bazzite },
  nvmeGames: { label: 'NVMe Games (Samsung)', get: (s: any) => s.nvme?.games },
} as const;

const SIO = hwmonByName('nct6798');
const CONTROLLABLE = { fan2: 'Chassis (fan2)', fan4: 'Top (fan4)' } as Record<string, string>;
const CONFIG_DIR = `${process.env.HOME}/.config/pc-dashboard`;
const CONFIG_FILE = `${CONFIG_DIR}/agent-fans.json`;
const CAL_FILE = `${CONFIG_DIR}/agent-fans-cal.json`;
const STATE_FILE = `${process.env.XDG_RUNTIME_DIR ?? '/tmp'}/pc-dashboard-fans.json`;
const HARD_FLOOR = 20, CPU_PANIC = 90, GPU_PANIC = 100;
const CAL_STEP_MS = 4000; // how long each calibration step is held before reading the RPM

// Defaults = the setup that was in CoolerControl (2026-12-05). Nothing is assigned until the user picks it.
const DEFAULT_CONFIG: FanConfig = {
  profiles: {
    cpuCurve: { name: 'CPU curve', type: 'graph', source: 'cpu', points: [[40, 30], [60, 40], [75, 65], [85, 100]], fn: 'standard' },
    gpuCurve: { name: 'GPU curve', type: 'graph', source: 'gpuJunction', points: [[45, 30], [65, 45], [80, 75], [90, 100]], fn: 'standard' },
    caseFans: { name: 'Case fans (max CPU/GPU)', type: 'mix', members: ['cpuCurve', 'gpuCurve'], mix: 'max', fn: 'smooth' },
    full: { name: 'Full speed', type: 'fixed', duty: 100, fn: 'standard' },
  },
  assign: { fan2: null, fan4: null },
  fans: {},
};

let config: FanConfig = loadConfig();
const smoothed: Record<string, number> = {}; // fan -> current duty %
let lastSample: any = null;
let calibration: Record<string, Calibration> = loadCalibration();
// The calibration that is running now (one fan at a time). abort is set by Stop or by the panic check.
let calRun: { fan: string; step: string; pct: number; rpm: number | null; abort: string | null } | null = null;
let calError: { fan: string; message: string } | null = null;

const rd = (f: string) => readFileSync(`${SIO}/${f}`, 'utf8').trim();
const wr = (f: string, v: number) => writeFileSync(`${SIO}/${f}`, String(v));
const n = (fan: string) => fan.replace('fan', ''); // "fan2" -> "2"

function loadConfig(): FanConfig {
  try { return validate(JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))); }
  catch (e: any) {
    if (existsSync(CONFIG_FILE)) console.error(`[fans] bad ${CONFIG_FILE}, using defaults: ${e.message}`);
    return structuredClone(DEFAULT_CONFIG);
  }
}

function loadCalibration(): Record<string, Calibration> {
  try { return existsSync(CAL_FILE) ? JSON.parse(readFileSync(CAL_FILE, 'utf8')) : {}; }
  catch (e: any) { console.error(`[fans] bad ${CAL_FILE}, ignoring calibration: ${e.message}`); return {}; }
}

// Throws with a readable message if the config from the UI is wrong.
function validate(c: any): FanConfig {
  if (!c || typeof c.profiles !== 'object' || typeof c.assign !== 'object') throw new Error('config needs profiles + assign');
  c.fans ??= {}; // older config files have no per-fan options
  for (const [fan, o] of Object.entries<any>(c.fans)) {
    if (!(fan in CONTROLLABLE)) throw new Error(`${fan} can't be controlled`);
    if (o.manual !== undefined && !(o.manual >= 0 && o.manual <= 100)) throw new Error(`${fan}: manual speed must be 0-100 %`);
    if (o.scale !== undefined && typeof o.scale !== 'boolean') throw new Error(`${fan}: scale must be true/false`);
  }
  for (const [id, p] of Object.entries<any>(c.profiles)) {
    if (!/^[\w-]{1,40}$/.test(id) || id === 'manual') throw new Error(`bad profile id ${id}`);
    if (typeof p.name !== 'string' || !p.name.trim()) throw new Error(`profile ${id}: name missing`);
    if (!['standard', 'smooth'].includes(p.fn)) throw new Error(`profile ${p.name}: bad function`);
    if (p.type === 'fixed') {
      if (!(p.duty >= 0 && p.duty <= 100)) throw new Error(`${p.name}: duty must be 0-100`);
    } else if (p.type === 'graph') {
      if (!(p.source in SOURCES)) throw new Error(`${p.name}: unknown temp source ${p.source}`);
      if (!Array.isArray(p.points) || p.points.length < 2 || p.points.length > 12) throw new Error(`${p.name}: needs 2-12 points`);
      for (const [t, d] of p.points) if (!(t >= 0 && t <= 120 && d >= 0 && d <= 100)) throw new Error(`${p.name}: points must be 0-120 °C, 0-100 %`);
      p.points.sort((a: Point, b: Point) => a[0] - b[0]);
    } else if (p.type === 'mix') {
      if (!['max', 'avg'].includes(p.mix)) throw new Error(`${p.name}: mix must be max or avg`);
      if (!Array.isArray(p.members) || !p.members.length) throw new Error(`${p.name}: pick at least one profile to mix`);
      for (const m of p.members) {
        if (c.profiles[m]?.type === 'mix' || !c.profiles[m]) throw new Error(`${p.name}: can only mix existing fixed/graph profiles`);
      }
    } else throw new Error(`profile ${id}: unknown type ${p.type}`);
  }
  for (const [fan, pid] of Object.entries(c.assign)) {
    if (!(fan in CONTROLLABLE)) throw new Error(`${fan} can't be controlled`);
    if (pid !== null && pid !== 'manual' && !(String(pid) in c.profiles)) throw new Error(`${fan}: profile ${pid} doesn't exist`);
  }
  return c as FanConfig;
}

function interp(points: Point[], t: number): number {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t0, p0] = points[i - 1], [t1, p1] = points[i];
    if (t <= t1) return p0 + ((p1 - p0) * (t - t0)) / (t1 - t0);
  }
  return points.at(-1)![1];
}

// Target duty of a profile for a sample. null = a sensor couldn't be read.
function profileDuty(id: string, s: any): number | null {
  const p = config.profiles[id];
  if (!p) return null;
  if (p.type === 'fixed') return p.duty;
  if (p.type === 'graph') {
    const t = SOURCES[p.source].get(s);
    return t ? interp(p.points, t) : null;
  }
  const vals = p.members.map((m) => profileDuty(m, s));
  if (vals.some((v) => v === null)) return null;
  return p.mix === 'max' ? Math.max(...(vals as number[])) : (vals as number[]).reduce((a, b) => a + b, 0) / vals.length;
}

// Lowest % a fan may run at: just above where it stops and at least where it starts again,
// so it never stalls. Not calibrated -> HARD_FLOOR.
function floorOf(fan: string): number {
  const c = calibration[fan];
  return c ? Math.min(60, Math.max(10, c.startPct, c.stopPct + 5)) : HARD_FLOOR;
}

// Profile/manual % -> % written to the fan (floor, optional mapping onto the spinning range).
function toFanPct(fan: string, d: number): number {
  const floor = floorOf(fan);
  const out = config.fans[fan]?.scale && calibration[fan] ? floor + (d * (100 - floor)) / 100 : d;
  return Math.max(floor, Math.min(100, out));
}

// ---------- fail-safe state ----------
type Saved = Record<string, { enable: string; pwm: string }>;
const readSaved = (): Saved => (existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {});
function writeSaved(s: Saved) {
  if (Object.keys(s).length) writeFileSync(STATE_FILE, JSON.stringify(s));
  else if (existsSync(STATE_FILE)) unlinkSync(STATE_FILE);
}

function takeOver(fan: string) {
  const saved = readSaved();
  if (saved[fan]) return;
  accessSync(`${SIO}/pwm${n(fan)}`, constants.W_OK);
  accessSync(`${SIO}/pwm${n(fan)}_enable`, constants.W_OK);
  saved[fan] = { enable: rd(`pwm${n(fan)}_enable`), pwm: rd(`pwm${n(fan)}`) };
  writeSaved(saved); // saved BEFORE the first write
  wr(`pwm${n(fan)}_enable`, 1); // 1 = manual
  smoothed[fan] = Number(saved[fan].pwm) / 2.55; // start from the current speed
  console.log(`[fans] took over ${fan}`, saved[fan]);
}

function giveBack(fan: string, why: string) {
  const saved = readSaved();
  const s = saved[fan];
  if (!s) return;
  try {
    wr(`pwm${n(fan)}_enable`, Number(s.enable));
    if (s.enable === '1') wr(`pwm${n(fan)}`, Number(s.pwm));
  } catch (e: any) {
    console.error(`[fans] restore ${fan} failed: ${e.message}`);
  }
  delete saved[fan];
  delete smoothed[fan];
  writeSaved(saved);
  console.log(`[fans] gave back ${fan} (${why})`, s);
}
const giveBackAll = (why: string) => { for (const fan of Object.keys(readSaved())) giveBack(fan, why); };

// ---------- public ----------
export function fansAvailable(): { ok: boolean; reason?: string } {
  if (!SIO) return { ok: false, reason: 'nct6798 hwmon not found' };
  try {
    for (const fan of Object.keys(CONTROLLABLE)) {
      accessSync(`${SIO}/pwm${n(fan)}`, constants.W_OK);
      accessSync(`${SIO}/pwm${n(fan)}_enable`, constants.W_OK);
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'no write access to pwm2/pwm4 (udev rule 91-pc-dashboard-pwm.rules missing)' };
  }
}

export function setFanConfig(next: any) {
  const c = validate(structuredClone(next));
  if (Object.values(c.assign).some(Boolean)) {
    const a = fansAvailable();
    if (!a.ok) throw new Error(a.reason);
  }
  config = c;
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  for (const [fan, pid] of Object.entries(config.assign)) if (!pid && calRun?.fan !== fan) giveBack(fan, 'unassigned');
  console.log('[fans] config saved', config.assign);
  return fanState();
}

// Called once per second by the agent with the latest sample.
export function fanTick(s: any) {
  lastSample = s;
  const cpu = s.cpu?.temp, gpu = s.gpu?.junction;
  const panic = (cpu ?? 0) >= CPU_PANIC || (gpu ?? 0) >= GPU_PANIC;
  if (panic && calRun && !calRun.abort) calRun.abort = `too hot (CPU ${cpu} °C, GPU ${gpu} °C)`;
  for (const [fan, pid] of Object.entries(config.assign)) {
    if (!pid || calRun?.fan === fan) continue; // a calibrating fan is driven by calibrate()
    try {
      takeOver(fan);
      const d = pid === 'manual' ? (config.fans[fan]?.manual ?? 100) : profileDuty(pid, s);
      const target = panic || d === null ? 100 : toFanPct(fan, d);
      const cur = smoothed[fan] ?? target;
      // smooth: up fast, down slowly (no fan pumping). standard: follow the curve directly.
      smoothed[fan] = pid !== 'manual' && config.profiles[pid].fn === 'smooth' ? cur + (target - cur) * (target > cur ? 0.5 : 0.1) : target;
      wr(`pwm${n(fan)}`, Math.round((smoothed[fan] / 100) * 255));
    } catch (e: any) {
      console.error(`[fans] ${fan} failed, giving control back and unassigning: ${e.message}`);
      giveBack(fan, 'error');
      config.assign[fan] = null;
    }
  }
}

export function fanState() {
  const s = lastSample ?? {};
  const pwmPct = (k: string) => { try { return Math.round(Number(rd(`pwm${k}`)) / 2.55); } catch { return null; } };
  const rpm = (k: string) => { try { return Number(rd(`fan${k}_input`)); } catch { return null; } };
  const fans = [
    ...Object.entries(CONTROLLABLE).map(([id, label]) => ({
      id, label, controllable: true, profile: config.assign[id] ?? null, rpm: SIO ? rpm(n(id)) : null, duty: SIO ? pwmPct(n(id)) : null,
      floor: floorOf(id), calibration: calibration[id] ?? null,
    })),
    { id: 'fan6', label: 'AIO (fan6)', controllable: false, profile: null, rpm: SIO ? rpm('6') : null, duty: SIO ? pwmPct('6') : null },
    { id: 'gpu', label: 'GPU (card)', controllable: false, profile: null, rpm: s.fans?.gpu ?? null, duty: null },
  ];
  const temps = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.get(s) ?? null]));
  const outputs = Object.fromEntries(Object.keys(config.profiles).map((id) => [id, profileDuty(id, s)]));
  const sources = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.label]));
  const calibrating = calRun && { fan: calRun.fan, step: calRun.step, pct: calRun.pct, rpm: calRun.rpm };
  return { available: fansAvailable(), fans, config, temps, outputs, sources, hardFloor: HARD_FLOOR, calibrating, calError };
}

// ---------- calibration ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Starts in the background; the UI follows it through fanState().calibrating.
export function startCalibration(fan: string) {
  if (!(fan in CONTROLLABLE)) throw new Error(`${fan} can't be calibrated`);
  if (calRun) throw new Error(`already calibrating ${calRun.fan}`);
  const a = fansAvailable();
  if (!a.ok) throw new Error(a.reason);
  takeOver(fan); // saves the original state first, so Ctrl+C / crash restores it
  calRun = { fan, step: 'Starting', pct: 100, rpm: null, abort: null };
  calError = null;
  console.log(`[fans] calibrating ${fan}`);
  calibrate(fan)
    .then((c) => {
      calibration[fan] = c;
      mkdirSync(CONFIG_DIR, { recursive: true });
      writeFileSync(CAL_FILE, JSON.stringify(calibration, null, 2));
      console.log(`[fans] calibrated ${fan}`, { maxRpm: c.maxRpm, stopPct: c.stopPct, startPct: c.startPct });
    })
    .catch((e) => { calError = { fan, message: e.message }; console.error(`[fans] calibration of ${fan} stopped: ${e.message}`); })
    .finally(() => {
      smoothed[fan] = calRun?.pct ?? 100; // the normal loop continues from where calibration left the fan
      calRun = null;
      if (!config.assign[fan]) giveBack(fan, 'calibration finished'); // was not managed -> back to BIOS
    });
  return fanState();
}

export function stopCalibration() {
  if (calRun) calRun.abort = 'stopped by you';
  return fanState();
}

async function calibrate(fan: string): Promise<Calibration> {
  // Set a %, wait, read the RPM. Checks for Stop / too hot before and after the wait.
  const hold = async (step: string, pct: number, ms = CAL_STEP_MS) => {
    if (calRun!.abort) throw new Error(calRun!.abort);
    Object.assign(calRun!, { step, pct });
    wr(`pwm${n(fan)}`, Math.round(pct * 2.55));
    await sleep(ms);
    if (calRun!.abort) throw new Error(calRun!.abort);
    calRun!.rpm = Number(rd(`fan${n(fan)}_input`));
    return calRun!.rpm;
  };
  const points: [number, number][] = [];
  const maxRpm = await hold('Full speed', 100, 6000);
  if (!maxRpm) throw new Error('no RPM reading at 100% - is a fan connected to this header?');
  points.push([100, maxRpm]);

  let stopPct = 0, stopped = false; // stopPct = lowest % that still spins
  for (let p = 95; p >= 0; p -= 5) {
    const r = await hold(`Going down: ${p}%`, p);
    points.push([p, r]);
    if (r === 0) { stopped = true; break; }
    stopPct = p;
  }

  let startPct = 0; // lowest % that starts a stopped fan
  if (stopped) {
    await hold('Letting it stop fully', 0);
    for (let p = 5; p <= 100; p += 5) {
      if ((await hold(`Going up: ${p}%`, p)) > 0) { startPct = p; break; }
    }
  }
  points.sort((a, b) => a[0] - b[0]);
  return { at: new Date().toISOString(), maxRpm, stopPct, startPct, points };
}

// Small summary sent with every sample (for the Stats tile): managed fan -> current duty %.
export function fanSummary(): Record<string, number> {
  return Object.fromEntries(Object.entries(smoothed).map(([f, d]) => [f, Math.round(d)]));
}

// Fail-safe wiring. Call once at agent start.
export function initFans() {
  giveBackAll('stale state file from a previous run'); // no-op if there is none
  process.on('exit', () => giveBackAll('exit'));
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { giveBackAll(sig); process.exit(0); });
  process.on('uncaughtException', (e) => { console.error(e); giveBackAll('crash'); process.exit(1); });
}
