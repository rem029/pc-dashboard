// Update module: installs a newer release on this PC when the user presses Update (Settings → Updates).
// Downloads that release's install.sh and runs it as its own systemd user unit (pc-dashboard-update), so it
// keeps going while it restarts core + this agent. The installer checks the tarball's sha256 and keeps env + DB.
// Only for installs made by install.sh (~/.local/share/pc-dashboard/app); anything else gets the command to run.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from '../../../../shared/log.ts';
import { REPO, TAG_RE, type UpdateInfo, type UpdateStarted } from '../../../../shared/updates.ts';
import type { AgentModule } from '../types.ts';

const log = logger('update');
const run = promisify(execFile);
const UNIT = 'pc-dashboard-update';
const HOME = homedir();
const APP = join(HOME, '.local/share/pc-dashboard/app');
// Node gives the real path of this file, but HOME can go through a symlink (Fedora atomic / Bazzite:
// /home -> /var/home), so compare real paths on both sides.
const APP_REAL = existsSync(APP) ? realpathSync(APP) : APP;
const HERE = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url)).replace(/\/$/, '');
const INSTALL_LINE = `curl -fsSL https://github.com/${REPO}/releases/latest/download/install.sh | bash`;

async function info(): Promise<UpdateInfo> {
  if (platform() !== 'linux') return { ok: false, mode: null, reason: `Updating from the browser is not built for ${platform()} yet.` };
  if (!HERE.startsWith(APP_REAL + '/')) {
    return { ok: false, mode: null, reason: `This agent runs from ${ROOT}, not from an install made by install.sh. Update that copy yourself.`, fix: `cd ${ROOT} && git pull && npm ci` };
  }
  try { await run('systemd-run', ['--version']); } catch {
    return { ok: false, mode: null, reason: 'systemd-run is missing on this PC, so the update can\'t run in the background. Run the installer in a terminal instead.', fix: INSTALL_LINE };
  }
  const mode = existsSync(join(HOME, '.config/systemd/user/pc-dashboard-core.service')) ? 'all' : 'agent';
  return { ok: true, mode };
}

async function start(tag: unknown): Promise<UpdateStarted> {
  if (typeof tag !== 'string' || !TAG_RE.test(tag)) throw new Error(`not a release tag: ${String(tag)}`);
  const i = await info();
  if (!i.ok) throw new Error(i.reason);
  const url = `https://github.com/${REPO}/releases/download/${tag}/install.sh`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`downloading install.sh for ${tag} failed: HTTP ${res.status}`);
  const script = await res.text();
  if (!script.startsWith('#!')) throw new Error(`install.sh for ${tag} is not a script`);
  const dir = join(HOME, '.cache/pc-dashboard');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `install-${tag}.sh`);
  writeFileSync(file, script, { mode: 0o700 });

  const args = [
    '--user', '--unit', UNIT, '--collect', '--quiet',
    // the node this agent runs with (nvm paths are not in systemd's PATH)
    `--setenv=PATH=${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`,
    `--setenv=PCD_VERSION=${tag}`,
    'bash', file, ...(i.mode === 'agent' ? ['--agent-only'] : []),
  ];
  try { await run('systemd-run', args); } catch (e: any) {
    const msg = String(e.stderr || e.message);
    throw new Error(/already (exists|loaded)/i.test(msg) ? 'an update is already running on this PC' : `starting the update failed: ${msg.trim()}`);
  }
  log.info(`update to ${tag} started (unit ${UNIT}, ${i.mode === 'all' ? 'core + agent' : 'agent only'})`);
  return { unit: UNIT, log: `journalctl --user -u ${UNIT} -n 50 --no-pager` };
}

export const update: AgentModule = {
  id: 'update',
  title: 'Updates',
  available: () => ({ ok: true }),   // details (dev copy, no systemd-run) come from update.info, shown in Settings → Updates
  commands: {
    'update.info': () => info(),
    'update.run': (p) => start(p?.tag),
  },
};
