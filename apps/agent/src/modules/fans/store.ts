// Fan files in ~/.config/pc-dashboard (kept on the agent, so fans keep their curve when core is down):
//   agent-fans.json       profiles + assignments + per-fan options + allow switches
//   agent-fans-cal.json   calibration results     agent-fans-test.json   "Test control" results
// migrate() converts files from before phase 3 (ids "fan2" on the nct6798) to header ids ("nct6798-fan2").
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { logger } from '../../../../shared/log.ts';
import { DEFAULT_CONFIG, validateConfig, type FanConfig, type Calibration, type TestResult, type ValidateCtx } from './engine.ts';
import { HEADERS, READ_ONLY } from './headers-linux.ts';
import { migrateStateIds } from './failsafe.ts';

const log = logger('fans');
const DIR = `${process.env.HOME}/.config/pc-dashboard`;
const CONFIG_FILE = `${DIR}/agent-fans.json`;
const CAL_FILE = `${DIR}/agent-fans-cal.json`;
const TEST_FILE = `${DIR}/agent-fans-test.json`;

function load(file: string): any {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; }
  catch (e) { log.error(`bad ${file}, ignoring it`, e); return null; }
}
function save(file: string, data: unknown) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2));
}

export const loadCalibration = (): Record<string, Calibration> => load(CAL_FILE) ?? {};
export const loadTests = (): Record<string, TestResult> => load(TEST_FILE) ?? {};
export const saveCalibration = (c: Record<string, Calibration>) => save(CAL_FILE, c);
export const saveTests = (t: Record<string, TestResult>) => save(TEST_FILE, t);
export const saveConfig = (c: FanConfig) => save(CONFIG_FILE, c);

export function loadConfig(ctx: ValidateCtx): FanConfig {
  const raw = load(CONFIG_FILE);
  if (!raw) return structuredClone(DEFAULT_CONFIG);
  try { return validateConfig(raw, { ...ctx, sources: null }); }
  catch (e) {
    log.error(`${CONFIG_FILE} is not valid, using defaults (fans go back to BIOS control)`, e);
    return structuredClone(DEFAULT_CONFIG);
  }
}

// ---------- one-time migration from phase 2 ----------
const OLD_ID = /^fan\d+$/;
function renameKeys(o: Record<string, unknown> | undefined, map: (k: string) => string) {
  return Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [map(k), v]));
}

export function migrate() {
  if (READ_ONLY) return; // test runs must not rewrite the real files
  const sio = HEADERS.find((h) => h.chip === 'nct6798'); // phase 2 only knew the nct6798
  const cfg = load(CONFIG_FILE);
  const hasOld = (o: any) => o && Object.keys(o).some((k) => OLD_ID.test(k));
  if (!sio || !(hasOld(cfg?.assign) || hasOld(load(CAL_FILE)) || hasOld(load(TEST_FILE)))) return;
  const chipId = sio.id.split('-')[0];
  const map = (k: string) => (OLD_ID.test(k) ? `${chipId}-${k}` : k);
  const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  for (const f of [CONFIG_FILE, CAL_FILE, TEST_FILE]) if (existsSync(f)) copyFileSync(f, `${f}.bak-${stamp}`);

  const tests = renameKeys(load(TEST_FILE) ?? {}, map) as Record<string, TestResult>;
  if (cfg) {
    // Phase 2 rules, kept: fan2 + fan4 were always allowed (their curve control was tested on the real fans
    // 2026-12-06), fan6 is the AIO header (maybe the pump) -> pump flag.
    const allow = renameKeys(cfg.allow, map) as Record<string, boolean>;
    const fans = renameKeys(cfg.fans, map) as Record<string, any>;
    for (const old of ['fan2', 'fan4']) {
      const id = map(old);
      allow[id] = true;
      tests[id] ??= { at: '2026-12-06T00:00:00.000Z', ok: true, rpmFull: 0, rpmHalf: 0, note: 'curve control tested by hand (phase 2)' };
    }
    (fans[map('fan6')] ??= {}).pump = true;
    save(CONFIG_FILE, { ...cfg, assign: renameKeys(cfg.assign, map), fans, allow });
  }
  save(TEST_FILE, tests);
  const cal = load(CAL_FILE);
  if (cal) save(CAL_FILE, renameKeys(cal, map));
  migrateStateIds(map);
  log.info(`migrated fan files to header ids (${chipId}-fanN), backups *.bak-${stamp}`);
}
