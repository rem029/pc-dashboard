// Small helpers for Linux sysfs/proc files. Reads never throw: null = missing or not allowed.
import { readFileSync, readdirSync } from 'node:fs';

export function read(path: string): string | null {
  try { return readFileSync(path, 'utf8').trim(); } catch { return null; }
}
export function num(path: string): number | null {
  const v = read(path);
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export function list(dir: string): string[] {
  try { return readdirSync(dir); } catch { return []; }
}

// Every hwmon chip: { name: "nct6798", dir: "/sys/class/hwmon/hwmon9" }. Index numbers change between boots,
// so always look chips up by name.
export function hwmonChips(): { name: string; dir: string }[] {
  return list('/sys/class/hwmon').map((d) => ({ name: read(`/sys/class/hwmon/${d}/name`) ?? d, dir: `/sys/class/hwmon/${d}` }));
}
export function hwmonByName(...names: string[]): string | null {
  return hwmonChips().find((c) => names.includes(c.name))?.dir ?? null;
}
