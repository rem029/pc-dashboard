// Fail-safe: before we first drive a header, its original pwm*_enable + pwm are saved to STATE_FILE.
// They are restored when the fan is unassigned, on exit/crash, on a write error, and at the next start if a
// stale file is left (e.g. after a power cut the file is gone with /run, and the BIOS starts in its own mode).
// Read-only mode (AGENT_FANS_READONLY) never touches the file: another agent on this PC may own it.
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { logger } from '../../../../shared/log.ts';
import { header, readEnable, readPwm, writeEnable, writePwm, writable, READ_ONLY } from './headers-linux.ts';

const log = logger('fans');
const STATE_FILE = `${process.env.XDG_RUNTIME_DIR ?? '/tmp'}/pc-dashboard-fans.json`;
type Saved = Record<string, { enable: string; pwm: string }>;

function readSaved(): Saved {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {}; }
  catch (e) { log.error(`bad ${STATE_FILE}, ignoring it`, e); return {}; }
}
function writeSaved(s: Saved) {
  if (Object.keys(s).length) writeFileSync(STATE_FILE, JSON.stringify(s));
  else if (existsSync(STATE_FILE)) unlinkSync(STATE_FILE);
}

export const isTakenOver = (fan: string) => fan in readSaved();

// Switch a header to manual mode. Returns its current duty % (to start smoothing from).
export function takeOver(fan: string): number | null {
  const h = header(fan);
  if (!h) throw new Error(`${fan}: no such header`);
  if (READ_ONLY) return null;
  const saved = readSaved();
  if (saved[fan]) return null;
  if (!writable(h)) throw new Error(`${fan}: no write access (udev rule)`);
  saved[fan] = { enable: readEnable(h), pwm: String(readPwm(h)) };
  writeSaved(saved); // saved BEFORE the first write
  writeEnable(h, 1); // 1 = manual
  log.info(`took over ${fan}`, saved[fan]);
  return Number(saved[fan].pwm) / 2.55;
}

export function giveBack(fan: string, why: string) {
  if (READ_ONLY) return;
  const saved = readSaved();
  const s = saved[fan];
  if (!s) return;
  const h = header(fan);
  try {
    if (!h) throw new Error('header is gone');
    writeEnable(h, s.enable);
    if (s.enable === '1') writePwm(h, Number(s.pwm));
  } catch (e) {
    log.error(`restore ${fan} failed`, e);
  }
  delete saved[fan];
  writeSaved(saved);
  log.info(`gave back ${fan} (${why})`, s);
}

export function giveBackAll(why: string) {
  for (const fan of Object.keys(readSaved())) giveBack(fan, why);
}

// Ids in the state file from before phase 3 ("fan2") -> new ids ("nct6798-fan2").
export function migrateStateIds(map: (old: string) => string) {
  if (READ_ONLY) return;
  const saved = readSaved();
  const next = Object.fromEntries(Object.entries(saved).map(([k, v]) => [map(k), v]));
  if (JSON.stringify(next) !== JSON.stringify(saved)) writeSaved(next);
}
