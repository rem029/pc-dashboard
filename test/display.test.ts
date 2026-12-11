import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseMounts } from '../apps/agent/src/modules/sensors/disks-linux.ts';
import type { Sample } from '../apps/shared/protocol.ts';

const dbFile = join(tmpdir(), `pc-dashboard-test-display-${process.pid}.db`);
for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true });
process.env.DB_PATH = dbFile;

const { db } = await import('../apps/core/src/db.ts');
const { buildDisplay, display, displayInfo, displayKeyOk, newDisplayKey, removeDisplayKey } = await import('../apps/core/src/display.ts');
const { mcp, newMcpToken } = await import('../apps/core/src/mcp.ts');
const { api } = await import('../apps/core/src/routes.ts');

after(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true });
});

test('parseMounts: btrfs subvolumes, ostree shortest path, spaces, loop/zram and /boot+/efi', () => {
  const procMounts = [
    'proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0',
    '/dev/zram0 none swap defaults 0 0',
    '/dev/zram1 /tmp ext4 rw 0 0',
    '/dev/loop0 /var/lib/snapd/snap/core/1 squashfs ro 0 0',
    '/dev/loop1 /mnt/img ext4 ro 0 0',
    '/dev/nvme0n1p1 /boot/efi vfat rw 0 0',
    '/dev/nvme0n1p2 /boot ext4 rw 0 0',
    '/dev/nvme0n1p4 /efi vfat rw 0 0',
    '/dev/nvme0n1p3 /home btrfs rw,subvol=/home 0 0',
    '/dev/nvme0n1p3 / btrfs rw,subvol=/root 0 0',
    '/dev/nvme0n1p3 /var/log btrfs rw,subvol=/log 0 0',
    '/dev/sda1 /run/media/rem/My\\040USB\\040Drive exfat rw 0 0',
  ].join('\n');

  assert.deepEqual(parseMounts(procMounts), [
    { dev: '/dev/nvme0n1p3', mount: '/' },
    { dev: '/dev/sda1', mount: '/run/media/rem/My USB Drive' },
  ]);

  // Ostree / immutable Linux: '/' is composefs/overlay (not /dev), btrfs device repeats on /sysroot, /var, /var/home
  const ostreeMounts = [
    'composefs / overlay ro 0 0',
    '/dev/nvme0n1p3 /sysroot btrfs ro 0 0',
    '/dev/nvme0n1p3 /var btrfs rw 0 0',
    '/dev/nvme0n1p3 /var/home btrfs rw 0 0',
  ].join('\n');

  assert.deepEqual(parseMounts(ostreeMounts), [
    { dev: '/dev/nvme0n1p3', mount: '/var' },
  ]);
});

const sample: Sample = {
  ts: 1_700_000_000_000,
  cpu: { usage: 34.6, mhz: 4875.4, watts: 62.34, temp: 58.76 },
  gpu: {
    usage: 91.2, mhz: 2410.8, watts: 215.44, edge: 64.12, junction: 82.67,
    vramUsedGb: 10.24, vramTotalGb: 15.98,
  },
  mem: { usedGb: 14.36, totalGb: 31.22 },
  fans: { 'nct6798-fan1': 0, 'nct6798-fan2': 1124.6, gpu: 0 },
  nvme: { 'nvme-samsung-980': 41.24, 'nvme-wd-black': 37.89 },
  fanCtl: { 'nct6798-fan2': 45 },
};

