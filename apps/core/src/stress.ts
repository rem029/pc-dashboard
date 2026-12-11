// Storage for finished stress test runs (one JSON row per agent + run id).
import type { StressRun, StressRunInfo } from '../../shared/stress.ts';
import { db } from './db.ts';

const insertStmt = db.prepare(`
  INSERT OR IGNORE INTO stress_runs (id, agent, started_ts, data)
  VALUES (?, ?, ?, ?)
`);
const listStmt = db.prepare(`
  SELECT json_remove(data, '$.points') AS info
  FROM stress_runs
  WHERE agent = ? AND data != ''
  ORDER BY started_ts DESC
  LIMIT 100
`);
const getStmt = db.prepare("SELECT data FROM stress_runs WHERE agent = ? AND id = ? AND data != ''");
// A deleted run keeps its empty row: the agent offers its last run again on every reconnect,
// and INSERT OR IGNORE then skips it instead of bringing it back.
const delStmt = db.prepare("UPDATE stress_runs SET data = '' WHERE agent = ? AND id = ? AND data != ''");

export function saveRun(agent: string, run: unknown): boolean {
  if (!run || typeof run !== 'object') throw new Error('stress run must be an object');
  const r = run as Partial<StressRun>;
  if (typeof r.id !== 'string' || !r.id) throw new Error('stress run id missing');
  if (typeof r.startedAt !== 'number' || !Number.isFinite(r.startedAt)) {
    throw new Error('stress run startedAt missing');
  }
  if (!Array.isArray(r.points)) throw new Error('stress run points missing');
  const res = insertStmt.run(r.id, agent, Math.trunc(r.startedAt), JSON.stringify(r));
  return Number(res.changes) > 0;
}

export function listRuns(agent: string): StressRunInfo[] {
  const rows = listStmt.all(agent) as { info: string }[];
  return rows.map((r) => JSON.parse(r.info) as StressRunInfo);
}

export function getRun(agent: string, id: string): StressRun | null {
  const row = getStmt.get(agent, id) as { data: string } | undefined;
  return row ? (JSON.parse(row.data) as StressRun) : null;
}

export function deleteRun(agent: string, id: string): boolean {
  return Number(delStmt.run(agent, id).changes) > 0;
}
