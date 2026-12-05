// Sensors module: reads the PC every second (main.ts calls readSample). OS-specific code in linux.ts.
import { platform } from 'node:os';
import type { AgentModule } from '../types.ts';
import * as linux from './linux.ts';

const supported = platform() === 'linux';
export const readSample = linux.readSample;
export const sensorLabels = linux.sensorLabels;

export const sensors: AgentModule = {
  id: 'sensors',
  title: 'Sensors',
  available: () => (supported ? { ok: true } : { ok: false, reason: `not built for ${platform()} yet (Windows comes in phase 8)` }),
  commands: {},
};
