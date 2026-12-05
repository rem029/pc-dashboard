// PoC 1: read all PC stats from sysfs/proc in plain Node (Linux).
// Run: node poc/sensors.ts   (prints one sample per second, Ctrl+C to stop)
// Also imported by poc/agent.ts and poc/fans.ts.
import { readFileSync, readdirSync, existsSync } from 'node:fs';

function read(path: string): string | null {
  try { return readFileSync(path, 'utf8').trim(); } catch { return null; }
}
function num(path: string): number | null {
  const v = read(path);
  return v === null ? null : Number(v);
}

// Find hwmon dirs by name (index numbers change between boots).
export function hwmonByName(name: string): string | null {
  for (const d of readdirSync('/sys/class/hwmon')) {
    if (read(`/sys/class/hwmon/${d}/name`) === name) return `/sys/class/hwmon/${d}`;
  }
  return null;
}

const CPU = hwmonByName('coretemp');
const GPU = hwmonByName('amdgpu');
const SIO = hwmonByName('nct6798');
const RAPL = '/sys/class/powercap/intel-rapl:0/energy_uj';

// NVMe temps by model name.
function nvmeTemps(): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const n of readdirSync('/sys/class/nvme')) {
    const model = read(`/sys/class/nvme/${n}/model`) ?? n;
    const hw = readdirSync(`/sys/class/nvme/${n}`).find((f) => f.startsWith('hwmon'));
    const key = model.includes('XPG') ? 'bazzite' : model.includes('Samsung') ? 'games' : model.includes('addlink') ? 'windows' : n;
    out[key] = hw ? (num(`/sys/class/nvme/${n}/${hw}/temp1_input`) ?? 0) / 1000 : null;
  }
  return out;
}

// CPU % needs two /proc/stat readings; RAPL W needs two energy readings.
let lastCpu: { idle: number; total: number } | null = null;
let lastRapl: { uj: number; t: number } | null = null;

function cpuPercent(): number | null {
  const f = read('/proc/stat')?.split('\n')[0].split(/\s+/).slice(1).map(Number);
  if (!f) return null;
  const idle = f[3] + f[4];
  const total = f.reduce((a, b) => a + b, 0);
  const prev = lastCpu;
  lastCpu = { idle, total };
  if (!prev || total === prev.total) return null;
  return Math.round((1 - (idle - prev.idle) / (total - prev.total)) * 1000) / 10;
}

function cpuWatts(): number | null {
  const uj = num(RAPL);
  if (uj === null) return null; // needs the 90-rapl-read udev rule
  const t = performance.now();
  const prev = lastRapl;
  lastRapl = { uj, t };
  if (!prev || uj < prev.uj) return null; // first call or counter wrap
  return Math.round(((uj - prev.uj) / ((t - prev.t) * 1000)) * 10) / 10;
}

function cpuMhz(): number | null {
  const dirs = readdirSync('/sys/devices/system/cpu').filter((d) => /^cpu\d+$/.test(d));
  const f = dirs.map((d) => num(`/sys/devices/system/cpu/${d}/cpufreq/scaling_cur_freq`)).filter((v): v is number => v !== null);
  return f.length ? Math.round(Math.max(...f) / 1000) : null;
}

function memory() {
  const m: Record<string, number> = {};
  for (const line of (read('/proc/meminfo') ?? '').split('\n')) {
    const [k, v] = line.split(':');
    if (v) m[k] = parseInt(v) * 1024;
  }
  const gb = (b: number) => Math.round((b / 1e9) * 10) / 10;
  return { usedGb: gb(m.MemTotal - m.MemAvailable), totalGb: gb(m.MemTotal) };
}

export function readSample() {
  return {
    ts: Date.now(),
    cpu: {
      usage: cpuPercent(),
      mhz: cpuMhz(),
      watts: cpuWatts(),
      temp: CPU ? (num(`${CPU}/temp1_input`) ?? 0) / 1000 : null,
    },
    gpu: GPU && {
      usage: num(`${GPU}/device/gpu_busy_percent`),
      mhz: Math.round((num(`${GPU}/freq1_input`) ?? 0) / 1e6),
      watts: Math.round((num(`${GPU}/power1_average`) ?? 0) / 1e5) / 10,
      edge: (num(`${GPU}/temp1_input`) ?? 0) / 1000,
      junction: (num(`${GPU}/temp2_input`) ?? 0) / 1000,
      vramUsedGb: Math.round((num(`${GPU}/device/mem_info_vram_used`) ?? 0) / 1e8) / 10,
      fanRpm: num(`${GPU}/fan1_input`),
    },
    fans: SIO && {
      cpu: num(`${SIO}/fan6_input`),
      chassis: num(`${SIO}/fan2_input`),
      top: num(`${SIO}/fan4_input`),
    },
    mem: memory(),
    nvme: nvmeTemps(),
  };
}

// Run directly: print a sample every second and report how long a read takes.
if (import.meta.main) {
  readSample(); // prime the CPU % / RAPL deltas
  setInterval(() => {
    const t0 = performance.now();
    const s = readSample();
    const ms = (performance.now() - t0).toFixed(2);
    console.log(JSON.stringify(s), `(${ms} ms)`);
  }, 1000);
}
