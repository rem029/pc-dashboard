// Fans module: own fan control (CoolerControl-style profiles), fail-safe, calibration, control test.
//   engine.ts          pure logic (profiles, validation, floors)       headers-linux.ts  find + read/write headers
//   failsafe.ts        save/restore the BIOS mode                      store.ts          files + migration
//   calibration.ts     calibration + control test jobs
// Safety rules (same on every PC):
//   - A header is read-only until "Test control" passed and the user turned on "Allow control".
//   - A header with no profile is not managed: we leave it alone (BIOS keeps control).
//   - A sensor that can't be read -> 100 %. CPU or GPU junction at/over the panic temp -> 100 %.
//   - Never below the fan's floor (hard floor until calibrated, pump floor for pumps).
import { platform } from 'node:os';
import { logger } from '../../../../shared/log.ts';
import type { Sample } from '../../../../shared/protocol.ts';
import type { Section, Values } from '../../../../shared/settings.ts';
import { defaults } from '../../../../shared/settings.ts';
import type { AgentModule } from '../types.ts';
import { reader } from '../sensors/index.ts';
import type { FansState, FanState, FanHeaderState } from '../../../../shared/commands.ts';
import { validateConfig, profileDuty, floorOf, toFanPct, smoothStep, type FanConfig, type Limits } from './engine.ts';
import { HEADERS, header, readPwm, readRpm, writePwm, writable, accessCommand, gpuFanReason, READ_ONLY } from './headers-linux.ts';
import { takeOver, giveBack, giveBackAll } from './failsafe.ts';
import { loadConfig, saveConfig, loadCalibration, saveCalibration, loadTests, saveTests, migrate } from './store.ts';
import { calibrate, controlTest, type Job } from './calibration.ts';

const log = logger('fans');

const SETTINGS: Section = {
  id: 'fans', title: 'Fans', help: 'Safety limits for fans this app controls.',
  fields: [
    { key: 'panicCpu', label: 'All fans 100% at CPU', type: 'int', min: 60, max: 105, unit: '°C', default: 90 },
    { key: 'panicGpu', label: 'All fans 100% at GPU hotspot', type: 'int', min: 60, max: 115, unit: '°C', default: 100 },
    { key: 'hardFloor', label: 'Lowest speed (not calibrated)', help: 'Calibrated fans use their own measured lowest speed.', type: 'int', min: 0, max: 60, unit: '%', default: 20 },
    { key: 'pumpFloor', label: 'Lowest speed for pumps', type: 'int', min: 30, max: 100, unit: '%', default: 50 },
  ],
};
let settings: Values = defaults(SETTINGS);
const limits = (): Limits => ({ hardFloor: settings.hardFloor as number, pumpFloor: settings.pumpFloor as number });

// ---------- temperature sources a graph profile can follow ----------
function sources(): Record<string, string> {
  const nvme = Object.entries(reader.sensorLabels().nvme).map(([id, label]) => [id, `Drive: ${label}`]);
  return { cpu: 'CPU package', gpuJunction: 'GPU hotspot (junction)', gpuEdge: 'GPU edge', ...Object.fromEntries(nvme) };
}
function temps(s: Sample | null): Record<string, number | null> {
  return { cpu: s?.cpu.temp ?? null, gpuJunction: s?.gpu?.junction ?? null, gpuEdge: s?.gpu?.edge ?? null, ...(s?.nvme ?? {}) };
}

// ---------- state ----------
const supported = platform() === 'linux';
if (supported) migrate();
let calibration = loadCalibration();
let tests = loadTests();
const ctx = (strictSources: boolean) => ({ headers: HEADERS.map((h) => h.id), sources: strictSources ? Object.keys(sources()) : null, tests });
let config: FanConfig = supported ? loadConfig(ctx(false)) : validateConfig({ profiles: {}, assign: {} }, ctx(false));
const duty: Record<string, number> = {}; // fan -> duty % we last wrote
let lastSample: Sample | null = null;
let job: Job | null = null;
let jobError: { fan: string; message: string } | null = null;

const allowed = (fan: string) => config.allow[fan] === true && !!tests[fan]?.ok;

function available() {
  if (!supported) return { ok: false, reason: `not built for ${platform()} yet (Windows comes in phase 8)` };
  if (!HEADERS.length) return { ok: false, reason: 'no fan headers with speed control found (no hwmon chip with pwm + fan input)' };
  return { ok: true };
}

// ---------- the 1 s loop ----------
function tick(s: Sample) {
  lastSample = s;
  const cpu = s.cpu.temp ?? 0, gpu = s.gpu?.junction ?? 0;
  const panic = cpu >= (settings.panicCpu as number) || gpu >= (settings.panicGpu as number);
  if (panic && job && !job.abort) job.abort = `too hot (CPU ${cpu} °C, GPU ${gpu} °C)`;
  const t = temps(s);
  for (const [fan, pid] of Object.entries(config.assign)) {
    if (!pid || job?.fan === fan) continue; // a job drives its fan itself
    const h = header(fan);
    try {
      if (!h || !allowed(fan)) throw new Error('not allowed or header gone');
      const start = takeOver(fan);
      if (start !== null) duty[fan] = start; // smooth from the speed it had
      const opts = config.fans[fan];
      const d = pid === 'manual' ? (opts?.manual ?? 100) : profileDuty(config, pid, t);
      const target = panic || d === null ? 100 : toFanPct(d, opts, calibration[fan], limits());
      duty[fan] = smoothStep(duty[fan], target, pid === 'manual' ? 'standard' : config.profiles[pid].fn);
      writePwm(h, (duty[fan] / 100) * 255);
    } catch (e) {
      log.error(`${fan} failed, giving control back and unassigning it`, e);
      giveBack(fan, 'error');
      delete duty[fan];
      config.assign[fan] = null;
    }
  }
}

