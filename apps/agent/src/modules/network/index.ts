// Network module: active connections, open ports, and live speeds. Linux code in linux.ts.
import { spawnSync } from 'node:child_process';
import { platform } from 'node:os';
import type { Availability } from '../../../../shared/protocol.ts';
import type { AgentModule } from '../types.ts';
import { readNetTotal, readNetwork } from './linux.ts';

function checkAvailable(): Availability {
  if (platform() !== 'linux') return { ok: false, reason: `not built for ${platform()} yet` };
  if (spawnSync('ss', ['-V'], { timeout: 2000 }).status !== 0) {
    return {
      ok: false,
      reason: 'the ss program (iproute2) is missing on this PC',
      fix: 'sudo dnf install iproute  # Debian/Ubuntu: sudo apt install iproute2',
    };
  }
  return { ok: true };
}

const availability = checkAvailable();

export const network: AgentModule = {
  id: 'network',
  title: 'Network',
  available: () => availability,
  commands: {
    'network.state': () => readNetwork(),
    'network.total': () => readNetTotal(),
  },
};
