// Agent: task manager (Linux). Reads /proc/<pid>/stat + status. CPU % = share of ALL logical CPUs
// (like Windows Task Manager), measured between two calls. Only our own processes can be ended.
import { readFileSync, readdirSync } from 'node:fs';
import { cpus, userInfo } from 'node:os';

const CLK_TCK = 100; // jiffies per second on Linux x86
const NCPU = cpus().length;
const MY_UID = userInfo().uid;
let prev: { at: number; ticks: Map<number, number> } | null = null;

type Proc = { pid: number; name: string; cmd: string; user: string; cpu: number; memMb: number; threads: number; mine: boolean; protected: boolean };

function readProc(pid: number) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // "pid (comm with spaces) S ppid ..." -> fields after the last ')'
    const close = stat.lastIndexOf(')');
    const name = stat.slice(stat.indexOf('(') + 1, close);
    const f = stat.slice(close + 2).split(' ');
    const ticks = Number(f[11]) + Number(f[12]); // utime + stime
    const threads = Number(f[17]);
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssKb = Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0);
    const uid = Number(status.match(/^Uid:\s+(\d+)/m)?.[1] ?? -1);
    let cmd = '';
    try { cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim().slice(0, 200); } catch {}
    return { name, ticks, threads, rssKb, uid, cmd };
  } catch {
    return null; // process ended while we read it
  }
}

// Ending these would crash the desktop session or the audio; the UI hides "End" for them too.
export const PROTECTED = new Set(['systemd', 'kwin_wayland', 'plasmashell', 'Xwayland', 'ksmserver', 'kded6', 'pipewire', 'pipewire-pulse',
  'wireplumber', 'dbus-broker', 'dbus-broker-lau', 'xdg-desktop-por', 'polkit-kde-auth', 'tmux: server']);
const isProtected = (name: string, cmd: string) => PROTECTED.has(name) || /apps\/(core|agent)\/src\/main\.ts/.test(cmd);

const users = new Map<number, string>([[0, 'root'], [MY_UID, userInfo().username]]);

export function listProcesses() {
  const now = performance.now();
  const ticks = new Map<number, number>();
  const out: Proc[] = [];
  const dt = prev ? (now - prev.at) / 1000 : 0;
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    const pid = Number(d);
    const p = readProc(pid);
    if (!p || (!p.rssKb && !p.cmd)) continue; // skip kernel threads
    ticks.set(pid, p.ticks);
    const before = prev?.ticks.get(pid);
    const cpu = dt > 0 && before !== undefined ? ((p.ticks - before) / CLK_TCK / dt / NCPU) * 100 : 0;
    out.push({
      pid, name: p.name, cmd: p.cmd, user: users.get(p.uid) ?? String(p.uid),
      cpu: Math.max(0, Math.round(cpu * 10) / 10), memMb: Math.round(p.rssKb / 1024), threads: p.threads, mine: p.uid === MY_UID,
      protected: isProtected(p.name, p.cmd),
    });
  }
  prev = { at: now, ticks };
  return { ncpu: NCPU, measuredOverSec: Math.round(dt * 10) / 10, processes: out };
}

export function endProcess(pid: number, force = false) {
  const p = readProc(pid);
  if (!p) throw new Error(`process ${pid} not found`);
  if (p.uid !== MY_UID) throw new Error(`${p.name} (${pid}) belongs to another user, can't end it`);
  if (pid === process.pid) throw new Error("can't end the agent itself");
  if (isProtected(p.name, p.cmd)) throw new Error(`${p.name} is part of the desktop or this app, ending it is blocked`);
  process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
  return `${force ? 'killed' : 'asked to end'} ${p.name} (${pid})`;
}
