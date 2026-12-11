import test from 'node:test';
import assert from 'node:assert/strict';
import type { NetConnection, OpenPort } from '../apps/shared/network.ts';
import { bytes, speed } from '../apps/web/src/format.ts';
import { KIND_TEXT, REACH_TEXT, appLabel, groupByApp, mergePorts, topApps } from '../apps/web/src/pages/net.ts';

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
    downBps: 50,
    upBps: 10,
    ...overrides,
  };
}

test('appLabel, KIND_TEXT, REACH_TEXT, bytes and speed formatting', () => {
  assert.equal(appLabel(''), 'System service');
  assert.equal(appLabel('firefox'), 'firefox');
  assert.equal(KIND_TEXT['this-pc'], 'This PC');
  assert.equal(KIND_TEXT.lan, 'Home network');
  assert.equal(KIND_TEXT.tailnet, 'Tailnet');
  assert.equal(KIND_TEXT.internet, 'Internet');
  assert.equal(REACH_TEXT['this-pc'], 'This PC only');
  assert.equal(REACH_TEXT.tailnet, 'Tailnet');
  assert.equal(REACH_TEXT.network, 'Whole network');

  assert.equal(bytes(null), '–');
  assert.equal(speed(null), '–');
  assert.equal(bytes(0), '0 B');
  assert.equal(speed(0), '0 B/s');
  assert.equal(bytes(512), '512 B');
  assert.equal(bytes(2048), '2 KB');
  assert.equal(speed(2048), '2 KB/s');
  assert.equal(bytes(1.5 * 1024 * 1024), '1.5 MB');
  assert.equal(bytes(2.5 * 1024 ** 3), '2.5 GB');
  assert.equal(speed(2.5 * 1024 ** 3), '2.5 GB/s');
});

test('groupByApp merges addresses, handles UDP nulls vs mixed TCP+UDP, and sorts by bytes -> count -> name (not speed)', () => {
  const groups = groupByApp([
    // App 'curl': huge current speed, small total bytes (300) -> must NOT jump ahead of firefox (3500 bytes)
    conn({ id: '1', app: 'curl', address: '203.0.113.2', down: 200, up: 100, downBps: 9_000_000, upBps: 1_000_000 }),
    // App 'firefox': two connections to 203.0.113.10:443 (merged), one to 2001:db8::1:443, and one UDP (nulls ignored in sum)
    conn({ id: '2', app: 'firefox', address: '203.0.113.10', port: 443, down: 1000, up: 200, downBps: 10, upBps: 5 }),
    conn({ id: '3', app: 'firefox', address: '203.0.113.10', port: 443, down: 500, up: 300, downBps: 20, upBps: 15 }),
    conn({ id: '4', app: 'firefox', address: '2001:db8::1', port: 443, down: 1200, up: 300, downBps: 100, upBps: 0 }),
    conn({ id: '5', app: 'firefox', proto: 'udp', address: '203.0.113.10', port: 443, down: null, up: null, downBps: null, upBps: null }),
    // UDP-only apps: bytes and speeds stay null; sorted by count desc, then appLabel
    conn({ id: '6', app: '', proto: 'udp', address: '203.0.113.53', port: 53, down: null, up: null, downBps: null, upBps: null }),
    conn({ id: '7', app: 'avahi', proto: 'udp', address: '224.0.0.251', port: 5353, kind: 'lan', down: null, up: null, downBps: null, upBps: null }),
    conn({ id: '8', app: 'avahi', proto: 'udp', address: '224.0.0.251', port: 5353, kind: 'lan', down: null, up: null, downBps: null, upBps: null }),
  ]);

  assert.deepEqual(groups.map((g) => g.app), ['firefox', 'curl', 'avahi', '']);

  const ff = groups[0];
  assert.equal(ff.count, 4);
  assert.equal(ff.bytes, 3500);
  assert.equal(ff.downBps, 130);
  assert.equal(ff.upBps, 20);
  // Inside firefox: 203.0.113.10:443 tcp (2000 B) > 2001:db8::1:443 tcp (1500 B) > 203.0.113.10:443 udp (null)
  assert.deepEqual(ff.addresses, [
    { address: '203.0.113.10', port: 443, proto: 'tcp', kind: 'internet', count: 2, downBps: 30, upBps: 20, down: 1500, up: 500 },
    { address: '2001:db8::1', port: 443, proto: 'tcp', kind: 'internet', count: 1, downBps: 100, upBps: 0, down: 1200, up: 300 },
    { address: '203.0.113.10', port: 443, proto: 'udp', kind: 'internet', count: 1, downBps: null, upBps: null, down: null, up: null },
  ]);

  const avahi = groups[2];
  assert.equal(avahi.count, 2);
  assert.equal(avahi.bytes, null);
  assert.equal(avahi.downBps, null);
  assert.equal(avahi.upBps, null);
});

test('mergePorts merges TCP + UDP per app+port, keeps widest reach, and sorts reach -> port', () => {
  const ports: OpenPort[] = [
    { proto: 'tcp', port: 8300, app: 'node', address: '127.0.0.1', reach: 'this-pc' },
    { proto: 'tcp', port: 22, app: '', address: '127.0.0.1', reach: 'this-pc' },
    { proto: 'tcp', port: 22, app: '', address: '100.64.1.2', reach: 'tailnet' },
    { proto: 'udp', port: 53, app: '', address: '127.0.0.53', reach: 'this-pc' },
    { proto: 'tcp', port: 53, app: '', address: '127.0.0.53', reach: 'this-pc' },
    { proto: 'udp', port: 443, app: 'caddy', address: '*', reach: 'network' },
    { proto: 'tcp', port: 443, app: 'caddy', address: '127.0.0.1', reach: 'this-pc' },
    { proto: 'tcp', port: 80, app: 'caddy', address: '*', reach: 'network' },
  ];

  assert.deepEqual(mergePorts(ports), [
    { app: 'caddy', port: 80, protos: 'TCP', reach: 'network' },
    { app: 'caddy', port: 443, protos: 'TCP + UDP', reach: 'network' },
    { app: '', port: 22, protos: 'TCP', reach: 'tailnet' },
    { app: '', port: 53, protos: 'TCP + UDP', reach: 'this-pc' },
    { app: 'node', port: 8300, protos: 'TCP', reach: 'this-pc' },
  ]);
});

test('topApps: fastest first, then most bytes, connections inside this PC left out', () => {
  const list = [
    conn({ id: '1', app: 'idle-small', down: 10, up: 0, downBps: 0, upBps: 0 }),
    conn({ id: '2', app: 'idle-big', down: 9000, up: 0, downBps: 0, upBps: 0 }),
    conn({ id: '3', app: 'fast', down: 1, up: 1, downBps: 100, upBps: 5 }),
    conn({ id: '4', app: 'inside', kind: 'this-pc', address: '127.0.0.1', downBps: 9999 }),
    conn({ id: '5', app: 'call', proto: 'udp', down: null, up: null, downBps: null, upBps: null }),
  ];
  assert.deepEqual(topApps(list, 3).map((g) => g.app), ['fast', 'idle-big', 'idle-small']);
});
