// Sensors module: reads the PC every second (main.ts calls readSample) and its specs once.
// OS-specific code = one SensorReader per platform (types.ts).
import { platform } from 'node:os';
import type { AgentModule } from '../types.ts';
import type { SensorReader } from './types.ts';
import * as linux from './linux.ts';
import { readDisks } from './disks-linux.ts';
import { readSpecs } from './specs-linux.ts';

const READERS: Partial<Record<NodeJS.Platform, SensorReader>> = {
  linux: { ...linux, readSpecs, readDisks },
};

// Platform without a reader: every value is empty, the rest of the agent keeps working.
const none: SensorReader = {
  readSample: () => ({
    ts: Date.now(), cpu: { usage: null, mhz: null, watts: null, temp: null }, gpu: null,
    mem: { usedGb: 0, totalGb: 0 }, fans: {}, nvme: {},
  }),
  sensorLabels: () => ({ fans: {}, nvme: {} }),
  readSpecs: () => [],
  readDisks: async () => [],
};

export const reader = READERS[platform()] ?? none;

export const sensors: AgentModule = {
  id: 'sensors',
  title: 'Sensors',
  available: () => (reader !== none ? { ok: true } : { ok: false, reason: `not built for ${platform()} yet (Windows comes in phase 8)` }),
  commands: {
    'sensors.disks': () => reader.readDisks(),
  },
};
