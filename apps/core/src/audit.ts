// Audit log: logins, settings changes, terminal sessions, fan/process/action commands (table audit_log).
import { db } from './db.ts';
import type { AuditRow } from '../../shared/api.ts';
import { logger } from '../../shared/log.ts';

const log = logger('audit');
const insert = db.prepare('INSERT INTO audit_log (ts, who, event, detail) VALUES (?, ?, ?, ?)');

export function audit(who: string, event: string, detail = '') {
  insert.run(Date.now(), who, event, detail.slice(0, 500));
  log.info(`${who} ${event} ${detail.slice(0, 200)}`);
}

// Newest first. q filters on event or detail (e.g. "login", "fans", "terminal").
export function readAudit(limit: number, q: string): AuditRow[] {
  const like = `%${q}%`;
  return db.prepare('SELECT ts, who, event, detail FROM audit_log WHERE event LIKE ? OR detail LIKE ? ORDER BY ts DESC LIMIT ?')
    .all(like, like, Math.max(1, Math.min(limit, 1000))) as AuditRow[];
}
