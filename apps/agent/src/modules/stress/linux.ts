// Linux helpers and stress-ng runner for the stress test module.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { platform, tmpdir, totalmem } from 'node:os';
import { createInterface } from 'node:readline';
import { logger } from '../../../../shared/log.ts';
import type { Availability } from '../../../../shared/protocol.ts';
import type { StressKind } from '../../../../shared/stress.ts';
import { num, read } from '../../hwmon.ts';

const log = logger('stress');
const THROTTLE_PATH = '/sys/devices/system/cpu/cpu0/thermal_throttle/package_throttle_count';
const STRESS_FIX = 'sudo dnf install stress-ng  # Debian/Ubuntu: sudo apt install stress-ng · Bazzite: brew install stress-ng';

export function checkAvailable(): Availability {
  if (platform() !== 'linux') return { ok: false, reason: `not built for ${platform()} yet` };
  if (spawnSync('stress-ng', ['--version'], { timeout: 2000 }).status !== 0) {
    return { ok: false, reason: 'stress-ng is not installed on this PC', fix: STRESS_FIX };
  }
  if (spawnSync('systemd-run', ['--version'], { timeout: 2000 }).status !== 0) {
    return { ok: false, reason: 'systemd-run is missing on this PC' };
  }
  if (spawnSync('setpriv', ['--version'], { timeout: 2000 }).status !== 0) {
    return { ok: false, reason: 'setpriv (util-linux) is missing on this PC' };
  }
  return { ok: true };
}

export function memAvailableGb(): number {
  const m = read('/proc/meminfo')?.match(/^MemAvailable:\s+(\d+)/m);
  return m ? Math.round((Number(m[1]) / (1024 * 1024)) * 100) / 100 : 0;
}

export function memTotalGb(): number {
  const m = read('/proc/meminfo')?.match(/^MemTotal:\s+(\d+)/m);
  return m ? Math.round((Number(m[1]) / (1024 * 1024)) * 100) / 100 : Math.round((totalmem() / 1024 ** 3) * 100) / 100;
}

export function readThrottleCount(): number | null {
  return num(THROTTLE_PATH);
}

export function gameRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('pgrep', ['-f', 'SteamLaunch AppId='], { timeout: 2000 }, (err) => {
      resolve(!err);
    });
  });
}

export function stressArgs(kind: StressKind, seconds: number, memGb: number): string[] {
  const out: string[] = [];
  if (kind === 'cpu' || kind === 'both') {
    out.push('--cpu', '0', '--cpu-method', 'all');
  }
  if (kind === 'memory' || kind === 'both') {
    const mb = Math.max(1, Math.round(memGb * 1024));
    out.push('--vm', '4', '--vm-bytes', `${mb}M`, '--vm-keep');
  }
  out.push('--verify', '--timeout', `${seconds}s`, '--temp-path', tmpdir());
  return out;
}

export function memoryToUse(availableGb: number, totalGb: number): number | null {
  const use = Math.round((availableGb - Math.max(4, totalGb * 0.15)) * 100) / 100;
  return use < 1 ? null : use;
}

export type ToolExit = {
  code: number | null;
  signal: NodeJS.Signals | null;
  errors: string[];
  tail: string;
};

export type ToolHandle = {
  stop(): void;
  kill(): void;
};

export function cleanStressError(line: string): string {
  return line.replace(/^stress-ng:\s*\w+:\s*\[\d+\]\s*/i, '').trim();
}

// Only "stress-ng: fail: [pid] ..." lines. Its normal summary also prints "info: [pid] failed: 0".
export const isStressError = (line: string) => /^stress-ng:\s*fail:/i.test(line.trim());

function killGroup(pid: number | undefined, sig: NodeJS.Signals) {
  if (!pid) return;
  try {
    process.kill(-pid, sig);
  } catch (e: any) {
    if (e?.code !== 'ESRCH') log.warn(`kill ${sig} -${pid} failed`, e);
  }
}

export function startTool(
  kind: StressKind,
  seconds: number,
  memGb: number,
  onEnd: (res: ToolExit) => void,
): ToolHandle {
  const memProps = kind === 'memory' || kind === 'both'
    ? ['-p', `MemoryMax=${Math.round((memGb * 1.1 + 1) * 1024)}M`, '-p', 'MemorySwapMax=0']
    : [];

  // Run stress-ng in its own transient systemd user scope so systemd-oomd or MemoryMax never kills
  // the agent itself (which drives the fans). setpriv --pdeathsig TERM ensures the child group dies
  // immediately if the agent crashes or exits.
  const args = [
    '--pdeathsig', 'TERM',
    'systemd-run', '--user', '--scope', '--quiet', '--collect',
    '-p', 'CPUWeight=10',
    '-p', `RuntimeMaxSec=${seconds + 30}`,
    ...memProps,
    'nice', '-n', '19',
    'stress-ng', ...stressArgs(kind, seconds, memGb),
  ];

  const proc = spawn('setpriv', args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const errors: string[] = [];
  let tail = '';
  let linesSeen = 0;
  let ended = false;
  let killTimer: NodeJS.Timeout | null = null;

  const onLine = (raw: string) => {
    const line = raw.trim();
    if (!line || linesSeen >= 5000) return;
    linesSeen++;
    tail = cleanStressError(line).slice(0, 300);
    if (errors.length < 20 && isStressError(line)) {
      const cleaned = cleanStressError(line);
      if (cleaned) errors.push(cleaned);
    }
  };

  if (proc.stdout) createInterface({ input: proc.stdout }).on('line', onLine);
  if (proc.stderr) createInterface({ input: proc.stderr }).on('line', onLine);

  const finish = (code: number | null, signal: NodeJS.Signals | null, fallbackTail = '') => {
    if (ended) return;
    ended = true;
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
    onEnd({ code, signal, errors, tail: tail || fallbackTail });
  };

  proc.on('error', (err) => finish(null, null, err.message));
  proc.on('close', (code, signal) => finish(code, signal));

  return {
    stop() {
      if (ended) return;
      killGroup(proc.pid, 'SIGTERM');
      if (!killTimer) {
        killTimer = setTimeout(() => {
          if (!ended) killGroup(proc.pid, 'SIGKILL');
        }, 3000);
        killTimer.unref();
      }
    },
    kill() {
      if (!ended) killGroup(proc.pid, 'SIGKILL');
    },
  };
}
