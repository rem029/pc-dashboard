// Browser WebSocket (/ws, logged in only): live samples, agent list, terminal I/O relay.
// Terminal lock: after `terminal.lockMinutes` without typing, this browser's terminals lock. Input is dropped,
// output is buffered (last 64 KB per session) and sent once the right password comes in terminal.unlock.
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { logger } from '../../shared/log.ts';
import { agentList, command, notify, wireBrowsers } from './agents.ts';
import { audit } from './audit.ts';
import { core } from './settings.ts';
import { tryLogin } from './auth.ts';

const log = logger('browsers');
const browsers = new Set<WebSocket>();
const termOwners = new Map<string, WebSocket>(); // terminal sid -> browser socket
type Lock = { lastInput: number; locked: boolean; buffered: Map<string, string> };
const locks = new Map<WebSocket, Lock>();
const openSessions = new Map<WebSocket, Map<string, string>>(); // browser -> its terminal sid -> agentId
const BUFFER_MAX = 64_000;

function broadcast(msg: object) {
  const out = JSON.stringify(msg);
  for (const b of browsers) if (b.readyState === WebSocket.OPEN) b.send(out);
}
function terminalOut(type: string, p: { sid: string; d?: string }) {
  if (type === 'terminal.exit') audit('agent', 'terminal.exit', p.sid);
  const b = termOwners.get(p.sid);
  const lock = b && locks.get(b);
  if (lock?.locked && type === 'terminal.data') {
    lock.buffered.set(p.sid, ((lock.buffered.get(p.sid) ?? '') + (p.d ?? '')).slice(-BUFFER_MAX));
    return;
  }
  if (b?.readyState === WebSocket.OPEN) b.send(JSON.stringify({ type, ...p }));
  if (type === 'terminal.exit') { termOwners.delete(p.sid); if (b) openSessions.get(b)?.delete(p.sid); }
}
wireBrowsers(broadcast, terminalOut);

export function onBrowserSocket(ws: WebSocket) {
  browsers.add(ws);
  const mine = new Map<string, string>(); // this browser's terminal sid -> agentId
  openSessions.set(ws, mine);
  const send = (msg: object) => ws.send(JSON.stringify(msg));
  const lock: Lock = { lastInput: Date.now(), locked: false, buffered: new Map() };
  locks.set(ws, lock);
  send({ type: 'agents', agents: agentList() });

  function unlock(password: unknown) {
    const err = tryLogin(password);
    audit('web', err ? 'terminal.unlock_fail' : 'terminal.unlock');
    if (err) return send({ type: 'terminal.lockError', error: err });
    lock.locked = false;
    lock.lastInput = Date.now();
    send({ type: 'terminal.unlocked' });
    for (const [sid, d] of lock.buffered) send({ type: 'terminal.data', sid, d });
    lock.buffered.clear();
  }

  async function openTerminal(m: any) {
    const t = core('terminal');
    if (!t.enabled) return send({ type: 'terminal.error', ref: m.ref, error: 'Terminal is turned off in Settings' });
    if (mine.size >= (t.maxSessions as number)) return send({ type: 'terminal.error', ref: m.ref, error: `max ${t.maxSessions} sessions (Settings)` });
    const sid = randomUUID();
    termOwners.set(sid, ws);
    mine.set(sid, m.agentId);
    try {
      await command(m.agentId, 'terminal.open', { sid, cols: m.cols, rows: m.rows });
      audit('web', 'terminal.open', `${m.agentId} ${sid}`);
      send({ type: 'terminal.opened', sid, ref: m.ref });
    } catch (e: any) {
      termOwners.delete(sid); mine.delete(sid);
      send({ type: 'terminal.error', ref: m.ref, error: e.message });
    }
  }

  ws.on('message', async (raw) => {
    let m: any;
    try { m = JSON.parse(String(raw)); } catch { return log.warn('bad message from browser'); }
    if (m.type === 'terminal.unlock') return unlock(m.password);
    if (lock.locked && m.type !== 'terminal.close') return send({ type: 'terminal.locked' });
    if (m.type === 'terminal.open' || m.type === 'terminal.input') lock.lastInput = Date.now();
    if (m.type === 'terminal.open') return openTerminal(m);
    const agentId = mine.get(m.sid);
    if (!agentId) return;
    if (m.type === 'terminal.input') notify(agentId, 'terminal.input', { sid: m.sid, d: m.d });
    else if (m.type === 'terminal.resize') notify(agentId, 'terminal.resize', { sid: m.sid, cols: m.cols, rows: m.rows });
    else if (m.type === 'terminal.close') {
      notify(agentId, 'terminal.close', { sid: m.sid });
      mine.delete(m.sid);
      termOwners.delete(m.sid);
      audit('web', 'terminal.close', `${agentId} ${m.sid}`);
    }
  });
  ws.on('close', () => {
    browsers.delete(ws);
    locks.delete(ws);
    openSessions.delete(ws);
    for (const [sid, agentId] of mine) {
      notify(agentId, 'terminal.close', { sid });
      termOwners.delete(sid);
      audit('web', 'terminal.close', `${agentId} ${sid} (page closed)`);
    }
  });
  // Lock check, every 15 s, only while this browser has terminals open.
  const timer = setInterval(() => {
    const minutes = core('terminal').lockMinutes as number;
    if (lock.locked || !minutes || !mine.size || Date.now() - lock.lastInput < minutes * 60e3) return;
    lock.locked = true;
    audit('web', 'terminal.locked', `${minutes} min without typing`);
    send({ type: 'terminal.locked' });
  }, 15e3);
  ws.on('close', () => clearInterval(timer));
}
