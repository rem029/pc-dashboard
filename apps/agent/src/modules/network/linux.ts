// Live network state on Linux: runs `ss` (never a shell), reads `/proc/net/dev` for physical cards,
// fills app names once per PID, and computes bytes/s from the previous reading.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';
import type { NetConnection, NetTotal, NetworkState, OpenPort } from '../../../../shared/network.ts';
import { appOf } from '../processes/linux.ts';
import { parseNetDev, parseSs } from './parse.ts';

const run = promisify(execFile);

type Prev = {
  at: number;
  rx: number;
  tx: number;
  conns: Map<string, { down: number; up: number }>;
  state: NetworkState;
};

let prev: Prev | null = null;
let inflight: Promise<NetworkState> | null = null;

function physicalInterfaces(): Set<string> {
  const out = new Set<string>();
  try {
    for (const name of readdirSync('/sys/class/net')) {
      if (existsSync(`/sys/class/net/${name}/device`)) out.add(name);
    }
  } catch {}
  return out;
}

function ownAddresses(): Set<string> {
  const out = new Set<string>();
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      out.add(i.address.replace(/%.*$/, '').replace(/^::ffff:/i, '').toLowerCase());
    }
  }
  return out;
}

async function measure(): Promise<NetworkState> {
  const { stdout } = await run('ss', ['-tunaOHeip'], { maxBuffer: 8 * 1024 * 1024, timeout: 5000 });
  const now = performance.now();
  const ts = Date.now();
  let devText = '';
  try { devText = readFileSync('/proc/net/dev', 'utf8'); } catch {}

  const { rx, tx } = parseNetDev(devText, physicalInterfaces());
  const parsed = parseSs(stdout, ownAddresses());
  const dt = prev ? (now - prev.at) / 1000 : 0;

  const apps = new Map<number, string>();
  const nameOf = (pid: number | null): string => {
    if (pid === null) return '';
    let name = apps.get(pid);
    if (name === undefined) {
      name = appOf(pid);
      apps.set(pid, name);
    }
    return name;
  };

  const nextConns = new Map<string, { down: number; up: number }>();
  const connections: NetConnection[] = parsed.connections.map((c) => {
    let downBps: number | null = null;
    let upBps: number | null = null;
    if (c.proto === 'tcp' && c.down !== null && c.up !== null) {
      nextConns.set(c.id, { down: c.down, up: c.up });
      const before = dt > 0 ? prev?.conns.get(c.id) : undefined;
      downBps = before ? Math.max(0, Math.round((c.down - before.down) / dt)) : 0;
      upBps = before ? Math.max(0, Math.round((c.up - before.up) / dt)) : 0;
    }
    return { ...c, app: nameOf(c.pid), downBps, upBps };
  });

  const ports: OpenPort[] = parsed.ports.map((p) => ({
    proto: p.proto,
    port: p.port,
    app: nameOf(p.pid),
    address: p.address,
    reach: p.reach,
  }));

  const total = prev && dt > 0
    ? {
        downBps: Math.max(0, Math.round((rx - prev.rx) / dt)),
        upBps: Math.max(0, Math.round((tx - prev.tx) / dt)),
      }
    : { downBps: 0, upBps: 0 };

  const state: NetworkState = {
    ts,
    measuredOverSec: Math.round(dt * 10) / 10,
    total,
    connections,
    ports,
  };
  prev = { at: now, rx, tx, conns: nextConns, state };
  return state;
}

export function readNetwork(): Promise<NetworkState> {
  if (inflight) return inflight;
  if (prev && performance.now() - prev.at < 500) return Promise.resolve(prev.state);
  inflight = measure().finally(() => { inflight = null; });
  return inflight;
}

// Total speed only (desktop widget, asked every second): reads /proc/net/dev, keeps its own previous reading.
let prevTotal: { at: number; rx: number; tx: number } | null = null;

export function readNetTotal(): NetTotal {
  const now = performance.now();
  const { rx, tx } = parseNetDev(readFileSync('/proc/net/dev', 'utf8'), physicalInterfaces());
  const dt = prevTotal ? (now - prevTotal.at) / 1000 : 0;
  const out = prevTotal && dt > 0
    ? { downBps: Math.max(0, Math.round((rx - prevTotal.rx) / dt)), upBps: Math.max(0, Math.round((tx - prevTotal.tx) / dt)) }
    : { downBps: 0, upBps: 0 };
  prevTotal = { at: now, rx, tx };
  return out;
}
