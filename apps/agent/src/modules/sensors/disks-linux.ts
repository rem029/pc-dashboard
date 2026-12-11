// Mounted disks and their used/total space on Linux, read asynchronously so a dead mount never blocks the 1 s loop.
import { readFile, readdir, realpath, statfs } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { DiskSpace } from '../../../../shared/commands.ts';
import { nvmeDriveId } from './linux.ts';

const FS_TYPES = new Set(['btrfs', 'ext4', 'xfs', 'ntfs', 'ntfs3', 'fuseblk', 'exfat', 'vfat', 'f2fs']);
const GB = 1e9; // 1000-based like memory and VRAM in the sample
const MIN_BYTES = 8 * GB;
const STAT_TIMEOUT_MS = 2000;

export type Mount = { dev: string; mount: string };

const unescapeMount = (s: string) => s.replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

// Real block file systems from /proc/mounts, one entry per device (shortest mount path, '/' preferred).
export function parseMounts(text: string): Mount[] {
  const byDev = new Map<string, string>();
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const dev = unescapeMount(parts[0]);
    const mount = unescapeMount(parts[1]);
    const fs = parts[2];
    if (!dev.startsWith('/dev/') || dev.length <= 5) continue;
    if (/^\/dev\/(loop|zram)/.test(dev)) continue;
    if (!FS_TYPES.has(fs)) continue;
    if (/^\/(boot|efi)(\/|$)/.test(mount)) continue;
    const prev = byDev.get(dev);
    if (prev === undefined || mount === '/' || (prev !== '/' && mount.length < prev.length)) {
      byDev.set(dev, mount);
    }
  }
  return [...byDev.entries()].map(([dev, mount]) => ({ dev, mount }));
}

const readTrim = async (path: string) => (await readFile(path, 'utf8').catch(() => '')).trim() || null;

async function parentDisk(block: string): Promise<string | null> {
  const sys = `/sys/class/block/${block}`;
  if (await readTrim(`${sys}/device/model`)) return block;
  const real = await realpath(sys).catch(() => null);
  if (!real) return null;
  const parent = basename(dirname(real));
  return (await readTrim(`/sys/class/block/${parent}/device/model`)) ? parent : null;
}

async function nvmeDrive(part: string): Promise<string | null> {
  const targets = part.startsWith('dm-')
    ? await readdir(`/sys/class/block/${part}/slaves`).catch(() => [] as string[])
    : [part];
  for (const target of targets) {
    const disk = await parentDisk(target);
    if (!disk || !disk.startsWith('nvme')) continue;
    const model = await readTrim(`/sys/class/block/${disk}/device/model`);
    if (model) return nvmeDriveId(disk.replace(/n\d+$/, ''), model);
  }
  return null;
}

async function statWithTimeout(mount: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      statfs(mount),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), STAT_TIMEOUT_MS); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const gb1 = (bytes: number) => Math.round((bytes / GB) * 10) / 10;

export async function readDisks(): Promise<DiskSpace[]> {
  const text = await readFile('/proc/mounts', 'utf8').catch(() => '');
  const mounts = parseMounts(text);
  const rows = await Promise.all(mounts.map(async (m): Promise<DiskSpace | null> => {
    const [st, realDev] = await Promise.all([
      statWithTimeout(m.mount),
      realpath(m.dev).catch(() => m.dev),
    ]);
    if (!st) return null;
    const total = st.blocks * st.bsize;
    if (total < MIN_BYTES) return null;
    const used = Math.max(0, total - st.bfree * st.bsize);
    const id = basename(realDev);
    const drive = await nvmeDrive(id);
    return { id, mount: m.mount, drive, usedGb: gb1(used), totalGb: gb1(total) };
  }));
  const seen = new Set<string>();
  return rows.filter((r): r is DiskSpace => !!r && !seen.has(r.id) && (seen.add(r.id), true));
}
