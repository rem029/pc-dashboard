// PC specs on Linux, all from files any user can read (no root, no commands):
//   /sys/class/dmi/id            motherboard, BIOS, laptop model
//   /run/udev/data/+dmi:id       memory sticks (systemd reads the BIOS tables as root and keeps the result there)
//   /sys/class/drm + pci.ids     graphics cards
//   /sys/block                   drives
// Serial numbers are never read. Case, power supply, cooler and fan models have no id a PC could read:
// the user adds those in the UI (Settings -> PC specs).
import { cpus, release, totalmem } from 'node:os';
import { realpathSync } from 'node:fs';
import { hwmonByName, list, num, read } from '../../hwmon.ts';
import { logger } from '../../../../shared/log.ts';
import type { SpecRow } from '../../../../shared/specs.ts';
import { slug } from './linux.ts';

const log = logger('specs');
const DMI = '/sys/class/dmi/id';
const PCI_IDS = ['/usr/share/hwdata/pci.ids', '/usr/share/misc/pci.ids'];
const AMD_IDS = '/usr/share/libdrm/amdgpu.ids'; // exact AMD card names by chip + revision

// ---------- names ----------
const BRANDS: [RegExp, string][] = [
  [/^asustek/i, 'ASUS'], [/^micro-star/i, 'MSI'], [/^gigabyte/i, 'Gigabyte'], [/^advanced micro devices/i, 'AMD'],
  [/^nvidia/i, 'NVIDIA'], [/^intel/i, 'Intel'], [/^hewlett/i, 'HP'],
];
// "Sapphire Technology Limited" -> "Sapphire"
export function brand(s: string): string {
  const known = BRANDS.find(([re]) => re.test(s));
  return known ? known[1] : s.replace(/\s*[,(].*$/, '').replace(/\s+(technology|computer|corporation|corp|inc|limited|ltd|co|international|electronics)\b\.?.*$/i, '').trim();
}
// BIOS fields nobody filled in
const filled = (s: string | null) => (s && !/^(system (product name|manufacturer|version)|to be filled.*|default string|not (specified|applicable)|unknown|none|o\.?e\.?m\.?|\W*|0+)$/i.test(s) ? s : null);

// "Intel(R) Core(TM) i7-14700K CPU @ 3.40GHz" -> "Intel Core i7-14700K"
export function cpuName(model: string): string {
  return model.replace(/\((R|TM)\)/gi, '').replace(/\s+@.*$/, '').replace(/\s+CPU\b/, '').replace(/\s+\d+-Core Processor.*$/i, '')
    .replace(/\s+(w\/|with) Radeon.*$/i, '').replace(/\s+/g, ' ').trim();
}

function cpuRow(): string | null {
  const threads = cpus();
  if (!threads[0]?.model) return null;
  const cores = new Set<string>();
  for (const d of list('/sys/devices/system/cpu').filter((x) => /^cpu\d+$/.test(x))) {
    const t = `/sys/devices/system/cpu/${d}/topology`;
    const core = read(`${t}/core_id`);
    if (core !== null) cores.add(`${read(`${t}/physical_package_id`)}:${core}`);
  }
  return `${cpuName(threads[0].model)}${cores.size ? ` (${cores.size} cores, ${threads.length} threads)` : ''}`;
}

// ---------- graphics cards ----------
// Vendor + device name from pci.ids. Ids are 4 hex digits without 0x.
export function pciName(ids: string, vendor: string, device: string): { vendor: string | null; device: string | null } {
  const at = ids.startsWith(`${vendor}  `) ? 0 : ids.indexOf(`\n${vendor}  `) + 1;
  if (at === 0 && !ids.startsWith(`${vendor}  `)) return { vendor: null, device: null };
  const lines = ids.slice(at).split('\n', 20_000);
  let found: string | null = null;
  for (const l of lines.slice(1)) {
    if (l && l[0] !== '\t' && l[0] !== '#') break; // next vendor
    if (l.startsWith(`\t${device}  `)) { found = l.slice(7).trim(); break; }
  }
  return { vendor: lines[0].slice(6).trim(), device: found };
}
// Exact name from amdgpu.ids ("7550,\tC3,\tAMD Radeon RX 9070").
export function amdName(ids: string, device: string, revision: string): string | null {
  for (const l of ids.split('\n')) {
    const [d, r, name] = l.split(',').map((x) => x.trim());
    if (name && d.toLowerCase() === device && r.toLowerCase() === revision) return name;
  }
  return null;
}

const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };
const hex = (p: string) => read(p)?.replace(/^0x/, '').toLowerCase() ?? null;

function gpuNames(): string[] {
  const pci = PCI_IDS.map(read).find((t) => t) ?? '';
  const amd = read(AMD_IDS) ?? '';
  const measured = hwmonByName('amdgpu'); // the card the GPU tile shows comes first
  const measuredDev = measured && real(`${measured}/device`);
  const cards = list('/sys/class/drm').filter((c) => /^card\d+$/.test(c)).map((c) => `/sys/class/drm/${c}/device`)
    .filter((d) => hex(`${d}/vendor`) && hex(`${d}/device`)) // virtual screens have no PCI id
    .sort((a, b) => Number(real(b) === measuredDev) - Number(real(a) === measuredDev));
  return cards.map((d) => {
    const vendor = hex(`${d}/vendor`)!, device = hex(`${d}/device`)!;
    const n = pciName(pci, vendor, device);
    const maker = brand(n.vendor ?? `PCI ${vendor}`);
    const chip = n.device?.match(/\[(.+)\]/)?.[1] ?? n.device ?? device; // "Navi 48 [Radeon RX 9070]" -> "Radeon RX 9070"
    const name = (vendor === '1002' && amdName(amd, device, hex(`${d}/revision`) ?? '')) || `${maker} ${chip}`;
    const sub = pciName(pci, hex(`${d}/subsystem_vendor`) ?? '', '').vendor;
    return sub && brand(sub) !== maker ? `${name} (${brand(sub)})` : name; // who built the card
  });
}

