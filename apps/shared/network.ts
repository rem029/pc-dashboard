// Network page + network log: who talks to whom. Look only, nothing is ever blocked.
// The agent measures (modules/network), core keeps the optional log (netlog.ts), the web UI shows both.
export type NetProto = 'tcp' | 'udp';
export type NetDir = 'in' | 'out';                                  // in = the local port is one this PC listens on
export type NetKind = 'this-pc' | 'lan' | 'tailnet' | 'internet';   // where the other side is

export type NetConnection = {
  id: string;              // the kernel's socket cookie: same id = same connection
  proto: NetProto;
  app: string;             // '' = system service, its name can't be read without root
  pid: number | null;
  dir: NetDir;
  address: string;         // the other side
  port: number;            // out: the port over there; in: our own port they connected to
  kind: NetKind;
  down: number | null;     // bytes since the connection opened; null = UDP, the system doesn't count it
  up: number | null;
  downBps: number | null;  // bytes per second since the previous measurement
  upBps: number | null;
};

export type OpenPort = {
  proto: NetProto; port: number;
  app: string;             // '' = system service
  address: string;         // address it listens on ('*' = every address)
  reach: 'this-pc' | 'tailnet' | 'network'; // who can connect (a firewall may still block it)
};

// network.total: only the total speed of all physical network cards (cheap: /proc/net/dev, no ss). For the desktop widget.
export type NetTotal = { downBps: number; upBps: number };

export type NetworkState = {                  // network.state
  ts: number;
  measuredOverSec: number;                    // 0 = first measurement, no speeds yet
  total: { downBps: number; upBps: number };  // all physical network cards together, TCP + UDP
  connections: NetConnection[];
  ports: OpenPort[];
};

// One row per PC + day + app + address + port + direction.
export type NetLogRow = {
  id: number; day: string;                    // YYYY-MM-DD, clock of the dashboard PC
  app: string; proto: NetProto; dir: NetDir; address: string; port: number; kind: NetKind;
  first: number; last: number;                // ms
  times: number;                              // connections opened
  down: number | null; up: number | null;     // bytes, null = UDP
  isNew: boolean;                             // first time this app used this address (within the days kept)
};
export type NetLogReply = { enabled: boolean; days: number; rows: NetLogRow[]; total: number }; // total = rows that match, rows = newest `limit`
