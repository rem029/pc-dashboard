import test from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, parseNetDev, parseSs } from '../apps/agent/src/modules/network/parse.ts';

test('kindOf classifies loopback, own addresses, tailnet, lan and internet with exact CIDR edges', () => {
  const own = new Set(['192.168.1.10', '100.64.5.5', '203.0.113.99']);

  // this-pc: loopback + ownAddresses
  assert.equal(kindOf('127.0.0.1', own), 'this-pc');
  assert.equal(kindOf('127.0.0.53', own), 'this-pc');
  assert.equal(kindOf('::1', own), 'this-pc');
  assert.equal(kindOf('192.168.1.10', own), 'this-pc');
  assert.equal(kindOf('100.64.5.5', own), 'this-pc');
  assert.equal(kindOf('203.0.113.99', own), 'this-pc');

  // tailnet 100.64.0.0/10 edges + IPv6 fd7a:115c:a1e0::/48
  assert.equal(kindOf('100.63.255.255', own), 'internet');
  assert.equal(kindOf('100.64.0.1', own), 'tailnet');
  assert.equal(kindOf('100.127.255.254', own), 'tailnet');
  assert.equal(kindOf('100.128.0.1', own), 'internet');
  assert.equal(kindOf('fd7a:115c:a1e0::1', own), 'tailnet');
  assert.equal(kindOf('fd7a:115c:a1e1::1', own), 'lan'); // outside /48, falls into fc00::/7

  // lan 172.16.0.0/12 edges + other private, link-local and multicast ranges
  assert.equal(kindOf('172.15.255.255', own), 'internet');
  assert.equal(kindOf('172.16.0.1', own), 'lan');
  assert.equal(kindOf('172.31.255.254', own), 'lan');
  assert.equal(kindOf('172.32.0.1', own), 'internet');
  assert.equal(kindOf('10.1.2.3', own), 'lan');
  assert.equal(kindOf('192.168.1.1', own), 'lan');
  assert.equal(kindOf('169.254.10.20', own), 'lan');
  assert.equal(kindOf('224.0.0.251', own), 'lan');
  assert.equal(kindOf('239.255.255.250', own), 'lan');
  assert.equal(kindOf('255.255.255.255', own), 'lan');
  assert.equal(kindOf('fe80::1', own), 'lan');
  assert.equal(kindOf('febf::1', own), 'lan');
  assert.equal(kindOf('fec0::1', own), 'internet');
  assert.equal(kindOf('fc00::1', own), 'lan');
  assert.equal(kindOf('fd12:3456::1', own), 'lan');
  assert.equal(kindOf('ff02::fb', own), 'lan');

  // internet documentation ranges
  assert.equal(kindOf('203.0.113.10', own), 'internet');
  assert.equal(kindOf('2001:db8::42', own), 'internet');
});

test('parseSs parses addresses, users/wineserver, counters, directions and UDP rules', () => {
  const own = new Set(['192.168.1.10', '100.64.1.2']);
  const ss = [
    // Outgoing IPv6 TCP with anchored bytes_* (must ignore foo_bytes_sent / notsent_bytes_received)
    'tcp ESTAB 0 0 [2001:db8::10]:51000 [2001:db8::20]:443 users:(("firefox",pid=101,fd=12)) ino:11 sk:a1 cgroup:/u foo_bytes_sent:9999 notsent_bytes_received:8888 bytes_sent:250 bytes_received:1500',
    // Incoming TCP via dual-stack [::]:80 listener and IPv4-mapped local address; no users -> pid null; no bytes_* -> 0
    'tcp ESTAB 0 0 [::ffff:192.168.1.10]:80 [::ffff:203.0.113.5]:60123 ino:12 sk:b2 cgroup:/system.slice',
    // Local port 8300 matches 127.0.0.1:8300 listener ONLY when local address matches
    'tcp ESTAB 0 0 127.0.0.1:8300 127.0.0.1:54000 users:(("node",pid=202,fd=20)) ino:13 sk:c3 bytes_sent:80 bytes_received:40',
    'tcp ESTAB 0 0 192.168.1.10:8300 203.0.113.8:443 users:(("curl",pid=203,fd=3)) ino:14 sk:c4 bytes_sent:10 bytes_received:20',
    // Wineserver skipped when another entry exists (regardless of order), kept when alone
    'tcp ESTAB 0 0 192.168.1.10:52001 203.0.113.30:443 users:(("wineserver",pid=300,fd=9),("game.exe",pid=301,fd=15)) ino:15 sk:d1 bytes_sent:1 bytes_received:2',
    'tcp ESTAB 0 0 192.168.1.10:52002 203.0.113.31:443 users:(("game.exe",pid=301,fd=16),("wineserver",pid=300,fd=10)) ino:16 sk:d2 bytes_sent:3 bytes_received:4',
    'tcp ESTAB 0 0 192.168.1.10:52003 203.0.113.32:443 users:(("wineserver",pid=300,fd=11)) ino:17 sk:d3',
    // UDP ESTAB: always dir='out', port=peer, counters=null even if local port 5353 is open
    'udp ESTAB 0 0 192.168.1.10:5353 203.0.113.53:53 users:(("dig",pid=404,fd=5)) ino:18 sk:e1 bytes_sent:99 bytes_received:99',
    // Non-ESTAB TCP states and unbound UDP sockets are skipped
    'tcp TIME-WAIT 0 0 192.168.1.10:55555 203.0.113.1:443 ino:0 sk:f1',
    'udp UNCONN 0 0 0.0.0.0:* 0.0.0.0:* users:(("app",pid=500,fd=4)) ino:19 sk:f2',
    // Listeners placed after ESTAB lines to prove order does not matter
    'tcp LISTEN 0 128 [::]:80 [::]:* ino:20 sk:10',
    'tcp LISTEN 0 128 127.0.0.1:8300 0.0.0.0:* users:(("node",pid=202,fd=18)) ino:21 sk:11',
    'udp UNCONN 0 0 *:5353 *:* users:(("avahi",pid=600,fd=6)) ino:22 sk:12',
  ].join('\n');

  const { connections } = parseSs(ss, own);
  assert.equal(connections.length, 8);

  const [v6Out, v4In, loIn, samePortOut, wine1, wine2, wineOnly, udpOut] = connections;
  assert.deepEqual(v6Out, {
    id: 'a1', proto: 'tcp', app: '', pid: 101, dir: 'out',
    address: '2001:db8::20', port: 443, kind: 'internet', down: 1500, up: 250,
  });
  assert.equal('downBps' in v6Out, false);

  assert.deepEqual(v4In, {
    id: 'b2', proto: 'tcp', app: '', pid: null, dir: 'in',
    address: '203.0.113.5', port: 80, kind: 'internet', down: 0, up: 0,
  });

  assert.equal(loIn.dir, 'in');
  assert.equal(loIn.port, 8300);
  assert.equal(loIn.kind, 'this-pc');

  assert.equal(samePortOut.dir, 'out');
  assert.equal(samePortOut.port, 443);

  assert.equal(wine1.pid, 301);
  assert.equal(wine2.pid, 301);
  assert.equal(wineOnly.pid, 300);

  assert.deepEqual(udpOut, {
    id: 'e1', proto: 'udp', app: '', pid: 404, dir: 'out',
    address: '203.0.113.53', port: 53, kind: 'internet', down: null, up: null,
  });
});

