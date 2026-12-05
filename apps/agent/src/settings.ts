// Module settings on the agent. Core owns them (set in the UI, validated there) and sends settings.apply;
// the agent keeps the last values in CACHE_FILE so it starts with them even when core is down.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { logger } from '../../shared/log.ts';
import { withDefaults, type Values } from '../../shared/settings.ts';
import type { AgentModule } from './modules/types.ts';

const log = logger('settings');
const DIR = `${process.env.HOME}/.config/pc-dashboard`;
const CACHE_FILE = `${DIR}/agent-settings.json`;

function loadCache(): Record<string, unknown> {
  try { return existsSync(CACHE_FILE) ? JSON.parse(readFileSync(CACHE_FILE, 'utf8')) : {}; }
  catch (e) { log.error(`bad ${CACHE_FILE}, using defaults`, e); return {}; }
}

let current: Record<string, Values> = {};

// Apply values to every module that has settings (missing/invalid keys -> defaults). Saves the cache.
export function applySettings(modules: AgentModule[], incoming: Record<string, unknown>, save = true) {
  for (const m of modules) {
    if (!m.settings) continue;
    const v = withDefaults(m.settings, incoming[m.id] ?? current[m.id]);
    current[m.id] = v;
    m.applySettings?.(v);
  }
  if (save) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify(current, null, 2));
  }
  log.info('applied', current);
}

export function loadCachedSettings(modules: AgentModule[]) {
  applySettings(modules, loadCache(), false);
}
export const currentSettings = () => current;