// ---------- memory ----------
// udev's "E:MEMORY_DEVICE_1_SIZE=17179869184" lines -> "32 GB (2 x 16 GB) DDR5-6400, Kingston KF564C32-16"
export function ramFromUdev(text: string): string | null {
  const sticks = new Map<string, Record<string, string>>();
  for (const [, n, k, v] of text.matchAll(/^E:MEMORY_DEVICE_(\d+)_(\w+)=(.*)$/gm)) sticks.set(n, { ...sticks.get(n), [k]: v.trim() });
  const on = [...sticks.values()].filter((s) => Number(s.SIZE) > 0);
  if (!on.length) return null;
  const gib = (s: Record<string, string>) => Math.round(Number(s.SIZE) / 2 ** 30);
  const groups = new Map<string, number>();
  for (const s of on) {
    const speed = s.CONFIGURED_SPEED_MTS ?? s.SPEED_MTS;
    const type = filled(s.TYPE ?? null);
    const made = [filled(s.MANUFACTURER ?? null), filled(s.PART_NUMBER ?? null)].filter(Boolean).join(' ');
    const key = `${gib(s)} GB)${type ? ` ${type}${speed ? `-${speed}` : ''}` : ''}${made ? `, ${made}` : ''}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return `${on.reduce((a, s) => a + gib(s), 0)} GB ${[...groups].map(([k, n]) => `(${n} x ${k}`).join(' + ')}`;
}

// ---------- drives ----------
const size = (bytes: number) => (bytes >= 1e12 ? `${Math.round(bytes / 1e11) / 10} TB` : `${Math.round(bytes / 1e9)} GB`);
function driveRows(): SpecRow[] {
  const out: SpecRow[] = [];
  for (const d of list('/sys/block').filter((x) => /^(nvme\d+n\d+|sd[a-z]+)$/.test(x))) {
    const path = `/sys/block/${d}`;
    if (read(`${path}/removable`) === '1' || real(path)?.includes('/usb')) continue; // sticks, card readers, USB disks
    const model = read(`${path}/device/model`);
    const sectors = num(`${path}/size`); // always in 512-byte sectors
    if (!model || !sectors) continue;
    // NVMe: the same id as its temperature (linux.ts findDrives), so a name set here also shows on the Storage tile
    const ctrl = d.replace(/n\d+$/, '');
    let key = `${d.startsWith('nvme') ? 'nvme' : 'drive'}-${slug(model)}`;
    if (out.some((r) => r.key === key)) key += `-${ctrl}`; // two of the same model
    out.push({ key, label: 'Drive', value: /\d\s?[GT]B\b/i.test(model) ? model : `${model} (${size(sectors * 512)})` });
  }
  return out;
}

// ---------- all rows ----------
// Three drives = "Drive 1", "Drive 2", "Drive 3"; a single one stays "Drive". Same for graphics cards.
export function numbered(rows: SpecRow[]): SpecRow[] {
  const seen: Record<string, number> = {};
  return rows.map((r) => {
    if (rows.filter((x) => x.label === r.label).length < 2) return r;
    seen[r.label] = (seen[r.label] ?? 0) + 1;
    return { ...r, label: `${r.label} ${seen[r.label]}` };
  });
}

function find(): SpecRow[] {
  const rows: SpecRow[] = [];
  const add = (key: string, label: string, value: string | null, detail?: string) => { if (value) rows.push({ key, label, value, ...(detail && { detail }) }); };
  const dmi = (f: string) => filled(read(`${DMI}/${f}`));

  const model = dmi('product_name');
  add('model', 'Model', model && [brand(dmi('sys_vendor') ?? ''), model].filter(Boolean).join(' '));
  add('cpu', 'Processor', cpuRow());
  gpuNames().forEach((g, i) => add(i ? `gpu-${i + 1}` : 'gpu', 'Graphics', g));
  const board = dmi('board_name');
  const bios = dmi('bios_version');
  add('board', 'Motherboard', board && [brand(dmi('board_vendor') ?? ''), board].filter(Boolean).join(' '), bios ? `BIOS ${bios}` : undefined);
  add('ram', 'Memory', ramFromUdev(read('/run/udev/data/+dmi:id') ?? '') ?? `${Math.round(totalmem() / 2 ** 30)} GB`);
  rows.push(...driveRows());
  const os = read('/etc/os-release')?.match(/^PRETTY_NAME="?([^"\n]+)/m)?.[1];
  add('os', 'System', os ?? 'Linux', `kernel ${release()}`);
  return numbered(rows);
}

let cache: SpecRow[] | null = null;
export function readSpecs(): SpecRow[] {
  if (cache) return cache;
  try { cache = find(); } catch (e) { log.error('reading the PC specs failed', e); cache = []; }
  return cache;
}
