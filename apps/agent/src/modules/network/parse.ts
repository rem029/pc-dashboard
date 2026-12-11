// Pure parsers for `ss -tunaOHeip` and `/proc/net/dev`. No I/O so every rule is unit-tested.
import type { NetConnection, NetDir, NetKind, NetProto, OpenPort } from '../../../../shared/network.ts';

export type ParsedConnection = Omit<NetConnection, 'downBps' | 'upBps'>;
export type ParsedPort = OpenPort & { pid: number | null };

const SENT_RE = /(?:^|\s)bytes_sent:(\d+)(?=\s|$)/;
const RECV_RE = /(?:^|\s)bytes_received:(\d+)(?=\s|$)/;
const SK_RE = /(?:^|\s)sk:(\S+)/;
const USERS_RE = /(?:^|\s)users:\((\(.*?\))\)(?=\s|$)/;

function cleanHost(raw: string): string {
  let h = raw.replace(/%[^[\]]*/g, '');
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  h = h.toLowerCase().replace(/^::ffff:/, '');
  if (h === '0.0.0.0' || h === '::' || h === '*') return '*';
  return h;
}

function parseAddr(raw: string): { address: string; port: number } | null {
  const colon = raw.lastIndexOf(':');
  if (colon < 0) return null;
  const portStr = raw.slice(colon + 1);
  const port = /^\d+$/.test(portStr) ? Number(portStr) : 0;
  return { address: cleanHost(raw.slice(0, colon)), port };
}

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

function parseIpv6(ip: string): number[] | null {
  if (!ip.includes(':')) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const side = (s: string) => (s === '' ? [] : s.split(':'));
  const left = side(halves[0]);
  const right = halves.length === 2 ? side(halves[1]) : [];
  const tail = halves.length === 2 ? right : left;
  if (tail.at(-1)?.includes('.')) {
    const v4 = parseIpv4(tail.pop()!);
    if (!v4) return null;
    tail.push(((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16));
  }
  const missing = 8 - (left.length + right.length);
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const full = [...left, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...right];
  if (full.length !== 8) return null;
  const out: number[] = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

function isLoopback(v4: [number, number, number, number] | null, v6: number[] | null): boolean {
  if (v4) return v4[0] === 127;
  if (v6) return v6[0] === 0 && v6[1] === 0 && v6[2] === 0 && v6[3] === 0 && v6[4] === 0 && v6[5] === 0 && v6[6] === 0 && v6[7] === 1;
  return false;
}

function isTailnet(v4: [number, number, number, number] | null, v6: number[] | null): boolean {
  if (v4) return v4[0] === 100 && v4[1] >= 64 && v4[1] <= 127;
  if (v6) return v6[0] === 0xfd7a && v6[1] === 0x115c && v6[2] === 0xa1e0;
  return false;
}

function isLan(v4: [number, number, number, number] | null, v6: number[] | null): boolean {
  if (v4) {
    const [a, b, c, d] = v4;
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a >= 224 && a <= 239) ||
      (a === 255 && b === 255 && c === 255 && d === 255)
    );
  }
  if (v6) {
    return (v6[0] & 0xffc0) === 0xfe80 || (v6[0] & 0xfe00) === 0xfc00 || (v6[0] & 0xff00) === 0xff00;
  }
  return false;
}

export function kindOf(address: string, ownAddresses: Set<string>): NetKind {
  const ip = cleanHost(address);
  const v4 = parseIpv4(ip);
  const v6 = v4 ? null : parseIpv6(ip);
  if (isLoopback(v4, v6) || ownAddresses.has(ip) || ownAddresses.has(address)) return 'this-pc';
  if (isTailnet(v4, v6)) return 'tailnet';
  if (isLan(v4, v6)) return 'lan';
  return 'internet';
}

// Tailnet is checked before ownAddresses (our own tailnet IP = tailnet; our own LAN IP = network).
function reachOf(address: string): OpenPort['reach'] {
  if (address === '*') return 'network';
  const v4 = parseIpv4(address);
  const v6 = v4 ? null : parseIpv6(address);
  if (isLoopback(v4, v6)) return 'this-pc';
  if (isTailnet(v4, v6)) return 'tailnet';
  return 'network';
}

