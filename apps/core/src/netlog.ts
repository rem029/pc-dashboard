// Optional network log (Settings → Network log, off by default). Polls online agents every 5 s,
// merges each PC's active connections into one row per day + app + proto + dir + address + port,
// and prunes rows older than `days` days (even while the log is off).
import { logger } from '../../shared/log.ts';
import type { NetDir, NetKind, NetLogReply, NetLogRow, NetProto, NetworkState } from '../../shared/network.ts';
import { agentList, command } from './agents.ts';
import { db } from './db.ts';
import { step, type ByteCount, type LogEntry } from './netlogStep.ts';
import { core } from './settings.ts';

const log = logger('netlog');
const EVERY_MS = 5000;

const findToday = db.prepare(`
  SELECT id FROM net_log
  WHERE agent = ? AND day = ? AND app = ? AND proto = ? AND dir = ? AND address = ? AND port = ?
`);
const updateToday = db.prepare(`
  UPDATE net_log
  SET last_ts = ?,
      times = times + ?,
      down = CASE WHEN down IS NULL THEN ? ELSE down + COALESCE(?, 0) END,
      up = CASE WHEN up IS NULL THEN ? ELSE up + COALESCE(?, 0) END
  WHERE id = ?
`);
const findSeen = db.prepare('SELECT 1 FROM net_log WHERE agent = ? AND app = ? AND address = ? LIMIT 1');
const insertRow = db.prepare(`
  INSERT INTO net_log (agent, day, app, proto, dir, address, port, kind, first_ts, last_ts, times, down, up, is_new)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const delAgent = db.prepare('DELETE FROM net_log WHERE agent = ?');
const delOlder = db.prepare('DELETE FROM net_log WHERE day < ?');

const prevByAgent = new Map<string, Map<string, ByteCount>>();
const running = new Set<string>();
const warned = new Set<string>();

export function localDay(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function save(agent: string, entries: LogEntry[], now = Date.now()): void {
  if (!entries.length) return;
  const day = localDay(now);
  db.exec('BEGIN');
  try {
    for (const e of entries) {
      const found = findToday.get(agent, day, e.app, e.proto, e.dir, e.address, e.port) as { id: number } | undefined;
      if (found) {
        updateToday.run(now, e.times, e.down, e.down, e.up, e.up, found.id);
      } else {
        const isNew = findSeen.get(agent, e.app, e.address) ? 0 : 1;
        insertRow.run(
          agent, day, e.app, e.proto, e.dir, e.address, e.port, e.kind,
          now, now, Math.max(1, e.times), e.down, e.up, isNew,
        );
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export type NetLogFilter = {
  q?: string;
  dir?: NetDir;
  onlyNew?: boolean;
  limit?: number;
};

type DbRow = {
  id: number;
  day: string;
  app: string;
  proto: NetProto;
  dir: NetDir;
  address: string;
  port: number;
  kind: NetKind;
  first_ts: number;
  last_ts: number;
  times: number;
  down: number | null;
  up: number | null;
  is_new: number;
};

export function readNetLog(agent: string, opts: NetLogFilter = {}): NetLogReply {
  const cfg = core('network');
  const clauses = ['agent = ?'];
  const params: (string | number)[] = [agent];

  if (opts.dir === 'in' || opts.dir === 'out') {
    clauses.push('dir = ?');
    params.push(opts.dir);
  }
  if (opts.onlyNew) clauses.push('is_new = 1');

  const q = (opts.q ?? '').trim();
  if (q) {
    clauses.push(
      "(instr(lower(CASE WHEN app = '' THEN 'system service' ELSE app END), lower(?)) > 0 OR instr(lower(address), lower(?)) > 0)",
    );
    params.push(q, q);
  }

  const rawLimit = opts.limit === undefined || opts.limit === null || Number.isNaN(Number(opts.limit))
    ? 300
    : Math.trunc(Number(opts.limit));
  const limit = Math.max(1, Math.min(1000, rawLimit));

  const where = clauses.join(' AND ');
  const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM net_log WHERE ${where}`).get(...params) as { n: number }).n);
  const rawRows = db
    .prepare(
      `SELECT id, day, app, proto, dir, address, port, kind, first_ts, last_ts, times, down, up, is_new
       FROM net_log WHERE ${where} ORDER BY last_ts DESC, id DESC LIMIT ?`,
    )
    .all(...params, limit) as DbRow[];

  const rows: NetLogRow[] = rawRows.map((r) => ({
    id: r.id,
    day: r.day,
    app: r.app,
    proto: r.proto,
    dir: r.dir,
    address: r.address,
    port: r.port,
    kind: r.kind,
    first: r.first_ts,
    last: r.last_ts,
    times: r.times,
    down: r.down,
    up: r.up,
    isNew: r.is_new === 1,
  }));

  return { enabled: Boolean(cfg.enabled), days: Number(cfg.days), rows, total };
}

export function clearNetLog(agent: string): number {
  return Number(delAgent.run(agent).changes);
}

// Keep `days = 1` means only today; runs even when the log is turned off.
export function pruneNetLog(now = Date.now()): number {
  const days = Math.max(1, Number(core('network').days) || 7);
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return Number(delOlder.run(localDay(d.getTime())).changes);
}

async function pollAgent(id: string) {
  running.add(id);
  try {
    const state = (await command(id, 'network.state', {})) as NetworkState;
    if (!core('network').enabled) {
      prevByAgent.delete(id);
      return;
    }
    warned.delete(id);
    const { next, entries } = step(prevByAgent.get(id) ?? null, state.connections);
    save(id, entries, Date.now());
    prevByAgent.set(id, next);
  } catch (e: any) {
    prevByAgent.delete(id);
    if (!warned.has(id)) {
      warned.add(id);
      log.warn(`network.state failed for ${id}: ${e?.message ?? e}`);
    }
  } finally {
    running.delete(id);
  }
}

function tick() {
  if (!core('network').enabled) {
    prevByAgent.clear();
    warned.clear();
    return;
  }
  const activeIds = new Set(
    agentList()
      .filter((a) => a.modules.some((m) => m.id === 'network' && m.available.ok))
      .map((a) => a.id),
  );
  for (const id of prevByAgent.keys()) {
    if (!activeIds.has(id)) prevByAgent.delete(id);
  }
  for (const id of warned) {
    if (!activeIds.has(id)) warned.delete(id);
  }
  for (const id of activeIds) {
    if (!running.has(id)) void pollAgent(id);
  }
}

export function startNetLog() {
  setInterval(tick, EVERY_MS);
}