test('buildDisplay: online reply rounds numbers, merges spec names, shows default fans and unmounted NVMe', () => {
  const out = buildDisplay({
    now: 1_700_000_000_500,
    pcs: ['desk', 'laptop'],
    pc: '',
    onlineIds: ['desk'],
    sample,
    specs: [
      { key: 'cpu', label: 'Processor', value: 'Intel Core i7-14700K' },
      { key: 'gpu', label: 'Graphics', value: 'AMD Radeon RX 9070' },
    ],
    specEdits: { values: { gpu: 'Sapphire RX 9070', 'nvme-samsung-980': 'Main SSD' }, extra: [] },
    labels: {
      fans: { 'nct6798-fan1': 'fan1', 'nct6798-fan2': 'fan2' },
      nvme: { 'nvme-samsung-980': 'Samsung SSD 980', 'nvme-wd-black': 'WD Black SN850X' },
    },
    fanPrefs: { shown: null, labels: { 'nct6798-fan2': 'Front intake' } },
    disks: [
      { id: 'nvme0n1p3', mount: '/', drive: 'nvme-samsung-980', usedGb: 210.44, totalGb: 931.51 },
      { id: 'sda1', mount: '/mnt/backup', drive: null, usedGb: 500.04, totalGb: 1863.02 },
    ],
    firing: [
      { ruleId: 'r1', agentId: 'desk', since: 10, title: 'CPU hot on desk', text: 'CPU temperature is 96 °C.' },
      { ruleId: 'r2', agentId: 'laptop', since: 20, title: 'PC offline on laptop', text: 'laptop has not reported.' },
    ],
  });

  assert.deepEqual(out, {
    v: 1,
    now: 1_700_000_000_500,
    pcs: ['desk', 'laptop'],
    pc: 'desk',
    online: true,
    ts: 1_700_000_000_000,
    cpu: { name: 'Intel Core i7-14700K', usage: 35, mhz: 4875, watts: 62.3, temp: 58.8 },
    gpu: {
      name: 'Sapphire RX 9070', usage: 91, mhz: 2411, watts: 215.4,
      temp: 64.1, hotspot: 82.7, vramUsedGb: 10.2, vramTotalGb: 16,
    },
    mem: { usedGb: 14.4, totalGb: 31.2 },
    fans: [
      { id: 'nct6798-fan2', name: 'Front intake', rpm: 1125 },
      { id: 'gpu', name: 'GPU fans', rpm: 0 },
    ],
    drives: [
      { id: 'nvme0n1p3', name: 'Main SSD', temp: 41.2, usedGb: 210.4, totalGb: 931.5 },
      { id: 'sda1', name: '/mnt/backup', temp: null, usedGb: 500, totalGb: 1863 },
      { id: 'nvme-wd-black', name: 'WD Black SN850X', temp: 37.9, usedGb: null, totalGb: null },
    ],
    alerts: [{ title: 'CPU hot on desk', text: 'CPU temperature is 96 °C.' }],
  });
});

test('buildDisplay: offline and unknown PC return null parts and empty lists while keeping alerts', () => {
  const firing = [
    { ruleId: 'off', agentId: 'laptop', since: 100, title: 'PC offline on laptop', text: 'laptop has not reported for 2 min.' },
  ];
  const off = buildDisplay({
    now: 500,
    pcs: ['desk', 'laptop'],
    pc: 'laptop',
    onlineIds: ['desk'],
    sample,
    firing,
  });
  assert.deepEqual(off, {
    v: 1, now: 500, pcs: ['desk', 'laptop'], pc: 'laptop', online: false, ts: null,
    cpu: null, gpu: null, mem: null, fans: [], drives: [],
    alerts: [{ title: 'PC offline on laptop', text: 'laptop has not reported for 2 min.' }],
  });

  const unknown = buildDisplay({ now: 500, pcs: ['desk'], pc: 'mystery', onlineIds: ['desk'], sample, firing });
  assert.equal(unknown.online, false);
  assert.equal(unknown.pc, 'mystery');
  assert.equal(unknown.cpu, null);
  assert.deepEqual(unknown.alerts, []);
});

test('buildDisplay: hidden fans follow ui.fans.shown', () => {
  const out = buildDisplay({
    now: 1,
    pcs: ['desk'],
    pc: 'desk',
    onlineIds: ['desk'],
    sample,
    fanPrefs: { shown: ['nct6798-fan1'], labels: { 'nct6798-fan1': 'Rear exhaust' } },
  });
  assert.deepEqual(out.fans, [{ id: 'nct6798-fan1', name: 'Rear exhaust', rpm: 0 }]);
});

test('buildDisplay: two file systems on one drive append mount paths, and no disk data keeps NVMe temps', () => {
  const split = buildDisplay({
    now: 1,
    pcs: ['desk'],
    pc: 'desk',
    onlineIds: ['desk'],
    sample: { ...sample, nvme: { 'nvme-samsung-980': 44.0 } },
    labels: { fans: {}, nvme: { 'nvme-samsung-980': 'Samsung 980' } },
    disks: [
      { id: 'nvme0n1p2', mount: '/', drive: 'nvme-samsung-980', usedGb: 35.2, totalGb: 100 },
      { id: 'nvme0n1p3', mount: '/home', drive: 'nvme-samsung-980', usedGb: 410.7, totalGb: 831.5 },
    ],
  });
  assert.deepEqual(split.drives, [
    { id: 'nvme0n1p2', name: 'Samsung 980 /', temp: 44, usedGb: 35.2, totalGb: 100 },
    { id: 'nvme0n1p3', name: 'Samsung 980 /home', temp: 44, usedGb: 410.7, totalGb: 831.5 },
  ]);

  const noDisks = buildDisplay({
    now: 1,
    pcs: ['desk'],
    pc: 'desk',
    onlineIds: ['desk'],
    sample,
    labels: { fans: {}, nvme: { 'nvme-samsung-980': 'Samsung 980', 'nvme-wd-black': 'WD Black' } },
    disks: null,
  });
  assert.deepEqual(noDisks.drives, [
    { id: 'nvme-samsung-980', name: 'Samsung 980', temp: 41.2, usedGb: null, totalGb: null },
    { id: 'nvme-wd-black', name: 'WD Black', temp: 37.9, usedGb: null, totalGb: null },
  ]);
});

