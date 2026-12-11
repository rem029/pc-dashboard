// SQLite (node:sqlite, WAL). Schema changes are numbered migrations; PRAGMA user_version = how many ran.
// Never edit a migration that has shipped: add a new one.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { logger } from '../../shared/log.ts';
import { DB_PATH } from './env.ts';

const log = logger('db');

const MIGRATIONS: ((db: DatabaseSync) => void)[] = [
  // 1: phase 2 tables (IF NOT EXISTS: phase 2 databases already have them)
  (db) => db.exec(`
    CREATE TABLE IF NOT EXISTS samples (agent TEXT NOT NULL, ts INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS samples_agent_ts ON samples (agent, ts);
    CREATE TABLE IF NOT EXISTS audit_log (ts INTEGER NOT NULL, who TEXT, event TEXT NOT NULL, detail TEXT);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (sid_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);`),
  // 2: per-minute averages for long history ranges
  (db) => db.exec(`
    CREATE TABLE samples_1m (agent TEXT NOT NULL, ts INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (agent, ts));
    CREATE INDEX audit_log_ts ON audit_log (ts);`),
  // 3: settings split into one section per service ("app" -> core:auth, core:history, core:terminal, core:processes)
  (db) => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app'").get() as { value: string } | undefined;
    if (!row) return;
    const a = JSON.parse(row.value);
    const put = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    if (a.sessionHours) put.run('core:auth', JSON.stringify({ sessionHours: a.sessionHours }));
    if (a.historyHours) put.run('core:history', JSON.stringify({ rawHours: a.historyHours }));
    put.run('core:terminal', JSON.stringify({ enabled: a.terminalEnabled ?? true, maxSessions: a.terminalMaxSessions ?? 4 }));
    if (a.processesRefreshSec) put.run('core:processes', JSON.stringify({ refreshSec: a.processesRefreshSec }));
    db.exec("DELETE FROM settings WHERE key = 'app'");
  },
  // 4: registered PCs, one token each (only its SHA-256 is stored)
  (db) => db.exec(`
    CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      created INTEGER NOT NULL, last_seen INTEGER);`),
  // 5: every alert that fired or resolved (channels = JSON: what was sent where, or why not)
  (db) => db.exec(`
    CREATE TABLE alerts_log (ts INTEGER NOT NULL, agent TEXT NOT NULL, rule_id TEXT NOT NULL, kind TEXT NOT NULL,
      value REAL, title TEXT NOT NULL, text TEXT NOT NULL, channels TEXT NOT NULL);
    CREATE INDEX alerts_log_ts ON alerts_log (ts);`),
  // 6: devices that get Web Push notifications (push.ts); last_result = what happened to the last push
  (db) => db.exec(`
    CREATE TABLE push_subs (id INTEGER PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      label TEXT NOT NULL, created INTEGER NOT NULL, last_ts INTEGER, last_result TEXT);`),
  // 7: optional per-day network log (netlog.ts): which app talked to which address
  (db) => db.exec(`
    CREATE TABLE net_log (
      id INTEGER PRIMARY KEY,
      agent TEXT NOT NULL,
      day TEXT NOT NULL,
      app TEXT NOT NULL,
      proto TEXT NOT NULL,
      dir TEXT NOT NULL,
      address TEXT NOT NULL,
      port INTEGER NOT NULL,
      kind TEXT NOT NULL,
      first_ts INTEGER NOT NULL,
      last_ts INTEGER NOT NULL,
      times INTEGER NOT NULL,
      down INTEGER NULL,
      up INTEGER NULL,
      is_new INTEGER NOT NULL,
      UNIQUE (agent, day, app, proto, dir, address, port)
    );
    CREATE INDEX net_log_agent_last ON net_log (agent, last_ts);
    CREATE INDEX net_log_agent_app_addr ON net_log (agent, app, address);`),
  // 8: finished stress test runs per PC (stress.ts)
  (db) => db.exec(`
    CREATE TABLE stress_runs (
      id TEXT NOT NULL,
      agent TEXT NOT NULL,
      started_ts INTEGER NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (agent, id)
    );
    CREATE INDEX stress_runs_agent_started ON stress_runs (agent, started_ts);`),
];

export function openDb(path = DB_PATH): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      MIGRATIONS[i](db);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
      log.info(`migration ${i + 1} done`);
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${i + 1} failed: ${(e as Error).message}`);
    }
  }
  return db;
}

export const db = openDb();
