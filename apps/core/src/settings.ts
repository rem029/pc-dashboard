// Settings store (SQLite table settings: key -> JSON).
//   core:<section>             core services (schemas below)
//   agent:<agentId>:<section>  agent modules (schema comes from the agent's hello)
//   ui.<name>                  display choices shared by all devices (fan names, hidden actions); any JSON
//   auth.*                     password hash; never sent to the browser
import { db } from './db.ts';
import { withDefaults, validateSection, type Section, type Values } from '../../shared/settings.ts';

export const CORE_SECTIONS: Section[] = [
  {
    id: 'auth', title: 'Login', fields: [
      { key: 'sessionHours', label: 'Stay logged in for', type: 'int', min: 1, max: 720, unit: 'hours', default: 12 },
    ],
  },
  {
    id: 'history', title: 'History', help: 'Every second is kept for the first period; after that one average per minute.', fields: [
      { key: 'rawHours', label: 'Keep every second for', type: 'int', min: 1, max: 168, unit: 'hours', default: 24 },
      { key: 'rollupDays', label: 'Keep minute averages for', type: 'int', min: 1, max: 365, unit: 'days', default: 30 },
    ],
  },
  {
    id: 'terminal', title: 'Terminal', fields: [
      { key: 'enabled', label: 'Terminal on', help: 'Off = nobody can open a shell from the browser.', type: 'bool', default: true },
      { key: 'maxSessions', label: 'Open sessions at most', type: 'int', min: 1, max: 10, default: 4 },
      { key: 'lockMinutes', label: 'Ask the password again after no typing for', help: '0 = never. Shells keep running while locked.', type: 'int', min: 0, max: 240, unit: 'minutes', default: 15 },
    ],
  },
  {
    id: 'processes', title: 'Processes', fields: [
      { key: 'refreshSec', label: 'Refresh every', type: 'int', min: 1, max: 30, unit: 's', default: 2 },
    ],
  },
  {
    id: 'alerts', title: 'Alerts: quiet hours',
    help: 'During quiet hours alerts are only logged and shown in open pages: no notifications, no emails. Rules marked "Ignore quiet hours" still come through. Times are the clock of the PC this dashboard runs on.',
    fields: [
      { key: 'quietOn', label: 'Quiet hours on', type: 'bool', default: false },
      { key: 'quietFrom', label: 'From', type: 'time', default: '23:00' },
      { key: 'quietTo', label: 'To', help: 'Earlier than From = until the next morning.', type: 'time', default: '07:00' },
      { key: 'quietDays', label: 'Days', help: 'A night counts for the day it starts on.', type: 'days', default: 'Mon,Tue,Wed,Thu,Fri,Sat,Sun' },
    ],
  },
];

const get = db.prepare('SELECT value FROM settings WHERE key = ?');
const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

export function getJSON(key: string, fallback: unknown = null): any {
  const row = get.get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : fallback;
}
export const setJSON = (key: string, value: unknown) => put.run(key, JSON.stringify(value));

const coreSection = (id: string) => {
  const s = CORE_SECTIONS.find((x) => x.id === id);
  if (!s) throw new Error(`no settings section ${id}`);
  return s;
};

// Current values of a core section (defaults for anything not saved).
export function core(id: 'auth' | 'history' | 'terminal' | 'processes' | 'alerts'): Values {
  return withDefaults(coreSection(id), getJSON(`core:${id}`));
}
export function saveCore(id: string, update: unknown): Values {
  const s = coreSection(id);
  const v = validateSection(s, withDefaults(s, getJSON(`core:${id}`)), update);
  setJSON(`core:${id}`, v);
  return v;
}

export const agentValues = (agentId: string, s: Section): Values => withDefaults(s, getJSON(`agent:${agentId}:${s.id}`));
export function saveAgent(agentId: string, s: Section, update: unknown): Values {
  const v = validateSection(s, agentValues(agentId, s), update);
  setJSON(`agent:${agentId}:${s.id}`, v);
  return v;
}
export const hasAgentValues = (agentId: string, id: string) => getJSON(`agent:${agentId}:${id}`) !== null;
