// Desktop widget endpoint (GET /api/display): read-only live numbers for a KDE Plasma widget, protected by its own key.
// Auth: Bearer pcdw_..., SHA-256 stored in settings key auth.displayToken. Browsers (requests with Origin) are refused.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Firing } from '../../shared/alerts.ts';
import type { McpInfo } from '../../shared/api.ts';
import type { DiskSpace } from '../../shared/commands.ts';
import type { DisplayDrive, DisplayReply } from '../../shared/display.ts';
import type { Hello, Sample } from '../../shared/protocol.ts';
import { mergeSpecs, type AllSpecEdits, type SpecEdits, type SpecRow } from '../../shared/specs.ts';
import { agentList, command, lastSample } from './agents.ts';
import { firingList } from './alerts.ts';
import { driveName, fanName, fanShown } from './names.ts';
import { listRegistered } from './registry.ts';
import { getJSON, setJSON } from './settings.ts';

const KEY = 'auth.displayToken'; // { hash, created }
const DISK_TTL_MS = 30_000;
const FIRST_WAIT_MS = 2_500;

// ---------- key ----------
const sha = (t: string) => createHash('sha256').update(t).digest();
let lastUsed: number | null = null;

export function displayInfo(): McpInfo {
  const t = getJSON(KEY);
  return { enabled: !!t, created: t?.created ?? null, lastUsed };
}

// Returns the key once; it can't be shown again. Replaces the old one.
export function newDisplayKey(): string {
  const token = 'pcdw_' + randomBytes(32).toString('base64url');
  setJSON(KEY, { hash: sha(token).toString('hex'), created: Date.now() });
  return token;
}

export const removeDisplayKey = () => setJSON(KEY, null);

export function displayKeyOk(req: IncomingMessage): boolean {
  const stored = getJSON(KEY);
  const given = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
  if (!stored || !given.startsWith('pcdw_')) return false;
  const a = sha(given), b = Buffer.from(stored.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- disk space cache (per PC, refreshed at most every 30 s) ----------
type DiskCache = { disks: DiskSpace[] | null; fetchedAt: number; inflight: Promise<DiskSpace[]> | null };
const diskCache = new Map<string, DiskCache>();

function refreshDisks(pc: string, entry: DiskCache): Promise<DiskSpace[]> {
  if (entry.inflight) return entry.inflight;
  entry.inflight = command(pc, 'sensors.disks', {}, 5000)
    .then((r) => (Array.isArray(r) ? (r as DiskSpace[]) : []))
    .catch((e: any) => (/unknown command/i.test(e?.message ?? '') ? [] : (entry.disks ?? [])))
    .then((disks) => {
      entry.disks = disks;
      entry.fetchedAt = Date.now();
      entry.inflight = null;
      return disks;
    });
  return entry.inflight;
}

async function disksFor(pc: string): Promise<DiskSpace[] | null> {
  let entry = diskCache.get(pc);
  if (!entry) {
    entry = { disks: null, fetchedAt: 0, inflight: null };
    diskCache.set(pc, entry);
  }
  if (entry.disks === null) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        refreshDisks(pc, entry),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), FIRST_WAIT_MS); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (Date.now() - entry.fetchedAt >= DISK_TTL_MS) void refreshDisks(pc, entry);
  return entry.disks;
}

// ---------- pure reply builder ----------
const round = (v: number | null | undefined, d = 1): number | null => {
  if (v == null || !Number.isFinite(v)) return null;
  const n = Math.round(v * 10 ** d) / 10 ** d;
  return n || 0;
};

export type DisplayInput = {
  now?: number;
  pcs: string[];
  pc?: string | null;
  onlineIds: string[];
  sample: Sample | null;
  specs?: SpecRow[];
  specEdits?: SpecEdits;
  labels?: Hello['labels'];
  fanPrefs?: { shown?: string[] | null; labels?: Record<string, string> } | null;
  driveLabels?: Record<string, string> | null;
  disks?: DiskSpace[] | null;
  firing?: Firing[];
};

