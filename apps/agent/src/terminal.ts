// Agent: terminal sessions (node-pty). Core relays browser keystrokes here and output back.
import pty from 'node-pty';

type Send = (type: string, payload: any) => void;
const sessions = new Map<string, pty.IPty>();
const MAX_SESSIONS = 10; // hard cap; the real limit is the Terminal setting in core

export function openTerminal(sid: string, cols: number, rows: number, send: Send) {
  if (sessions.has(sid)) return { sid };
  if (sessions.size >= MAX_SESSIONS) throw new Error(`max ${MAX_SESSIONS} terminal sessions`);
  const shell = pty.spawn(process.env.SHELL || 'bash', [], {
    name: 'xterm-256color', cols, rows, cwd: process.env.HOME, env: process.env as Record<string, string>,
  });
  sessions.set(sid, shell);
  console.log(`[terminal] open ${sid} pid=${shell.pid}`);
  shell.onData((d) => send('terminal.data', { sid, d }));
  shell.onExit(() => {
    sessions.delete(sid);
    send('terminal.exit', { sid });
    console.log(`[terminal] exit ${sid}`);
  });
  return { sid, pid: shell.pid };
}

export function terminalInput(sid: string, d: string) {
  sessions.get(sid)?.write(d);
}

export function terminalResize(sid: string, cols: number, rows: number) {
  sessions.get(sid)?.resize(Math.max(2, cols), Math.max(2, rows));
}

export function closeTerminal(sid: string) {
  sessions.get(sid)?.kill();
  sessions.delete(sid);
}

export function closeAllTerminals() {
  for (const sid of sessions.keys()) closeTerminal(sid);
}
