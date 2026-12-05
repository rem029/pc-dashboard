// PoC 5: SQLite with Node's built-in node:sqlite (no native addon).
// Writes 1 s samples, rolls them up per minute, prunes, reads history back.
// Run: node poc/sqlite.ts   (uses data/poc.db, safe to delete)
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { readSample } from './sensors.ts';

mkdirSync('data', { recursive: true });
const db = new DatabaseSync('data/poc.db');
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS samples    (ts INTEGER, metric TEXT, value REAL);
  CREATE INDEX IF NOT EXISTS samples_ts ON samples (metric, ts);
  CREATE TABLE IF NOT EXISTS samples_1m (ts INTEGER, metric TEXT, avg REAL, min REAL, max REAL,
                                         PRIMARY KEY (metric, ts));
  CREATE TABLE IF NOT EXISTS settings   (scope TEXT, key TEXT, value TEXT, PRIMARY KEY (scope, key));
`);

// Flatten a nested sample into metric rows: cpu.usage, gpu.junction, ...
function flatten(obj: any, prefix = ''): [string, number][] {
  const out: [string, number][] = [];
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (k === 'ts') continue;
    if (typeof v === 'number') out.push([prefix + k, v]);
    else if (v && typeof v === 'object') out.push(...flatten(v, `${prefix}${k}.`));
  }
  return out;
}

const insert = db.prepare('INSERT INTO samples (ts, metric, value) VALUES (?, ?, ?)');

// 1. Insert a fake hour of 1 s samples (3600 x ~20 metrics) to measure speed.
readSample();
const base = readSample();
const rows = flatten(base);
const t0 = performance.now();
db.exec('BEGIN');
for (let i = 0; i < 3600; i++) {
  const ts = base.ts - (3600 - i) * 1000;
  for (const [m, v] of rows) insert.run(ts, m, v + Math.random());
}
db.exec('COMMIT');
console.log(`insert: ${3600 * rows.length} rows in ${(performance.now() - t0).toFixed(0)} ms`);

// 2. Roll up to 1-minute buckets.
const t1 = performance.now();
db.exec(`
  INSERT OR REPLACE INTO samples_1m (ts, metric, avg, min, max)
  SELECT (ts / 60000) * 60000, metric, avg(value), min(value), max(value)
  FROM samples GROUP BY 1, 2;
`);
console.log(`rollup: ${(performance.now() - t1).toFixed(0)} ms`);

// 3. Read back: last 5 min raw for one metric, last hour of rollups.
const raw = db.prepare('SELECT count(*) n FROM samples WHERE metric = ? AND ts > ?').get('cpu.temp', base.ts - 300_000);
const hour = db.prepare('SELECT ts, round(avg, 1) avg, round(max, 1) max FROM samples_1m WHERE metric = ? ORDER BY ts DESC LIMIT 3').all('gpu.junction');
console.log('raw cpu.temp rows (5 min):', raw);
console.log('gpu.junction rollups (newest 3):', hour);

// 4. Settings as JSON values.
db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?, ?)').run('app', 'units', JSON.stringify('C'));
console.log('settings:', db.prepare('SELECT * FROM settings').all());

// 5. Prune raw older than 24 h (keeps all here, but shows the query).
const pruned = db.prepare('DELETE FROM samples WHERE ts < ?').run(Date.now() - 86_400_000);
console.log('pruned:', pruned.changes);
db.close();
