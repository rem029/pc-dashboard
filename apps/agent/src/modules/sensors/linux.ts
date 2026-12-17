// Sensors on Linux: plain reads of sysfs/proc, every second. Works on Intel (coretemp, RAPL) and AMD CPUs
// (k10temp), amdgpu GPUs, any NVMe drive and every hwmon fan tachometer. Missing parts read null.
import { read, num, list, hwmonChips, hwmonByName } from '../../hwmon.ts';
import type { Sample } from '../../../../shared/protocol.ts';

const CPU = hwmonByName('coretemp', 'k10temp', 'zenpower');
const GPU = hwmonByName('amdgpu');
const RAPL = '/sys/class/powercap/intel-rapl:0/energy_uj';
const GPU_DRIVERS = ['amdgpu', 'nouveau', 'nvidia', 'i915', 'xe'];

// CPU package temperature input: "Package id 0" (Intel), "Tctl"/"Tdie" (AMD), else temp1.
const CPU_TEMP = (() => {
  if (!CPU) return null;
  const labels = list(CPU).filter((f) => /^temp\d+_label$/.test(f));
  const pick = labels.find((f) => /^(Package id 0|Tctl|Tdie)$/.test(read(`${CPU}/${f}`) ?? ''));
  return `${CPU}/${pick ? pick.replace('_label', '_input') : 'temp1_input'}`;
})();

// ---------- NVMe drives: id from the model name, so it stays the same across boots ----------
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
export const nvmeId = (model: string) => `nvme-${slug(model)}`;
function findDrives() {
  const out: { ctrl: string; id: string; label: string; temp: string | null }[] = [];
  for (const n of list('/sys/class/nvme')) {
    const model = read(`/sys/class/nvme/${n}/model`) ?? n;
    let id = nvmeId(model);
    if (out.some((d) => d.id === id)) id += `-${n}`; // two of the same model
    const hw = list(`/sys/class/nvme/${n}`).find((f) => f.startsWith('hwmon'));
    out.push({ ctrl: n, id, label: model, temp: hw ? `/sys/class/nvme/${n}/${hw}/temp1_input` : null });
  }
  return out;
}
const DRIVES = findDrives();
export const nvmeDriveId = (ctrl: string, model: string) => DRIVES.find((d) => d.ctrl === ctrl)?.id ?? nvmeId(model);

// ---------- fans: every fanN_input on every chip, plus the GPU fan ----------
function findFans() {
  const out: { id: string; label: string; path: string }[] = [];
  const seen = new Map<string, number>();
  for (const c of hwmonChips()) {
    if (GPU_DRIVERS.includes(c.name)) continue;
    const inputs = list(c.dir).filter((f) => /^fan\d+_input$/.test(f)).sort((a, b) => parseInt(a.slice(3)) - parseInt(b.slice(3)));
    if (!inputs.length) continue;
    const count = (seen.get(c.name) ?? 0) + 1; // two chips with the same name -> "nct6798.2-fan1"
    seen.set(c.name, count);
    const chipId = count === 1 ? c.name : `${c.name}.${count}`;
    for (const f of inputs) {
      const fan = f.replace('_input', '');
      out.push({ id: `${chipId}-${fan}`, label: read(`${c.dir}/${fan}_label`) ?? `${fan} (${c.name})`, path: `${c.dir}/${f}` });
    }
  }
  if (GPU) out.push({ id: 'gpu', label: 'GPU fan', path: `${GPU}/fan1_input` });
  return out;
}
const FANS = findFans();

export function sensorLabels() {
  return {
    fans: Object.fromEntries(FANS.map((f) => [f.id, f.label])),
    nvme: Object.fromEntries(DRIVES.map((d) => [d.id, d.label])),
  };
}

// ---------- values that need two readings (CPU %, CPU W) ----------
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
  if (uj === null) return null; // AMD, or Intel without the RAPL read udev rule
  const t = performance.now();
  const prev = lastRapl;
  lastRapl = { uj, t };
  if (!prev || uj < prev.uj) return null; // first call or counter wrap
  return Math.round(((uj - prev.uj) / ((t - prev.t) * 1000)) * 10) / 10;
}

const CPU_DIRS = list('/sys/devices/system/cpu').filter((d) => /^cpu\d+$/.test(d));
function cpuMhz(): number | null {
  const f = CPU_DIRS.map((d) => num(`/sys/devices/system/cpu/${d}/cpufreq/scaling_cur_freq`)).filter((v): v is number => v !== null);
  return f.length ? Math.round(Math.max(...f) / 1000) : null;
}

function memory() {
  const m: Record<string, number> = {};
  for (const line of (read('/proc/meminfo') ?? '').split('\n')) {
    const [k, v] = line.split(':');
    if (v) m[k] = parseInt(v) * 1024;
  }
  return { usedGb: gb(m.MemTotal - m.MemAvailable), totalGb: gb(m.MemTotal) };
}

const gb = (b: number) => Math.round((b / 1e9) * 10) / 10;
const div = (v: number | null, by: number, digits = 0) => (v === null ? null : Math.round((v / by) * 10 ** digits) / 10 ** digits);

export function readSample(): Omit<Sample, 'fanCtl'> {
  return {
    ts: Date.now(),
    cpu: { usage: cpuPercent(), mhz: cpuMhz(), watts: cpuWatts(), temp: CPU_TEMP ? div(num(CPU_TEMP), 1000, 1) : null },
    gpu: !GPU ? null : {
      usage: num(`${GPU}/device/gpu_busy_percent`),
      mhz: div(num(`${GPU}/freq1_input`), 1e6),
      watts: div(num(`${GPU}/power1_average`), 1e6, 1),
      edge: div(num(`${GPU}/temp1_input`), 1000, 1),
      junction: div(num(`${GPU}/temp2_input`), 1000, 1),
      vramUsedGb: div(num(`${GPU}/device/mem_info_vram_used`), 1e9, 1),
      vramTotalGb: div(num(`${GPU}/device/mem_info_vram_total`), 1e9, 1),
    },
    mem: memory(),
    fans: Object.fromEntries(FANS.map((f) => [f.id, num(f.path)])),
    nvme: Object.fromEntries(DRIVES.map((d) => [d.id, d.temp ? div(num(d.temp), 1000, 1) : null])),
  };
}