function mockHttp(method: string, urlStr: string, headers: Record<string, string> = {}) {
  const req = { method, url: urlStr, headers } as unknown as IncomingMessage;
  let status = 200;
  const outHeaders: Record<string, string> = {};
  let body = '';
  let sent = false;
  const res = {
    get headersSent() { return sent; },
    setHeader(k: string, v: string) { outHeaders[k.toLowerCase()] = v; },
    writeHead(code: number, h?: Record<string, string>) {
      status = code;
      if (h) for (const [k, v] of Object.entries(h)) outHeaders[k.toLowerCase()] = v;
      return res;
    },
    end(chunk?: string) { body = chunk ?? ''; sent = true; return res; },
  } as unknown as ServerResponse;
  return { req, res, read: () => ({ status, headers: outHeaders, json: body ? JSON.parse(body) : null }) };
}

test('key check and HTTP handler: pcdw_ key isolation, Origin block, GET-only, and /api/display/key login guard', async () => {
  removeDisplayKey();
  assert.equal(displayInfo().enabled, false);
  assert.equal(displayKeyOk({ headers: {} } as IncomingMessage), false);

  const aiToken = newMcpToken();
  const widgetKey = newDisplayKey();
  assert.equal(widgetKey.startsWith('pcdw_'), true);
  assert.equal(displayInfo().enabled, true);

  // Right key passes; wrong key and AI key fail
  assert.equal(displayKeyOk({ headers: { authorization: `Bearer ${widgetKey}` } } as IncomingMessage), true);
  assert.equal(displayKeyOk({ headers: { authorization: 'Bearer pcdw_wrong' } } as IncomingMessage), false);
  assert.equal(displayKeyOk({ headers: { authorization: `Bearer ${aiToken}` } } as IncomingMessage), false);

  // Widget key must not open MCP or logged-in REST routes
  const mcpTry = mockHttp('POST', '/mcp', { authorization: `Bearer ${widgetKey}` });
  await mcp(mcpTry.req, mcpTry.res);
  assert.equal(mcpTry.read().status, 401);

  const keyRouteTry = mockHttp('GET', '/api/display/key', { authorization: `Bearer ${widgetKey}` });
  await api(keyRouteTry.req, keyRouteTry.res, new URL('http://x/api/display/key'));
  assert.equal(keyRouteTry.read().status, 401);

  // Browser Origin header = 403 even with a valid key
  const withOrigin = mockHttp('GET', '/api/display', { authorization: `Bearer ${widgetKey}`, origin: 'http://127.0.0.1:8300' });
  await display(withOrigin.req, withOrigin.res, new URL('http://x/api/display'));
  assert.equal(withOrigin.read().status, 403);

  // Non-GET = 405
  const postTry = mockHttp('POST', '/api/display', { authorization: `Bearer ${widgetKey}` });
  await display(postTry.req, postTry.res, new URL('http://x/api/display'));
  assert.equal(postTry.read().status, 405);

  // Wrong/missing key = 401 JSON { error }
  const badKey = mockHttp('GET', '/api/display', { authorization: `Bearer ${aiToken}` });
  await display(badKey.req, badKey.res, new URL('http://x/api/display'));
  assert.equal(badKey.read().status, 401);
  assert.equal(typeof badKey.read().json?.error, 'string');

  // Valid GET without Origin = 200 JSON with cache-control: no-store
  const okGet = mockHttp('GET', '/api/display', { authorization: `Bearer ${widgetKey}` });
  await display(okGet.req, okGet.res, new URL('http://x/api/display'));
  const okOut = okGet.read();
  assert.equal(okOut.status, 200);
  assert.equal(okOut.headers['cache-control'], 'no-store');
  assert.equal(okOut.json.v, 1);
  assert.equal(typeof displayInfo().lastUsed, 'number');

  // Removing the key disables access immediately
  removeDisplayKey();
  assert.equal(displayInfo().enabled, false);
  assert.equal(displayKeyOk({ headers: { authorization: `Bearer ${widgetKey}` } } as IncomingMessage), false);
});
