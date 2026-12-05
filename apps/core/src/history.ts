// Samples history. samples = every second (one JSON row), samples_1m = one average per minute.
// Short ranges read samples, long ranges samples_1m. Both are pruned by the History settings.
import { db } from './db.ts';
import { core } from './settings.ts';
import { logger } from '../../shared/log.ts';

const log = logger('history');
const POINTS = 300; // about how many points a history request returns
const insertRaw = db.prepare('INSERT INTO samples (agent, ts, data) VALUES (?, ?, ?)');
const insertMinute = db.prepare('INSERT OR REPLACE INTO samples_1m (agent, ts, data) VALUES (?, ?, ?)');

export function storeSample(agent: string, sample: { ts: number }) {
  insertRaw.run(agent, sample.ts, JSON.stringify(sample));
}

// Average of many samples with the same shape: numbers averaged (nulls skipped, 1 decimal), objects recursed,
// anything else taken from the last sample.
export function average(list: any[]): any {
  const last = list.at(-1);
  if (last === null || typeof last !== 'object' || Array.isArray(last)) {
    if (typeof last !== 'number' && !list.some((v) => typeof v === 'number')) return last;
    const nums = list.filter((v) => typeof v === 'number');
    return nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null;
  }
  const keys = new Set(list.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : [])));
  return Object.fromEntries([...keys].map((k) => [k, average(list.map((o) => o?.[k] ?? null))]));
}

// Roll finished minutes that have no average yet (catches up 3 hours per call).
export function rollup() {
  const thisMinute = Math.floor(Date.now() / 60e3) * 60e3;
  const agents = db.prepare('SELECT DISTINCT agent FROM samples').all() as { agent: string }[];
  for (const { agent } of agents) {
    const done = (db.prepare('SELECT MAX(ts) t FROM samples_1m WHERE agent = ?').get(agent) as { t: number | null }).t;
    const first = (db.prepare('SELECT MIN(ts) t FROM samples WHERE agent = ?').get(agent) as { t: number }).t;
    const from = done === null ? Math.floor(first / 60e3) * 60e3 : done + 60e3;
    const to = Math.min(thisMinute, from + 3 * 3600e3); // at most 3 hours per run (keeps memory low after downtime)
    const rows = db.prepare('SELECT ts, data FROM samples WHERE agent = ? AND ts >= ? AND ts < ? ORDER BY ts').all(agent, from, to) as { ts: number; data: string }[];
    const byMinute = new Map<number, any[]>();
    for (const r of rows) {
      const m = Math.floor(r.ts / 60e3) * 60e3;
      if (!byMinute.has(m)) byMinute.set(m, []);
      byMinute.get(m)!.push(JSON.parse(r.data));
    }
    db.exec('BEGIN');
    for (const [m, list] of byMinute) insertMinute.run(agent, m, JSON.stringify({ ...average(list), ts: m }));
    db.exec('COMMIT');
    if (byMinute.size > 1) log.info(`rolled ${byMinute.size} minutes for ${agent}`);
  }
}

export function prune() {
  const h = core('history');
  db.prepare('DELETE FROM samples WHERE ts < ?').run(Date.now() - (h.rawHours as number) * 3600e3);
  db.prepare('DELETE FROM samples_1m WHERE ts < ?').run(Date.now() - (h.rollupDays as number) * 86400e3);
  db.prepare('DELETE FROM audit_log WHERE ts < ?').run(Date.now() - 365 * 86400e3); // audit: one year
}

// About POINTS evenly spaced samples for the last `minutes`.
export function history(agent: string, minutes: number): unknown[] {
  const h = core('history');
  const maxMinutes = (h.rollupDays as number) * 1440;
  minutes = Math.max(1, Math.min(minutes, maxMinutes));
  const since = Date.now() - minutes * 60e3;
  const useRaw = minutes <= Math.min(360, (h.rawHours as number) * 60);
  let rows: { data: string }[];
  if (useRaw) {
    const step = Math.max(1, Math.round((minutes * 60) / POINTS)); // seconds
    rows = db.prepare('SELECT data FROM samples WHERE agent = ? AND ts > ? AND (ts / 1000) % ? = 0 ORDER BY ts').all(agent, since, step) as any;
  } else {
    const step = Math.max(1, Math.round(minutes / POINTS)); // minutes
    rows = db.prepare('SELECT data FROM samples_1m WHERE agent = ? AND ts > ? AND (ts / 60000) % ? = 0 ORDER BY ts').all(agent, since, step) as any;
  }
  return rows.map((r) => JSON.parse(r.data));
}
