// Remote sessions on Linux: one Python helper process per session (helper.py: portal capture -> GStreamer
// WebRTC). The helper speaks JSON lines; we forward its signaling to core as 'remote.signal' / 'remote.exit'.
// PoC: one session at a time (a new one ends the old one).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { logger } from '../../../../shared/log.ts';
import type { Availability } from '../../../../shared/protocol.ts';
import type { Send } from '../types.ts';

const log = logger('remote');
const HELPER = fileURLToPath(new URL('./helper.py', import.meta.url));
let current: { rid: string; proc: ChildProcess } | null = null;

// The agent can start at boot (systemd user service + linger) before the desktop exists, so its own env has no
// WAYLAND_DISPLAY. Read the desktop's env from the systemd user manager (Plasma/GNOME import it there at login)
// each time a session starts. Our own env wins for everything else.
function desktopEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  const r = spawnSync('systemctl', ['--user', 'show-environment'], { encoding: 'utf8', timeout: 2000 });
  if (r.status !== 0) return env;
  for (const line of r.stdout.split('\n')) {
    const m = line.match(/^(WAYLAND_DISPLAY|DISPLAY|XDG_CURRENT_DESKTOP|XDG_SESSION_TYPE|DBUS_SESSION_BUS_ADDRESS)=(.*)$/);
    if (m && !env[m[1]]) env[m[1]] = m[2];
  }
  return env;
}

// GStreamer elements the helper needs, and the package that usually brings each one.
const NEEDS: [string, string][] = [
  ['pipewiresrc', 'gstreamer1-plugin-pipewire (Debian/Ubuntu: gstreamer1.0-pipewire)'],
  ['vah264enc', 'gstreamer1-plugins-bad-free (Debian/Ubuntu: gstreamer1.0-plugins-bad)'],
  ['webrtcbin', 'gstreamer1-plugins-bad-free (Debian/Ubuntu: gstreamer1.0-plugins-bad)'],
  ['nicesink', 'libnice-gstreamer1 (Debian/Ubuntu: gstreamer1.0-nice)'],
];

// Checked once at start (spawns gst-inspect a few times, ~100 ms).
export function checkLinux(): Availability {
  const py = spawnSync('python3', ['-c', "import gi; gi.require_version('Gst','1.0'); gi.require_version('GstWebRTC','1.0')"]);
  if (py.status !== 0) {
    return { ok: false, reason: 'Python GObject bindings with GStreamer are missing', fix: 'sudo dnf install python3-gobject gstreamer1  # Debian/Ubuntu: sudo apt install python3-gi gir1.2-gst-plugins-bad-1.0' };
  }
  const missing = NEEDS.filter(([el]) => spawnSync('gst-inspect-1.0', [el]).status !== 0);
  if (missing.length) {
    const pkgs = [...new Set(missing.map(([, p]) => p))];
    return {
      ok: false,
      reason: `GStreamer is missing: ${missing.map(([el]) => el).join(', ')}`,
      fix: `Install: ${pkgs.join('; ')}. On Fedora Atomic/Bazzite: rpm-ostree install ${pkgs.map((p) => p.split(' ')[0]).join(' ')}`,
    };
  }
  return { ok: true };
}

// monitor = index in the shared screens (left to right); reset = forget the saved permission (share dialog again).
// video.scale = share of the screen's width/height sent (1 = full size).
// control = remote desktop session: the viewer's mouse + keyboard reach this PC (data channel in the helper).
export function startRemote(rid: string, video: { fps: number; kbps: number; scale: number }, monitor: number, reset: boolean, control: boolean, send: Send) {
  stopRemote();
  const { fps, kbps, scale } = video;
  const args = [HELPER, '--fps', String(fps), '--kbps', String(kbps), '--scale', String(scale), '--monitor', String(monitor)];
  if (reset) args.push('--reset');
  if (control) args.push('--control');
  const proc = spawn('python3', args, { stdio: ['pipe', 'pipe', 'pipe'], env: desktopEnv() });
  current = { rid, proc };
  log.info(`start ${rid}`, { pid: proc.pid, fps, kbps, scale, monitor, reset, control });
  createInterface({ input: proc.stdout! }).on('line', (line) => {
    let m: any;
    try { m = JSON.parse(line); } catch { return log.warn('bad helper line', line.slice(0, 100)); }
    send('remote.signal', { rid, msg: m }); // msg = the helper's own line (offer / ice / state / error)
  });
  createInterface({ input: proc.stderr! }).on('line', (line) => log.info(line));
  proc.on('exit', (code) => {
    log.info(`exit ${rid}`, { code });
    if (current?.proc === proc) current = null;
    send('remote.exit', { rid, code });
  });
  return { rid };
}

// Answer + ICE candidates from the browser.
export function remoteSignal(rid: string, msg: object) {
  if (current?.rid !== rid) return;
  current.proc.stdin!.write(JSON.stringify(msg) + '\n');
}

export function stopRemote(rid?: string) {
  if (!current || (rid && current.rid !== rid)) return;
  const { proc } = current;
  current = null;
  proc.stdin!.end(); // helper quits when stdin closes
  setTimeout(() => { if (proc.exitCode === null) proc.kill('SIGTERM'); }, 3000);
}
