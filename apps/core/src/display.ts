// Desktop widget endpoint (GET /api/display): read-only live numbers of THIS PC for a KDE Plasma widget.
// Served only on its own port (DISPLAY_PORT, 127.0.0.1, default 8301), never on the main port: tailscale serve forwards
// tailnet requests to the main port as 127.0.0.1, so only a port that is never published can be trusted as local.
// No key. Browsers (requests with Origin) are refused. The PC is picked by hostname (agent id defaults to it).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import type { Firing } from '../../shared/alerts.ts';
import type { DiskSpace } from '../../shared/commands.ts';
import type { DisplayDrive, DisplayReply } from '../../shared/display.ts';
import type { Hello, Sample } from '../../shared/protocol.ts';
import { logger } from '../../shared/log.ts';
import { mergeSpecs, type AllSpecEdits, type SpecEdits, type SpecRow } from '../../shared/specs.ts';
import { agentList, command, lastSample } from './agents.ts';
import { firingList } from './alerts.ts';
import { DISPLAY_PORT, HOST } from './env.ts';
import { driveName, fanName, fanShown } from './names.ts';
import { listRegistered } from './registry.ts';
import { getJSON } from './settings.ts';

const log = logger('display');
const DISK_TTL_MS = 30_000;
const FIRST_WAIT_MS = 2_500;

// This PC = the connected agent named like this computer; else the only connected agent; else none.
export function pickLocalPc(onlineIds: string[], host: string): string | null {
  if (onlineIds.includes(host)) return host;
  return onlineIds.length === 1 ? onlineIds[0] : null;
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
  net?: { downBps: number; upBps: number } | null;
};

export function buildDisplay(input: DisplayInput): DisplayReply {
  const now = input.now ?? Date.now();
  const pc = input.pc?.trim() || null;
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

  return { v: 1, now, pcs: input.pcs, pc, online: true, ts: s.ts, cpu, gpu, mem, fans, drives, alerts, net: input.net ?? null };
}

// Live total network speed (quiet agent command, cheap). Older agents / no network module = null.
async function netTotal(pc: string): Promise<{ downBps: number; upBps: number } | null> {
  try {
    const r = await command(pc, 'network.total', {}, 1500) as { downBps?: unknown; upBps?: unknown };
    return typeof r?.downBps === 'number' && typeof r?.upBps === 'number' ? { downBps: r.downBps, upBps: r.upBps } : null;
  } catch {
    return null;
  }
}

// ---------- GET /api/display ----------
export async function display(req: IncomingMessage, res: ServerResponse) {
  const send = (code: number, body: unknown, extra: Record<string, string> = {}) =>
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }).end(JSON.stringify(body));

  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path !== '/api/display') return send(404, { error: 'not found' });
  if (req.headers.origin) return send(403, { error: 'browser requests are not allowed' });
  if (req.method !== 'GET') return send(405, { error: 'method not allowed' }, { allow: 'GET' });

  const agents = agentList();
  const onlineIds = agents.map((a) => a.id);
  const pc = pickLocalPc(onlineIds, hostname());
  if (!pc) {
    const why = onlineIds.length
      ? `No agent named "${hostname()}" is connected (connected: ${onlineIds.join(', ')}). Start the agent on this PC.`
      : 'The agent of this PC is not connected. Check that pc-dashboard-agent is running.';
    return send(503, { error: why });
  }
  const agent = agents.find((a) => a.id === pc)!;
  const pcs = [...new Set([...onlineIds, ...listRegistered().map((r) => r.id)])];
  const allSpecEdits: AllSpecEdits = getJSON('ui.specs') ?? {};

  const reply = buildDisplay({
    now: Date.now(),
    pcs,
    pc,
    onlineIds,
    sample: lastSample(agent.id),
    specs: agent.specs,
    specEdits: allSpecEdits[pc],
    labels: agent.labels,
    fanPrefs: getJSON('ui.fans'),
    driveLabels: getJSON('ui.drives')?.labels ?? null,
    disks: await disksFor(agent.id),
    firing: firingList(),
    net: await netTotal(agent.id),
  });
  send(200, reply);
}

// Own server on 127.0.0.1:DISPLAY_PORT (0 = off). A busy port is logged; core keeps running.
export function startDisplayServer() {
  if (!DISPLAY_PORT) return log.info('desktop widget port off (DISPLAY_PORT=0)');
  const server = createServer(async (req, res) => {
    try {
      await display(req, res);
    } catch (e) {
      log.error(`${req.method} ${req.url}`, e);
      if (!res.headersSent) res.writeHead(500).end('server error');
    }
  });
  server.on('error', (e) => log.error(`desktop widget port ${HOST}:${DISPLAY_PORT} failed (widget gets no data)`, e));
  server.listen(DISPLAY_PORT, HOST, () => log.info(`desktop widget on http://${HOST}:${DISPLAY_PORT}/api/display`));
}