// ---------- state for the UI ----------
function state(): FansState {
  const t = temps(lastSample);
  const fans = HEADERS.map((h): FanHeaderState => {
    const opts = config.fans[h.id];
    const canWrite = writable(h);
    let rpm: number | null = null, pwm: number | null = null;
    try { rpm = readRpm(h); pwm = Math.round(readPwm(h) / 2.55); } catch {}
    return {
      id: h.id, label: h.label, header: `${h.chip} header ${h.n}`,
      controllable: allowed(h.id), profile: config.assign[h.id] ?? null, rpm, duty: pwm,
      floor: floorOf(opts, calibration[h.id], limits()), pump: !!opts?.pump, calibration: calibration[h.id] ?? null,
      allowSwitch: true, writable: canWrite, test: tests[h.id] ?? null, canCalibrate: !opts?.pump,
      fix: canWrite ? null : accessCommand(h),
    };
  });
  const gpuReason = gpuFanReason();
  const all: FanState[] = gpuReason
    ? [...fans, { id: 'gpu', label: 'GPU fan', header: 'graphics card', controllable: false, profile: null, rpm: lastSample?.fans.gpu ?? null, duty: null, reason: gpuReason }]
    : fans;
  const outputs = Object.fromEntries(Object.keys(config.profiles).map((id) => [id, profileDuty(config, id, t)]));
  const calibrating = job && { fan: job.fan, kind: job.kind, step: job.step, pct: job.pct, rpm: job.rpm };
  return {
    available: available(), readOnly: READ_ONLY, fans: all, config, temps: t, outputs, sources: sources(),
    hardFloor: settings.hardFloor as number, pumpFloor: settings.pumpFloor as number, calibrating, calError: jobError,
  };
}

function setConfig(next: unknown) {
  const c = validateConfig(next, ctx(true));
  for (const [fan, pid] of Object.entries(c.assign)) {
    const h = header(fan)!;
    if (pid && !writable(h)) throw new Error(`${fan}: no write access yet (run the sudo command shown on the fan)`);
  }
  config = c;
  saveConfig(config);
  for (const [fan, pid] of Object.entries(config.assign)) {
    if (!pid && job?.fan !== fan) { giveBack(fan, 'unassigned'); delete duty[fan]; }
  }
  log.info('config saved', config.assign);
  return state();
}

// ---------- jobs ----------
function runJob(fan: string, kind: Job['kind'], work: (j: Job) => Promise<void>) {
  if (job) throw new Error(`busy with ${job.kind} of ${job.fan}`);
  const h = header(fan);
  if (!h) throw new Error(`${fan}: not a fan header`);
  if (!writable(h)) throw new Error(`${fan}: no write access yet (udev rule)`);
  takeOver(fan); // saves the original state first, so Ctrl+C / crash restores it
  const j: Job = { fan, kind, step: 'Starting', pct: 100, rpm: null, abort: null };
  job = j;
  jobError = null;
  log.info(`${kind} of ${fan} started`);
  work(j)
    .catch((e) => { jobError = { fan, message: e.message }; log.warn(`${kind} of ${fan} stopped`, e); })
    .finally(() => {
      duty[fan] = j.pct; // the normal loop continues from where the job left the fan
      job = null;
      if (!config.assign[fan]) { giveBack(fan, `${kind} finished`); delete duty[fan]; } // was not managed -> BIOS
    });
  return state();
}

function startCalibration(fan: string) {
  if (!allowed(fan)) throw new Error(`${fan}: turn on "Allow control" first`);
  if (config.fans[fan]?.pump) throw new Error(`${fan} is marked as a pump, pumps are not calibrated`);
  return runJob(fan, 'calibration', async (j) => {
    const c = await calibrate(j);
    calibration = { ...calibration, [fan]: c };
    saveCalibration(calibration);
    log.info(`calibrated ${fan}`, { maxRpm: c.maxRpm, stopPct: c.stopPct, startPct: c.startPct });
  });
}

function startTest(fan: string) {
  return runJob(fan, 'test', async (j) => {
    const t = await controlTest(j);
    tests = { ...tests, [fan]: t };
    saveTests(tests);
    log.info(`control test ${fan}`, t);
    if (!t.ok) throw new Error(`RPM didn't follow (${t.rpmFull} rpm at 100%, ${t.rpmHalf} rpm at 50%)`);
  });
}

export function fanJobRunning(): boolean {
  return job !== null;
}

export function fanSummary(): Record<string, number> {
  return Object.fromEntries(Object.entries(duty).map(([f, d]) => [f, Math.round(d)]));
}

// Fail-safe wiring. Called once at agent start.
export function initFans() {
  if (!supported) return;
  giveBackAll('stale state file from a previous run'); // no-op if there is none
  process.on('exit', () => giveBackAll('exit'));
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { giveBackAll(sig); process.exit(0); });
  process.on('uncaughtException', (e) => { log.error('crash', e); console.error(e); giveBackAll('crash'); process.exit(1); });
  if (READ_ONLY) log.warn('AGENT_FANS_READONLY is set: no pwm file will be written');
}

export const fans: AgentModule = {
  id: 'fans',
  title: 'Fans',
  available,
  settings: SETTINGS,
  applySettings: (v) => { settings = v; },
  tick,
  commands: {
    'fans.state': () => state(),
    'fans.setConfig': (p) => setConfig(p.config),
    'fans.calibrate': (p) => startCalibration(String(p.fan)),
    'fans.calibrateStop': () => { if (job) job.abort = 'stopped by you'; return state(); },
    'fans.test': (p) => startTest(String(p.fan)),
  },
};