function parsePid(rest: string): number | null {
  const u = rest.match(USERS_RE);
  if (!u) return null;
  const entries: { name: string; pid: number }[] = [];
  for (const m of u[1].matchAll(/\("([^"]*)",pid=(\d+)/g)) {
    entries.push({ name: m[1], pid: Number(m[2]) });
  }
  const pick = entries.find((e) => e.name !== 'wineserver') ?? entries[0];
  return pick ? pick.pid : null;
}

export function parseSs(text: string, ownAddresses: Set<string>): { connections: ParsedConnection[]; ports: ParsedPort[] } {
  const tcpListeners: { address: string; port: number }[] = [];
  const portMap = new Map<string, ParsedPort>();
  const estab: {
    id: string;
    proto: NetProto;
    pid: number | null;
    local: { address: string; port: number };
    peer: { address: string; port: number };
    down: number | null;
    up: number | null;
  }[] = [];

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^(\S+)\s+(\S+)\s+\S+\s+\S+\s+(\S+)\s+(\S+)(?:\s+(.*))?$/);
    if (!m) continue;
    const [, protoRaw, state, localRaw, peerRaw, rest = ''] = m;
    if (protoRaw !== 'tcp' && protoRaw !== 'udp') continue;
    const proto: NetProto = protoRaw;

    if ((proto === 'tcp' && state === 'LISTEN') || (proto === 'udp' && state === 'UNCONN')) {
      const local = parseAddr(localRaw);
      if (!local || local.port <= 0) continue;
      if (proto === 'tcp') tcpListeners.push(local);
      const pid = parsePid(rest);
      const reach = reachOf(local.address);
      const key = `${proto}:${local.port}:${pid ?? ''}:${reach}`;
      const existing = portMap.get(key);
      if (!existing) {
        portMap.set(key, { proto, port: local.port, app: '', pid, address: local.address, reach });
      } else if (local.address === '*' || (existing.address !== '*' && existing.address.includes(':') && !local.address.includes(':'))) {
        existing.address = local.address;
      }
      continue;
    }

    if (state === 'ESTAB') {
      const local = parseAddr(localRaw);
      const peer = parseAddr(peerRaw);
      if (!local || !peer || local.port <= 0 || peer.port <= 0) continue;
      const pid = parsePid(rest);
      const id = rest.match(SK_RE)?.[1] ?? `${proto}:${localRaw}-${peerRaw}`;
      const down = proto === 'tcp' ? Number(rest.match(RECV_RE)?.[1] ?? 0) : null;
      const up = proto === 'tcp' ? Number(rest.match(SENT_RE)?.[1] ?? 0) : null;
      estab.push({ id, proto, pid, local, peer, down, up });
    }
  }

  const connections: ParsedConnection[] = estab.map((c) => {
    const incoming = c.proto === 'tcp' && tcpListeners.some((l) => l.port === c.local.port && (l.address === '*' || l.address === c.local.address));
    const dir: NetDir = incoming ? 'in' : 'out';
    const port = dir === 'in' ? c.local.port : c.peer.port;
    const address = c.peer.address;
    return {
      id: c.id,
      proto: c.proto,
      app: '',
      pid: c.pid,
      dir,
      address,
      port,
      kind: kindOf(address, ownAddresses),
      down: c.down,
      up: c.up,
    };
  });

  const ports = [...portMap.values()].sort((a, b) => a.port - b.port);
  return { connections, ports };
}

export function parseNetDev(text: string, physical: Set<string>): { rx: number; tx: number } {
  let rx = 0;
  let tx = 0;
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    if (!physical.has(name)) continue;
    const cols = line.slice(colon + 1).trim().split(/\s+/);
    if (cols.length < 9) continue;
    rx += Number(cols[0]) || 0;
    tx += Number(cols[8]) || 0;
  }
  return { rx, tx };
}
