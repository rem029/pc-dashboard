// Fan headers on Linux: found automatically on every hwmon chip that has pwmN + fanN_input (motherboard
// Super I/O chips like nct6798, it87, ...). GPU drivers are left out: their fan is shown read-only.
// Writing needs a udev rule (packaging/linux/install-fan-access.sh); the UI shows the exact sudo command.
import { readFileSync, writeFileSync, accessSync, constants } from 'node:fs';
import { userInfo } from 'node:os';
import { hwmonChips, hwmonByName, list, read } from '../../hwmon.ts';

export type Header = { id: string; chip: string; dir: string; n: string; label: string };

const GPU_DRIVERS = ['amdgpu', 'nouveau', 'nvidia', 'i915', 'xe'];
const ACCESS_SCRIPT = new URL('../../../../../packaging/linux/install-fan-access.sh', import.meta.url).pathname;
// Set AGENT_FANS_READONLY=1 to never write a pwm file (testing on a PC whose fans must not change).
export const READ_ONLY = !!process.env.AGENT_FANS_READONLY;

function findHeaders(): Header[] {
  const out: Header[] = [];
  const seen = new Map<string, number>();
  for (const c of hwmonChips()) {
    if (GPU_DRIVERS.includes(c.name)) continue;
    const pwms = list(c.dir).filter((f) => /^pwm\d+$/.test(f)).map((f) => f.slice(3));
    const withTach = pwms.filter((n) => list(c.dir).includes(`fan${n}_input`) && list(c.dir).includes(`pwm${n}_enable`));
    if (!withTach.length) continue;
    const count = (seen.get(c.name) ?? 0) + 1; // same id scheme as sensors/linux.ts
    seen.set(c.name, count);
    const chipId = count === 1 ? c.name : `${c.name}.${count}`;
    for (const n of withTach.sort((a, b) => Number(a) - Number(b))) {
      out.push({ id: `${chipId}-fan${n}`, chip: c.name, dir: c.dir, n, label: read(`${c.dir}/fan${n}_label`) ?? `fan${n} (${c.name})` });
    }
  }
  return out;
}
export const HEADERS: Header[] = findHeaders();
export const header = (id: string) => HEADERS.find((h) => h.id === id);

const file = (h: Header, kind: 'pwm' | 'enable' | 'rpm') =>
  `${h.dir}/${kind === 'pwm' ? `pwm${h.n}` : kind === 'enable' ? `pwm${h.n}_enable` : `fan${h.n}_input`}`;

export const readPwm = (h: Header) => Number(readFileSync(file(h, 'pwm'), 'utf8').trim());          // 0-255
export const readEnable = (h: Header) => readFileSync(file(h, 'enable'), 'utf8').trim();            // "1" manual, "5" smart fan, ...
export const readRpm = (h: Header) => Number(readFileSync(file(h, 'rpm'), 'utf8').trim());
export function writePwm(h: Header, v: number) {
  if (!READ_ONLY) writeFileSync(file(h, 'pwm'), String(Math.max(0, Math.min(255, Math.round(v)))));
}
export function writeEnable(h: Header, v: number | string) {
  if (!READ_ONLY) writeFileSync(file(h, 'enable'), String(v));
}

// Can this user write the header's pwm files?
export function writable(h: Header): boolean {
  try { accessSync(file(h, 'pwm'), constants.W_OK); accessSync(file(h, 'enable'), constants.W_OK); return true; }
  catch { return false; }
}

// The sudo command that gives this user write access to `want` (+ the headers on that chip that already have it,
// because the script rewrites the chip's rule).
export function accessCommand(want: Header): string {
  const nums = HEADERS.filter((h) => h.dir === want.dir && (h === want || writable(h))).map((h) => h.n);
  return `sudo ${ACCESS_SCRIPT} ${userInfo().username} ${want.chip} ${nums.join(' ')}`;
}

// Why the GPU fan is read-only (null = no GPU fan found).
export function gpuFanReason(): string | null {
  const gpu = hwmonByName('amdgpu');
  if (!gpu) return null;
  if (!list(gpu).includes('pwm1_enable')) {
    return 'The amdgpu driver has no manual fan control on this card (pwm1 is read-only). Only the overdrive fan curve (kernel option amdgpu.ppfeaturemask + reboot) could do it; not built.';
  }
  return 'GPU fan control is not built yet; the card runs its own curve.';
}