export function buildDisplay(input: DisplayInput): DisplayReply {
  const now = input.now ?? Date.now();
  const asked = input.pc?.trim() || '';
  const pc = asked || input.onlineIds[0] || null;
  const online = pc !== null && input.onlineIds.includes(pc);
  const alerts = (input.firing ?? [])
    .filter((f) => !pc || f.agentId === pc)
    .map(({ title, text }) => ({ title, text }));

  const s = online ? input.sample : null;
  if (!online || !pc || !s) {
    return {
      v: 1, now, pcs: input.pcs, pc, online, ts: null,
      cpu: null, gpu: null, mem: null, fans: [], drives: [], alerts,
    };
  }

  const merged = mergeSpecs(input.specs, input.specEdits);
  const partName = (key: string) => merged.find((r) => r.key === key)?.value ?? null;

  const cpu = {
    name: partName('cpu'),
    usage: round(s.cpu.usage, 0),
    mhz: round(s.cpu.mhz, 0),
    watts: round(s.cpu.watts, 1),
    temp: round(s.cpu.temp, 1),
  };

  const gpu = s.gpu && {
    name: partName('gpu'),
    usage: round(s.gpu.usage, 0),
    mhz: round(s.gpu.mhz, 0),
    watts: round(s.gpu.watts, 1),
    temp: round(s.gpu.edge, 1),
    hotspot: round(s.gpu.junction, 1),
    vramUsedGb: round(s.gpu.vramUsedGb, 1),
    vramTotalGb: round(s.gpu.vramTotalGb, 1),
  };

  const mem = {
    usedGb: round(s.mem.usedGb, 1),
    totalGb: round(s.mem.totalGb, 1),
  };

  const shown = input.fanPrefs?.shown ?? null;
  const fanLabels = input.fanPrefs?.labels ?? {};
  const foundFans = input.labels?.fans ?? {};
  const fans = Object.entries(s.fans)
    .filter(([id, rpm]) => fanShown(id, rpm, shown))
    .map(([id, rpm]) => ({ id, name: fanName(pc, id, fanLabels, foundFans), rpm: round(rpm, 0) }));

  const specVals = input.specEdits?.values ?? {};
  const dLabels = input.driveLabels ?? {};
  const foundNvme = input.labels?.nvme ?? {};
  const dName = (id: string) => driveName(pc, id, specVals, dLabels, foundNvme);

  const disks = input.disks ?? [];
  const perDrive = new Map<string, number>();
  for (const d of disks) {
    if (d.drive) perDrive.set(d.drive, (perDrive.get(d.drive) ?? 0) + 1);
  }
  const drives: DisplayDrive[] = disks.map((d) => {
    const base = d.drive ? dName(d.drive) : null;
    const name = base ? ((perDrive.get(d.drive!) ?? 0) > 1 ? `${base} ${d.mount}` : base) : d.mount;
    const temp = d.drive && d.drive in s.nvme ? round(s.nvme[d.drive], 1) : null;
    return { id: d.id, name, temp, usedGb: round(d.usedGb, 1), totalGb: round(d.totalGb, 1) };
  });
  for (const [nvmeId, temp] of Object.entries(s.nvme)) {
    if (!perDrive.has(nvmeId)) {
      drives.push({ id: nvmeId, name: dName(nvmeId), temp: round(temp, 1), usedGb: null, totalGb: null });
    }
  }

  return { v: 1, now, pcs: input.pcs, pc, online: true, ts: s.ts, cpu, gpu, mem, fans, drives, alerts };
}

// ---------- GET /api/display ----------
export async function display(req: IncomingMessage, res: ServerResponse, url: URL) {
  const send = (code: number, body: unknown, extra: Record<string, string> = {}) =>
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }).end(JSON.stringify(body));

  if (req.headers.origin) return send(403, { error: 'browser requests are not allowed' });
  if (req.method !== 'GET') return send(405, { error: 'method not allowed' }, { allow: 'GET' });
  if (!displayKeyOk(req)) {
    return send(401, { error: displayInfo().enabled ? 'wrong key' : 'desktop widget is off: create a key in Settings -> Desktop widget' }, { 'www-authenticate': 'Bearer' });
  }
  lastUsed = Date.now();

  const agents = agentList();
  const onlineIds = agents.map((a) => a.id);
  const pcs = [...new Set([...onlineIds, ...listRegistered().map((r) => r.id)])];
  const asked = url.searchParams.get('pc')?.trim() || '';
  const pc = asked || onlineIds[0] || null;
  const agent = pc ? agents.find((a) => a.id === pc) : undefined;
  const allSpecEdits: AllSpecEdits = getJSON('ui.specs') ?? {};

  const reply = buildDisplay({
    now: Date.now(),
    pcs,
    pc: asked,
    onlineIds,
    sample: agent ? lastSample(agent.id) : null,
    specs: agent?.specs,
    specEdits: pc ? allSpecEdits[pc] : undefined,
    labels: agent?.labels,
    fanPrefs: getJSON('ui.fans'),
    driveLabels: getJSON('ui.drives')?.labels ?? null,
    disks: agent ? await disksFor(agent.id) : null,
    firing: firingList(),
  });
  send(200, reply);
}
