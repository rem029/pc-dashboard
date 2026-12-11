// Actions module: buttons for lock, sleep, reboot, volume, TV on/off. OS-specific list in linux.ts.
import { platform } from 'node:os';
import type { Section, Values } from '../../../../shared/settings.ts';
import { defaults } from '../../../../shared/settings.ts';
import type { AgentModule } from '../types.ts';
import { listActions, runAction } from './linux.ts';

const SETTINGS: Section = {
  id: 'actions', title: 'TV screen',
  fields: [
    { key: 'tvOutput', label: 'TV screen name (for TV on/off)', help: 'The output name from "kscreen-doctor -o", e.g. HDMI-A-2. Empty = no TV buttons.', type: 'string', maxLength: 40, default: '' },
  ],
};
let settings: Values = defaults(SETTINGS);
const supported = platform() === 'linux';
const tv = () => String(settings.tvOutput).replace(/[^\w.-]/g, '');

export const actions: AgentModule = {
  id: 'actions',
  title: 'Actions',
  available: () => (supported ? { ok: true } : { ok: false, reason: `not built for ${platform()} yet` }),
  settings: SETTINGS,
  applySettings: (v) => { settings = v; },
  commands: {
    'actions.list': () => listActions(tv()),
    'actions.run': (p) => runAction(String(p.name), tv()),
  },
};
