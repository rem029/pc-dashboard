// Read-only JSON reply for the KDE Plasma desktop widget (GET /api/display).
export type DisplayCpu = {
  name: string | null;
  usage: number | null;
  mhz: number | null;
  watts: number | null;
  temp: number | null;
};

export type DisplayGpu = {
  name: string | null;
  usage: number | null;
  mhz: number | null;
  watts: number | null;
  temp: number | null;
  hotspot: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
};

export type DisplayMem = {
  usedGb: number | null;
  totalGb: number | null;
};

export type DisplayFan = {
  id: string;
  name: string;
  rpm: number | null;
};

export type DisplayDrive = {
  id: string;
  name: string;
  temp: number | null;
  usedGb: number | null;
  totalGb: number | null;
};

export type DisplayAlert = {
  title: string;
  text: string;
};

export type DisplayReply = {
  v: 1;
  now: number;
  pcs: string[];
  pc: string | null;
  online: boolean;
  ts: number | null;
  cpu: DisplayCpu | null;
  gpu: DisplayGpu | null;
  mem: DisplayMem | null;
  fans: DisplayFan[];
  drives: DisplayDrive[];
  alerts: DisplayAlert[];
  net?: { downBps: number; upBps: number } | null; // total speed of all network cards; missing/null = unknown (older agent)
};
