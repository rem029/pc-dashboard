// Payloads and results of the commands a browser sends to an agent (POST /api/agents/:id/command).
// Types only. The agent returns these, the web UI reads them, `npm run check` keeps both in step.
import type { Availability, BrowserCommand } from './protocol.ts';
import type { NetworkState } from './network.ts';
import type { StressRunInfo, StressState } from './stress.ts';
import type { UpdateInfo } from './updates.ts';

// ---------- fans ----------
export type Point = [number, number]; // [°C, %]
export type Fn = 'standard' | 'smooth';
export type Profile =
  | { name: string; type: 'fixed'; duty: number; fn: Fn }
  | { name: string; type: 'graph'; source: string; points: Point[]; fn: Fn }
  | { name: string; type: 'mix'; members: string[]; mix: 'max' | 'avg'; fn: Fn };
// manual = slider %, scale = map 0-100 % onto the spinning range, pump = never below the pump floor, no calibration
export type FanOpts = { manual?: number; scale?: boolean; pump?: boolean };
export type FanConfig = {
  profiles: Record<string, Profile>;
  assign: Record<string, string | null>; // fan id -> profile id | 'manual' | null
  fans: Record<string, FanOpts>;
  allow: Record<string, boolean>;        // fan id -> the user turned on "Allow control"
};
export type TestResult = { at: string; ok: boolean; rpmFull: number; rpmHalf: number; note?: string };
export type Calibration = { at: string; maxRpm: number; stopPct: number; startPct: number; points: [number, number][] }; // [%, rpm]

// One motherboard header the app may drive.
export type FanHeaderState = {
  id: string; label: string; header: string;
  controllable: boolean; profile: string | null; rpm: number | null; duty: number | null;
  floor: number; pump: boolean; calibration: Calibration | null;
  allowSwitch: boolean; writable: boolean; test: TestResult | null; canCalibrate: boolean;
  fix: string | null; // sudo command that gives write access (shown with a Copy button)
};
// The GPU fan: shown read-only with the reason.
export type GpuFanState = {
  id: 'gpu'; label: string; header: string; controllable: false; profile: null; rpm: number | null; duty: null; reason: string;
};
export type FanState = FanHeaderState | GpuFanState;

export type FansState = {                                   // fans.state, fans.setConfig, fans.calibrate, ...
  available: Availability;
  readOnly: boolean;                                        // AGENT_FANS_READONLY: nothing is written
  fans: FanState[];
  config: FanConfig;
  temps: Record<string, number | null>;                    // source id -> °C
  outputs: Record<string, number | null>;                  // profile id -> % it asks for now
  sources: Record<string, string>;                         // source id -> label
  hardFloor: number; pumpFloor: number;
  calibrating: { fan: string; kind: 'calibration' | 'test'; step: string; pct: number; rpm: number | null } | null;
  calError: { fan: string; message: string } | null;
};

// ---------- processes ----------
export type Proc = {
  pid: number; name: string; app: string; cmd: string; user: string;
  cpu: number;     // % of all threads (like Windows Task Manager)
  memMb: number; threads: number;
  mine: boolean;   // runs as the agent's user (only these can be ended)
  protected: boolean; // part of the desktop or this app: never ended
};
export type ProcessList = { ncpu: number; measuredOverSec: number; processes: Proc[] }; // processes.list

// ---------- actions ----------
export type ActionInfo = { name: string; label: string; confirm: boolean; warn: string | null }; // actions.list -> ActionInfo[]; warn = destructive

// ---------- disks ----------
export type DiskSpace = { id: string; mount: string; drive: string | null; usedGb: number; totalGb: number }; // sensors.disks

// Result type per command, for the UI's typed cmd() helper. AllCommands fails the type check if a
// command in BROWSER_COMMANDS has no result type here.
type AllCommands<T extends Record<BrowserCommand, unknown>> = T;
export type CommandResults = AllCommands<{
  'sensors.disks': DiskSpace[];
  'fans.state': FansState;
  'fans.setConfig': FansState;
  'fans.calibrate': FansState;
  'fans.calibrateStop': FansState;
  'fans.test': FansState;
  'processes.list': ProcessList;
  'processes.end': string;
  'network.state': NetworkState;
  'stress.state': StressState;
  'stress.start': StressRunInfo;
  'stress.stop': StressState;
  'actions.list': ActionInfo[];
  'actions.run': string;
  'update.info': UpdateInfo;
}>;
