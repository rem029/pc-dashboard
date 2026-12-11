// Pure helpers for the Network page: labels, grouping connections by app + address, and merging open ports.
import type { NetConnection, NetKind, NetProto, OpenPort } from '../../../shared/network.ts';

export const appLabel = (app: string): string => app || 'System service';

export const KIND_TEXT: Record<NetKind, string> = {
  'this-pc': 'This PC',
  lan: 'Home network',
  tailnet: 'Tailnet',
  internet: 'Internet',
};

export const REACH_TEXT: Record<OpenPort['reach'], string> = {
  'this-pc': 'This PC only',
  tailnet: 'Tailnet',
  network: 'Whole network',
};

export type AddressGroup = {
  address: string;
  port: number;
  proto: NetProto;
  kind: NetKind;
  count: number;
  downBps: number | null;
  upBps: number | null;
  down: number | null;
  up: number | null;
};

export type AppGroup = {
  app: string;
  count: number;
  downBps: number | null;
  upBps: number | null;
  bytes: number | null;
  addresses: AddressGroup[];
};

const addNull = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : a + b;

// Groups connections by app, merging equal address + port + proto inside each app.
// Sorted by total bytes since opened (never by live speed, so rows don't jump on refresh).
export function groupByApp(connections: NetConnection[]): AppGroup[] {
  const byApp = new Map<string, { group: AppGroup; addrs: Map<string, AddressGroup> }>();

  for (const c of connections) {
    let entry = byApp.get(c.app);
    if (!entry) {
      entry = {
        group: { app: c.app, count: 0, downBps: null, upBps: null, bytes: null, addresses: [] },
        addrs: new Map(),
      };
      byApp.set(c.app, entry);
    }
    const g = entry.group;
    g.count += 1;
    g.downBps = addNull(g.downBps, c.downBps);
    g.upBps = addNull(g.upBps, c.upBps);
    g.bytes = addNull(g.bytes, addNull(c.down, c.up));

    const addrKey = `${c.proto}\0${c.port}\0${c.address}`;
    const existing = entry.addrs.get(addrKey);
    if (!existing) {
      entry.addrs.set(addrKey, {
        address: c.address,
        port: c.port,
        proto: c.proto,
        kind: c.kind,
        count: 1,
        downBps: c.downBps,
        upBps: c.upBps,
        down: c.down,
        up: c.up,
      });
    } else {
      existing.count += 1;
      existing.downBps = addNull(existing.downBps, c.downBps);
      existing.upBps = addNull(existing.upBps, c.upBps);
      existing.down = addNull(existing.down, c.down);
      existing.up = addNull(existing.up, c.up);
    }
  }

  const out: AppGroup[] = [];
  for (const { group, addrs } of byApp.values()) {
    group.addresses = [...addrs.values()].sort((a, b) => {
      const aBytes = addNull(a.down, a.up) ?? -1;
      const bBytes = addNull(b.down, b.up) ?? -1;
      return (
        bBytes - aBytes ||
        b.count - a.count ||
        a.address.localeCompare(b.address) ||
        a.port - b.port ||
        a.proto.localeCompare(b.proto)
      );
    });
    out.push(group);
  }

  return out.sort((a, b) =>
    (b.bytes ?? -1) - (a.bytes ?? -1) ||
    b.count - a.count ||
    appLabel(a.app).localeCompare(appLabel(b.app)),
  );
}

// The apps using the network most right now, in + out together, connections inside this PC left out.
// By live speed; equal speeds (often 0) keep the groupByApp order: most bytes first.
export function topApps(connections: NetConnection[], n: number): AppGroup[] {
  const now = (g: AppGroup) => (g.downBps ?? 0) + (g.upBps ?? 0);
  return groupByApp(connections.filter((c) => c.kind !== 'this-pc')).sort((a, b) => now(b) - now(a)).slice(0, n);
}

export type MergedPort = {
  app: string;
  port: number;
  protos: 'TCP' | 'UDP' | 'TCP + UDP';
  reach: OpenPort['reach'];
};

const REACH_RANK: Record<OpenPort['reach'], number> = {
  network: 0,
  tailnet: 1,
  'this-pc': 2,
};

// One row per app + port, keeping the widest reach (network > tailnet > this-pc).
export function mergePorts(ports: OpenPort[]): MergedPort[] {
  const map = new Map<string, { app: string; port: number; tcp: boolean; udp: boolean; reach: OpenPort['reach'] }>();
  for (const p of ports) {
    const key = `${p.port}\0${p.app}`;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { app: p.app, port: p.port, tcp: p.proto === 'tcp', udp: p.proto === 'udp', reach: p.reach });
    } else {
      if (p.proto === 'tcp') cur.tcp = true;
      if (p.proto === 'udp') cur.udp = true;
      if (REACH_RANK[p.reach] < REACH_RANK[cur.reach]) cur.reach = p.reach;
    }
  }
  return [...map.values()]
    .map((m): MergedPort => ({
      app: m.app,
      port: m.port,
      protos: m.tcp && m.udp ? 'TCP + UDP' : m.tcp ? 'TCP' : 'UDP',
      reach: m.reach,
    }))
    .sort((a, b) =>
      REACH_RANK[a.reach] - REACH_RANK[b.reach] ||
      a.port - b.port ||
      appLabel(a.app).localeCompare(appLabel(b.app)),
    );
}
