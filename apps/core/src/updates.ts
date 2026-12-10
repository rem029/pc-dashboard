// Release check: asks GitHub for the releases of REPO every 6 h (and on "Check now"), keeps the newest one on
// the channel set in Settings → Updates (stable = plain vX.Y.Z only, beta = pre-releases too).
// Nothing is installed from here: the user presses Update per PC, and that PC's agent runs install.sh.
// Browsers get { type: 'updates', available } (red dot on Settings).
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../../shared/log.ts';
import { REPO, TAG_RE, compareVersions, type Release, type UpdatesReply } from '../../shared/updates.ts';
import { core } from './settings.ts';
import { ROOT, DB_PATH } from './env.ts';
import { db } from './db.ts';
import { toBrowsers } from './agents.ts';

const log = logger('updates');
const EVERY_MS = 6 * 3600e3;
export const CORE_VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

let releases: Release[] = [];         // every release from the last check, newest first
let checkedAt: number | null = null;
let error: string | null = null;

const channel = () => (core('updates').channel === 'beta' ? 'beta' : 'stable');

export function latest(): Release | null {
  const list = releases.filter((r) => channel() === 'beta' || !r.prerelease);
  return list.sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;
}

// Newer than core's own version = the red dot (agents are compared on the page).
// A copy of the database before every update or going back, so an older version can never cost the data.
// One file, replaced each time (VACUUM INTO = consistent copy while the dashboard runs, ~1 s for 60 MB).
export const BACKUP = `${DB_PATH}.before-update`;
export function backupDb() {
  rmSync(BACKUP, { force: true });
  db.exec(`VACUUM INTO '${BACKUP.replaceAll("'", "''")}'`);
  log.info(`database copied to ${BACKUP}`);
}

export const available = () => { const l = latest(); return !!l && compareVersions(l.version, CORE_VERSION) > 0; };

export function updatesReply(): UpdatesReply {
  return { coreVersion: CORE_VERSION, backupPath: BACKUP, channel: channel(), checkOn: !!core('updates').check, checkedAt, error, latest: latest() };
}

export async function check(): Promise<UpdatesReply> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'pc-dashboard' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}${res.status === 403 ? ' (too many checks from this network, try again in an hour)' : ''}`);
    const list = (await res.json()) as any[];
    releases = list
      .filter((r) => !r.draft && typeof r.tag_name === 'string' && TAG_RE.test(r.tag_name))
      .map((r) => ({
        tag: r.tag_name, version: r.tag_name.slice(1), date: r.published_at ?? '', notes: String(r.body ?? '').slice(0, 5000),
        prerelease: !!r.prerelease, url: String(r.html_url ?? ''),
      }));
    checkedAt = Date.now();
    error = null;
    const l = latest();
    log.info(`checked: newest ${channel()} release ${l?.tag ?? 'none'}, running ${CORE_VERSION}`);
  } catch (e: any) {
    error = e.name === 'TimeoutError' ? 'GitHub did not answer in 15 s' : e.message;
    log.warn('check failed', error);
  }
  toBrowsers({ type: 'updates', available: available() });
  return updatesReply();
}

// Called when the Updates settings are saved: channel change = new answer without asking GitHub again.
export const settingsChanged = () => toBrowsers({ type: 'updates', available: available() });

export function startUpdateChecks() {
  const tick = () => { if (core('updates').check) check(); };
  setTimeout(tick, 60e3);           // a minute after start: don't slow down the start
  setInterval(tick, EVERY_MS);
}
