import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NetConnection } from '../apps/shared/network.ts';
import { step } from '../apps/core/src/netlogStep.ts';

const dbFile = join(tmpdir(), `pc-dashboard-test-netlog-${process.pid}.db`);
for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true });
process.env.DB_PATH = dbFile;

const { db } = await import('../apps/core/src/db.ts');
const { saveCore } = await import('../apps/core/src/settings.ts');
const { save, readNetLog, clearNetLog, pruneNetLog, localDay } = await import('../apps/core/src/netlog.ts');

after(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true });
});

function conn(overrides: Partial<NetConnection> & { id: string }): NetConnection {
  return {
    proto: 'tcp',
    app: 'firefox',
    pid: 100,
    dir: 'out',
    address: '203.0.113.10',
    port: 443,
    kind: 'internet',
    down: 1000,
    up: 200,
    downBps: 0,
    upBps: 0,
    ...overrides,
  };
}

test('step: baseline records zero times/bytes, skips this-pc, and keeps UDP counters null', () => {
  const { next, entries } = step(null, [
    conn({ id: 'lo1', address: '127.0.0.1', kind: 'this-pc', down: 500, up: 500 }),
    conn({ id: 't1', down: 4000, up: 800 }),
    conn({ id: 'u1', proto: 'udp', address: '203.0.113.53', port: 53, down: null, up: null }),
  ]);

  assert.equal(next.has('lo1'), false);
  assert.deepEqual(next.get('t1'), { down: 4000, up: 800 });
  assert.deepEqual(next.get('u1'), { down: 0, up: 0 });
  assert.deepEqual(entries, [
    { app: 'firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 0, down: 0, up: 0 },
    { app: 'firefox', proto: 'udp', dir: 'out', address: '203.0.113.53', port: 53, kind: 'internet', times: 0, down: null, up: null },
  ]);
});

test('step: new connection, growth, counter reset, closed and reopened, merge and UDP null', () => {
  // After empty baseline, a new connection adds times=1 and all bytes so far
  const s1 = step(new Map(), [conn({ id: 'c1', down: 1000, up: 300 })]);
  assert.deepEqual(s1.entries, [
    { app: 'firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 1, down: 1000, up: 300 },
  ]);

  // Growth on c1 + a second new connection c2 to the exact same destination merges into one entry
  const s2 = step(s1.next, [
    conn({ id: 'c1', down: 1600, up: 450 }),
    conn({ id: 'c2', down: 400, up: 50 }),
    conn({ id: 'u1', proto: 'udp', address: '203.0.113.53', port: 53, down: null, up: null }),
    conn({ id: 'u2', proto: 'udp', address: '203.0.113.53', port: 53, down: null, up: null }),
  ]);
  assert.deepEqual(s2.entries, [
    { app: 'firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 1, down: 1000, up: 200 },
    { app: 'firefox', proto: 'udp', dir: 'out', address: '203.0.113.53', port: 53, kind: 'internet', times: 2, down: null, up: null },
  ]);

  // Counter went down on c1 -> treated as new bytes (full counter)
  const s3 = step(s2.next, [conn({ id: 'c1', down: 250, up: 100 })]);
  assert.deepEqual(s3.entries[0], {
    app: 'firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet',
    times: 0, down: 250, up: 100,
  });

  // Closed (absent for one look), then reopened -> counted again as times=1 with full bytes
  const sClosed = step(s3.next, []);
  assert.equal(sClosed.next.size, 0);
  const sReopened = step(sClosed.next, [conn({ id: 'c1', down: 500, up: 120 })]);
  assert.equal(sReopened.entries[0].times, 1);
  assert.equal(sReopened.entries[0].down, 500);
  assert.equal(sReopened.entries[0].up, 120);
});

test('netlog SQL: insert, update, is_new, filters (including System service), clear and prune', () => {
  // Local noon on three consecutive calendar days
  const day1 = new Date(2026, 11, 9, 12, 0, 0).getTime();
  const day2 = new Date(2026, 11, 10, 12, 0, 0).getTime();
  const day3 = new Date(2026, 11, 11, 12, 0, 0).getTime();

  // Day 1: baseline entry (times=0 -> stored as max(1, 0) = 1, is_new = true) + UDP system service (app = '')
  save('pc1', [
    { app: 'Firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 0, down: 100, up: 50 },
    { app: '', proto: 'udp', dir: 'in', address: '2001:db8::9', port: 5353, kind: 'lan', times: 2, down: null, up: null },
  ], day1);

  // Same day 5 s later: updates last_ts, adds times and bytes, keeps UDP null and first_ts unchanged
  save('pc1', [
    { app: 'Firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 2, down: 400, up: 150 },
    { app: '', proto: 'udp', dir: 'in', address: '2001:db8::9', port: 5353, kind: 'lan', times: 1, down: null, up: null },
  ], day1 + 5000);

  const r1 = readNetLog('pc1');
  assert.equal(r1.enabled, false);
  assert.equal(r1.days, 7);
  assert.equal(r1.total, 2);
  const tcpRow = r1.rows.find((r) => r.proto === 'tcp')!;
  const udpRow = r1.rows.find((r) => r.proto === 'udp')!;
  assert.equal(tcpRow.day, localDay(day1));
  assert.equal(tcpRow.first, day1);
  assert.equal(tcpRow.last, day1 + 5000);
  assert.equal(tcpRow.times, 3);
  assert.equal(tcpRow.down, 500);
  assert.equal(tcpRow.up, 200);
  assert.equal(tcpRow.isNew, true);
  assert.equal(udpRow.times, 3);
  assert.equal(udpRow.down, null);
  assert.equal(udpRow.up, null);
  assert.equal(udpRow.isNew, true);

  // Day 2: same app + address on pc1 -> isNew = false; new address -> isNew = true; other agent pc2 -> isNew = true
  save('pc1', [
    { app: 'Firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 1, down: 50, up: 10 },
  ], day2);
  save('pc1', [
    { app: 'Firefox', proto: 'tcp', dir: 'out', address: '203.0.113.20', port: 443, kind: 'internet', times: 1, down: 70, up: 20 },
  ], day3);
  save('pc2', [
    { app: 'Firefox', proto: 'tcp', dir: 'out', address: '203.0.113.10', port: 443, kind: 'internet', times: 1, down: 10, up: 5 },
  ], day3);

  // Filters: order (newest last_ts first), limit vs total, q (app, address, 'system service', literal '%'), dir, onlyNew
  const limited = readNetLog('pc1', { limit: 2 });
  assert.equal(limited.total, 4);
  assert.equal(limited.rows.length, 2);
  assert.equal(limited.rows[0].address, '203.0.113.20');
  assert.equal(limited.rows[0].isNew, true);
  assert.equal(limited.rows[1].day, localDay(day2));
  assert.equal(limited.rows[1].isNew, false);

  assert.equal(readNetLog('pc1', { q: 'fire' }).total, 3);
  assert.equal(readNetLog('pc1', { q: 'DB8' }).total, 1);
  assert.equal(readNetLog('pc1', { q: 'System' }).total, 1);
  assert.equal(readNetLog('pc1', { q: 'SERVICE' }).rows[0].app, '');
  assert.equal(readNetLog('pc1', { q: '%' }).total, 0); // instr(), not LIKE
  assert.equal(readNetLog('pc1', { dir: 'in' }).total, 1);
  assert.equal(readNetLog('pc1', { dir: 'out' }).total, 3);
  assert.equal(readNetLog('pc1', { onlyNew: true }).total, 3);

  // Prune works even while log is off; days = 2 keeps day2 + day3, days = 1 keeps only today (day3)
  saveCore('network', { enabled: false, days: 2 });
  assert.equal(pruneNetLog(day3), 2); // removes the two day1 rows
  assert.equal(readNetLog('pc1').total, 2);

  saveCore('network', { enabled: false, days: 1 });
  assert.equal(pruneNetLog(day3), 1); // removes day2, leaves only day3
  assert.deepEqual(readNetLog('pc1').rows.map((r) => r.day), [localDay(day3)]);

  // Clear deletes only the target PC
  assert.equal(clearNetLog('pc1'), 1);
  assert.equal(readNetLog('pc1').total, 0);
  assert.equal(readNetLog('pc2').total, 1);
});
