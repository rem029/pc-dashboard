// PoC 2: own fan control on nct6798 (fan2 = chassis, fan4 = top). fan6 (AIO) and GPU never touched.
// Curve = max(CPU curve on package temp, GPU curve on junction temp), smoothed, 30% floor.
//
//   node poc/fans.ts                 dry run: computes the curve, prints what it WOULD write
//   node poc/fans.ts --write [secs]  really drives pwm2/pwm4 for N seconds (default 60), then restores
//   node poc/fans.ts --restore       restore from the saved state file (after a crash / kill -9)
//
// --write needs: (1) udev rule for group write on pwm2*/pwm4* and (2) fan2/fan4 unmanaged in CoolerControl.
import { readFileSync, writeFileSync, existsSync, unlinkSync, accessSync, constants } from 'node:fs';
import { hwmonByName, readSample } from './sensors.ts';

const SIO = hwmonByName('nct6798');
if (!SIO) throw new Error('nct6798 hwmon not found');
const FANS = [2, 4];
const STATE_FILE = '/tmp/pc-dashboard-fans.json';
const FLOOR = 30, PANIC_TEMP = 90; // %, °C (CPU limit is 90 in BIOS)

const cpuCurve: [number, number][] = [[40, 30], [60, 40], [75, 65], [85, 100]];
const gpuCurve: [number, number][] = [[45, 30], [65, 45], [80, 75], [90, 100]];

function interp(curve: [number, number][], t: number): number {
  if (t <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [t0, p0] = curve[i - 1], [t1, p1] = curve[i];
    if (t <= t1) return p0 + ((p1 - p0) * (t - t0)) / (t1 - t0);
  }
  return curve.at(-1)![1];
}

const rd = (f: string) => readFileSync(`${SIO}/${f}`, 'utf8').trim();
const wr = (f: string, v: number) => writeFileSync(`${SIO}/${f}`, String(v));

function restore(state: Record<string, { enable: string; pwm: string }>) {
  for (const [n, s] of Object.entries(state)) {
    try { wr(`pwm${n}_enable`, Number(s.enable)); if (s.enable === '1') wr(`pwm${n}`, Number(s.pwm)); }
    catch (e: any) { console.error(`restore pwm${n} failed: ${e.message}`); }
  }
  if (existsSync(STATE_FILE)) unlinkSync(STATE_FILE);
  console.log('restored', state);
}

const args = process.argv.slice(2);
if (args[0] === '--restore') {
  if (!existsSync(STATE_FILE)) { console.log('no saved state, nothing to do'); process.exit(0); }
  restore(JSON.parse(readFileSync(STATE_FILE, 'utf8')));
  process.exit(0);
}

const write = args[0] === '--write';
const seconds = Number(args[1] ?? 60);
console.log('start:', FANS.map((n) => `pwm${n}=${rd(`pwm${n}`)} enable=${rd(`pwm${n}_enable`)} rpm=${rd(`fan${n}_input`)}`).join(' | '));

if (write) {
  for (const n of FANS) {
    try { accessSync(`${SIO}/pwm${n}`, constants.W_OK); accessSync(`${SIO}/pwm${n}_enable`, constants.W_OK); }
    catch { console.error(`no write access to pwm${n}: install the udev rule first`); process.exit(1); }
  }
  // Save originals to a file first, so --restore works even after kill -9.
  const state = Object.fromEntries(FANS.map((n) => [n, { enable: rd(`pwm${n}_enable`), pwm: rd(`pwm${n}`) }]));
  writeFileSync(STATE_FILE, JSON.stringify(state));
  let done = false;
  const finish = (why: string) => { if (done) return; done = true; console.log(`stopping (${why})`); restore(state); process.exit(0); };
  process.on('SIGINT', () => finish('SIGINT'));
  process.on('SIGTERM', () => finish('SIGTERM'));
  process.on('uncaughtException', (e) => { console.error(e); finish('crash'); });
  setTimeout(() => finish('time up'), seconds * 1000);
  for (const n of FANS) wr(`pwm${n}_enable`, 1); // 1 = manual
}

let smoothed = FLOOR;
readSample();
setInterval(() => {
  const s = readSample();
  const cpu = s.cpu.temp, gpu = s.gpu?.junction;
  let target: number;
  if (cpu == null || gpu == null || !cpu || !gpu) target = 100; // sensor read failed -> full speed
  else if (cpu >= PANIC_TEMP || gpu >= 100) target = 100;
  else target = Math.max(FLOOR, interp(cpuCurve, cpu), interp(gpuCurve, gpu));
  // Smooth: go up fast, come down slowly (no fan pumping).
  smoothed = target > smoothed ? smoothed + (target - smoothed) * 0.5 : smoothed + (target - smoothed) * 0.1;
  const pwm = Math.round((smoothed / 100) * 255);
  if (write) for (const n of FANS) wr(`pwm${n}`, pwm);
  const rpm = FANS.map((n) => `fan${n}=${rd(`fan${n}_input`)}rpm`).join(' ');
  console.log(`cpu ${cpu}°C gpu ${gpu}°C -> target ${target.toFixed(0)}% smoothed ${smoothed.toFixed(0)}% pwm ${pwm} ${write ? 'WRITTEN' : '(dry run)'} | ${rpm}`);
}, 1000);
