// Processes module (task manager): list with CPU % / memory, end a process. Linux code in linux.ts.
import { platform } from 'node:os';
import type { AgentModule } from '../types.ts';
import { listProcesses, endProcess } from './linux.ts';

const supported = platform() === 'linux';

export const processes: AgentModule = {
  id: 'processes',
  title: 'Processes',
  available: () => (supported ? { ok: true } : { ok: false, reason: `not built for ${platform()} yet` }),
  commands: {
    'processes.list': () => listProcesses(),
    'processes.end': (p) => endProcess(Number(p.pid), !!p.force),
  },
};
