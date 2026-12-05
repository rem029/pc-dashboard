// Audit log: logins, settings changes, terminal sessions, fan/process/action commands (table audit_log).
import { db } from './db.ts';
import { logger } from '../../shared/log.ts';

const log = logger('audit');
const insert = db.prepare('INSERT INTO audit_log (ts, who, event, detail) VALUES (?, ?, ?, ?)');

export function audit(who: string, event: string, detail = '') {
  insert.run(Date.now(), who, event, detail.slice(0, 500));
  log.info(`${who} ${event} ${detail.slice(0, 200)}`);
}
