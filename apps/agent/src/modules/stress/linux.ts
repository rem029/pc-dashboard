// Linux helpers and stress-ng / GStreamer GPU runner for the stress test module.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { platform, tmpdir, totalmem } from 'node:os';
import { createInterface } from 'node:readline';
import { logger } from '../../../../shared/log.ts';
import type { Availability } from '../../../../shared/protocol.ts';
import { usesCpu, usesGpu, usesMemory, type StressKind } from '../../../../shared/stress.ts';
import { num, read } from '../../hwmon.ts';

const log = logger('stress');
const THROTTLE_PATH = '/sys/devices/system/cpu/cpu0/thermal_throttle/package_throttle_count';
const STRESS_FIX = 'sudo dnf install stress-ng  # Debian/Ubuntu: sudo apt install stress-ng · Bazzite: brew install stress-ng';
const GPU_REASON = 'GStreamer with its OpenGL plugins is not installed on this PC';
const GPU_FIX = 'sudo dnf install gstreamer1 gstreamer1-plugins-base-tools gstreamer1-plugins-base  # Debian/Ubuntu: sudo apt install gstreamer1.0-tools gstreamer1.0-gl';

// 1500 steps keeps one frame short, so a weak graphics chip is not seen as hung by its driver.
export const GPU_SHADER = [
  '#version 100',
  '#ifdef GL_ES',
  'precision highp float;',
  '#endif',
  'varying vec2 v_texcoord;uniform float time;'
    + 'void main(){vec4 a=vec4(v_texcoord,time*0.01,1.0);vec4 b=a.wzyx;'
    + 'for(int i=0;i<1500;i++)'
    + '{a=fract(a*b.yzwx+b*1.37+0.11);b=fract(b*a.zwxy+a*1.91+0.23);a=sqrt(a+0.5)*0.7;}'
    + 'gl_FragColor=vec4(a.xyz*b.xyz,1.0);}',
].join('\n');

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

export function checkGpuAvailable(): Availability {
  if (platform() !== 'linux') return { ok: false, reason: `not built for ${platform()} yet` };
  if (spawnSync('gst-launch-1.0', ['--version'], { timeout: 5000 }).status !== 0) {
    return { ok: false, reason: GPU_REASON, fix: GPU_FIX };
  }
  for (const el of ['gltestsrc', 'glshader', 'gldownload']) {
    if (spawnSync('gst-inspect-1.0', ['--exists', el], { timeout: 5000 }).status !== 0) {
      return { ok: false, reason: GPU_REASON, fix: GPU_FIX };
    }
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
  if (usesCpu(kind)) {
    out.push('--cpu', '0', '--cpu-method', 'all');
  }
  if (usesMemory(kind)) {
    const mb = Math.max(1, Math.round(memGb * 1024));
    out.push('--vm', '4', '--vm-bytes', `${mb}M`, '--vm-keep');
  }
  out.push('--verify', '--timeout', `${seconds}s`, '--temp-path', tmpdir());
  return out;
}

// gldownload makes every frame wait for the GPU, so frames cannot pile up.
// The double quotes inside the fragment argument are required by gst-launch.
export function gpuArgs(seconds: number): string[] {
  return [
    '-k', '3', `${seconds}s`,
    'gst-launch-1.0', '-q',
    'gltestsrc', 'pattern=black',
    '!', 'video/x-raw(memory:GLMemory),width=1024,height=1024,framerate=60/1',
    '!', 'glshader', `fragment="${GPU_SHADER}"`,
    '!', 'gldownload',
    '!', 'fakesink', 'sync=false',
  ];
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

type ScopeSpec = {
  cmd: string[];
  scopeProps: string[];
  env?: NodeJS.ProcessEnv;
  isError?: (line: string) => boolean;
};

function runScope(
  { cmd, scopeProps, env, isError }: ScopeSpec,
  seconds: number,
  onEnd: (res: ToolExit) => void,
): ToolHandle {
  // Run each load tool in its own transient systemd user scope so systemd-oomd or MemoryMax never kills
  // the agent itself (which drives the fans). setpriv --pdeathsig TERM ensures the child group dies
  // immediately if the agent crashes or exits.
  const args = [
    '--pdeathsig', 'TERM',
    'systemd-run', '--user', '--scope', '--quiet', '--collect',
    '-p', `RuntimeMaxSec=${seconds + 30}`,
    ...scopeProps,
    ...cmd,
  ];

  const proc = spawn('setpriv', args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env });
  const errors: string[] = [];
  let tail = '';
  let linesSeen = 0;
  let ended = false;
  let killTimer: NodeJS.Timeout | null = null;

  const onLine = (raw: string) => {
    const line = raw.trim();
    if (!line || linesSeen >= 5000) return;
    linesSeen++;
    // Keep the first GStreamer 'ERROR:' line in tail instead of letting trailing debug lines overwrite it.
    if (!tail.startsWith('ERROR:')) {
      tail = cleanStressError(line).slice(0, 300);
    }
    if (isError && errors.length < 20 && isError(line)) {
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

export function startTool(
  kind: StressKind,
  seconds: number,
  memGb: number,
  onEnd: (res: ToolExit) => void,
): ToolHandle {
  const specs: { spec: ScopeSpec; normalize?: (exit: ToolExit) => ToolExit }[] = [];

  if (usesCpu(kind) || usesMemory(kind)) {
    const memProps = usesMemory(kind)
      ? ['-p', `MemoryMax=${Math.round((memGb * 1.1 + 1) * 1024)}M`, '-p', 'MemorySwapMax=0']
      : [];
    specs.push({
      spec: {
        scopeProps: ['-p', 'CPUWeight=10', ...memProps],
        cmd: ['nice', '-n', '19', 'stress-ng', ...stressArgs(kind, seconds, memGb)],
        isError: isStressError,
      },
    });
  }

  if (usesGpu(kind)) {
    // No nice and no CPUWeight: it needs little CPU, but starved by the CPU test it would not load the card.
    // Surfaceless EGL needs no screen. GStreamer 'ERROR:' lines go to tail only, not errors[] (calculation errors).
    specs.push({
      spec: {
        scopeProps: [],
        cmd: ['timeout', ...gpuArgs(seconds)],
        env: {
          ...process.env,
          GST_GL_PLATFORM: 'egl',
          GST_GL_WINDOW: 'surfaceless',
          GST_GL_API: 'gles2',
        },
      },
      normalize: (exit) => (exit.code === 124 ? { ...exit, code: 0 } : exit),
    });
  }

  const handles: ToolHandle[] = [];
  const allErrors: string[] = [];
  let firstFail: ToolExit | null = null;
  let lastTail = '';
  let finished = 0;
  let stoppingOthers = false;

  for (const item of specs) {
    const handle = runScope(item.spec, seconds, (rawExit) => {
      const exit = item.normalize ? item.normalize(rawExit) : rawExit;
      allErrors.push(...exit.errors);
      if (exit.tail) lastTail = exit.tail;

      if ((exit.code !== 0 || exit.signal !== null) && !firstFail) {
        firstFail = exit;
        stoppingOthers = true;
        for (const h of handles) h.stop();
      }

      finished++;
      if (finished === specs.length) {
        onEnd({
          code: firstFail ? firstFail.code : 0,
          signal: firstFail ? firstFail.signal : null,
          errors: allErrors,
          tail: firstFail ? firstFail.tail : lastTail,
        });
      }
    });
    handles.push(handle);
    if (stoppingOthers) handle.stop();
  }

  return {
    stop() {
      for (const h of handles) h.stop();
    },
    kill() {
      for (const h of handles) h.kill();
    },
  };
}
