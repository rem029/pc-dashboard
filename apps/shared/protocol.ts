// The contract between agent, core and browser. Types only (erased at run time).
//
// agent -> core:  { type: 'hello', agentId, payload: Hello }      once after connecting
//                 { type: 'samples', agentId, payload: Sample }   every second
//                 { type: 'terminal.data' | 'terminal.exit', agentId, payload: { sid, d? } }
//                 { id, ok: true, result } | { id, ok: false, error }   reply to a command
// core -> agent:  { type: <command>, id?, payload }               id set = a reply is expected
import type { Section, Values } from './settings.ts';
import type { SpecRow } from './specs.ts';

export const PROTOCOL_VERSION = 3;

// One reading of the whole PC. null = could not be read (missing sensor, no permission).
export type Sample = {
  ts: number;
  cpu: { usage: number | null; mhz: number | null; watts: number | null; temp: number | null };
  gpu: {
    usage: number | null; mhz: number | null; watts: number | null; edge: number | null; junction: number | null;
    vramUsedGb: number | null; vramTotalGb: number | null;
  } | null;
  mem: { usedGb: number; totalGb: number };
  fans: Record<string, number | null>;  // rpm by fan id ("nct6798-fan2", "gpu")
  nvme: Record<string, number | null>;  // °C by drive id ("nvme-samsung-ssd-980-1tb")
  fanCtl: Record<string, number>;       // fans this app drives -> current duty %
};

// What one agent module can do on this PC. reason/fix are shown in the UI when ok = false.
export type Availability = { ok: boolean; reason?: string; fix?: string };

export type ModuleInfo = { id: string; title: string; available: Availability; settings: Section | null };

export type Hello = {
  protocol: number;
  os: string;
  version: string;
  modules: ModuleInfo[];
  // Default names for ids found on this PC (the user can rename them in the UI).
  labels: { fans: Record<string, string>; nvme: Record<string, string> };
  specs?: SpecRow[];                // CPU, graphics card, motherboard, … (agents before 0.8 don't send it)
  settings: Record<string, Values>; // the module settings the agent runs with now (its cache)
};

// Every command a browser may send to an agent through core (POST /api/agents/:id/command).
// Terminal + settings.apply are sent by core itself, not by browsers.
export const BROWSER_COMMANDS = [
  'sensors.disks',
  'fans.state', 'fans.setConfig', 'fans.calibrate', 'fans.calibrateStop', 'fans.test',
  'processes.list', 'processes.end',
  'network.state',
  'stress.state', 'stress.start', 'stress.stop',
  'actions.list', 'actions.run',
  'update.info',
] as const;
export type BrowserCommand = (typeof BROWSER_COMMANDS)[number];
// Read-only commands: not written to the audit log.
export const QUIET_COMMANDS: readonly string[] = ['sensors.disks', 'fans.state', 'processes.list', 'network.state', 'network.total', 'stress.state', 'actions.list', 'update.info'];
// update.run is not here: core sends it itself (POST /api/updates/run), with the tag from its own release check.

// Remote video quality presets, picked per screen on each viewing device (bad network = pick a lower one).
// 'normal' uses the fps + bitrate from the PC's Remote settings; the others are fixed.
// scale = share of the screen's width/height that is sent (0.5 = a quarter of the pixels).
export const REMOTE_QUALITIES = ['high', 'normal', 'low', 'saver'] as const;
export type RemoteQuality = (typeof REMOTE_QUALITIES)[number];
export const REMOTE_PRESETS: Record<Exclude<RemoteQuality, 'normal'>, { fps: number; kbps: number; scale: number }> = {
  high: { fps: 60, kbps: 16000, scale: 1 },
  low: { fps: 30, kbps: 3000, scale: 0.75 },
  saver: { fps: 15, kbps: 1000, scale: 0.5 },
};
export function isRemoteQuality(v: unknown): v is RemoteQuality {
  return (REMOTE_QUALITIES as readonly unknown[]).includes(v);
}