test('parseSs strips %scope, merges IPv4/IPv6 port twins, checks tailnet reach before ownAddresses, and sorts by port', () => {
  const own = new Set(['192.168.1.10', '100.64.1.2', 'fd7a:115c:a1e0::2']);
  const ss = [
    // Unsorted on purpose; IPv4 + IPv6 twins on 8300 (loopback) and 443 (wildcard)
    'tcp LISTEN 0 128 [::1]%lo:8300 [::]:* users:(("node",pid=202,fd=18)) ino:1 sk:1',
    'tcp LISTEN 0 128 127.0.0.1:8300 0.0.0.0:* users:(("node",pid=202,fd=19)) ino:2 sk:2',
    'tcp LISTEN 0 128 0.0.0.0:443 0.0.0.0:* users:(("caddy",pid=700,fd=4)) ino:3 sk:3',
    'tcp LISTEN 0 128 [::]:443 [::]:* users:(("caddy",pid=700,fd=5)) ino:4 sk:4',
    // Own LAN IP -> reach 'network' (not 'this-pc')
    'tcp LISTEN 0 128 192.168.1.10:8080 0.0.0.0:* users:(("python",pid=800,fd=3)) ino:5 sk:5',
    // Own tailnet IPs (IPv4 + IPv6 twin) -> reach 'tailnet' (not 'this-pc') and merged
    'tcp LISTEN 0 128 100.64.1.2:22 0.0.0.0:* ino:6 sk:6',
    'tcp LISTEN 0 128 [fd7a:115c:a1e0::2]:22 [::]:* ino:7 sk:7',
    // %scope on loopback DNS + IPv6 link-local %scope on mDNS
    'udp UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:* ino:8 sk:8',
    'udp UNCONN 0 0 [fe80::1%eno1]:5353 [::]:* users:(("avahi",pid=600,fd=7)) ino:9 sk:9',
  ].join('\n');

  const { ports } = parseSs(ss, own);
  assert.deepEqual(ports, [
    { proto: 'tcp', port: 22, app: '', pid: null, address: '100.64.1.2', reach: 'tailnet' },
    { proto: 'udp', port: 53, app: '', pid: null, address: '127.0.0.53', reach: 'this-pc' },
    { proto: 'tcp', port: 443, app: '', pid: 700, address: '*', reach: 'network' },
    { proto: 'udp', port: 5353, app: '', pid: 600, address: 'fe80::1', reach: 'network' },
    { proto: 'tcp', port: 8080, app: '', pid: 800, address: '192.168.1.10', reach: 'network' },
    { proto: 'tcp', port: 8300, app: '', pid: 202, address: '127.0.0.1', reach: 'this-pc' },
  ]);
});

test('parseNetDev sums only physical interfaces and handles no space after the colon', () => {
  const dev = [
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
    '    lo: 9999999    100    0    0    0     0          0         0  9999999    100    0    0    0     0       0          0',
    '  eno1:1000         10    0    0    0     0          0         0      400      5    0    0    0     0       0          0',
    ' wlan0:   2500      25    0    0    0     0          0         0      600      8    0    0    0     0       0          0',
    'tailscale0: 50000   50    0    0    0     0          0         0    50000     50    0    0    0     0       0          0',
  ].join('\n');

  assert.deepEqual(parseNetDev(dev, new Set(['eno1', 'wlan0'])), { rx: 3500, tx: 1000 });
  assert.deepEqual(parseNetDev(dev, new Set()), { rx: 0, tx: 0 });
});
