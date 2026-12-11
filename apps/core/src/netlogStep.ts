// Pure delta step for the network log: compares live connections with the previous look (by socket cookie id)
// so bytes and connection counts are never double-counted. No I/O.
import type { NetConnection, NetDir, NetKind, NetProto } from '../../shared/network.ts';

export type ByteCount = { down: number; up: number };

export type LogEntry = {
  app: string;
  proto: NetProto;
  dir: NetDir;
  address: string;
  port: number;
  kind: NetKind;
  times: number;
  down: number | null;
  up: number | null;
};

export function step(
  prev: Map<string, ByteCount> | null,
  connections: NetConnection[],
): { next: Map<string, ByteCount>; entries: LogEntry[] } {
  const next = new Map<string, ByteCount>();
  const merged = new Map<string, LogEntry>();

  for (const c of connections) {
    if (c.kind === 'this-pc') continue;
    const curDown = c.down ?? 0;
    const curUp = c.up ?? 0;
    next.set(c.id, { down: curDown, up: curUp });

    let addTimes = 0;
    let addDown: number | null = null;
    let addUp: number | null = null;

    if (prev === null) {
      // First look after start / enabling: baseline only, those bytes may already be in the log.
      if (c.proto !== 'udp') {
        addDown = 0;
        addUp = 0;
      }
    } else {
      const before = prev.get(c.id);
      if (!before) {
        addTimes = 1;
        if (c.proto !== 'udp') {
          addDown = curDown;
          addUp = curUp;
        }
      } else if (c.proto !== 'udp') {
        addDown = curDown < before.down ? curDown : curDown - before.down;
        addUp = curUp < before.up ? curUp : curUp - before.up;
      }
    }

    const key = `${c.proto}\0${c.dir}\0${c.port}\0${c.address}\0${c.app}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        app: c.app,
        proto: c.proto,
        dir: c.dir,
        address: c.address,
        port: c.port,
        kind: c.kind,
        times: addTimes,
        down: c.proto === 'udp' ? null : addDown,
        up: c.proto === 'udp' ? null : addUp,
      });
    } else {
      existing.times += addTimes;
      if (c.proto !== 'udp') {
        existing.down = (existing.down ?? 0) + (addDown ?? 0);
        existing.up = (existing.up ?? 0) + (addUp ?? 0);
      }
    }
  }

  return { next, entries: [...merged.values()] };
}
