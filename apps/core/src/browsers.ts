// Browser WebSocket (/ws, logged in only): live samples, agent list, terminal I/O relay, remote-control
// signaling relay (offer/answer/ICE only; the video itself goes agent <-> browser directly).
// Terminal lock: after `terminal.lockMinutes` without typing, this browser's terminals lock. Input is dropped,
// output is buffered (last 64 KB per session) and sent once the right password comes in terminal.unlock.
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { logger } from '../../shared/log.ts';
import { isRemoteQuality } from '../../shared/protocol.ts';
import { agentList, command, notify, wireBrowsers } from './agents.ts';
import { audit } from './audit.ts';
import { core } from './settings.ts';
import { tryLogin } from './auth.ts';
import { firingList } from './alerts.ts';
import { available as updatesAvailable } from './updates.ts';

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
const remoteOwners = new Map<string, { ws: WebSocket; agentId: string }>(); // remote session rid -> viewer
function remoteOut(type: string, p: { rid: string }) {
  const o = remoteOwners.get(p.rid);
  if (o?.ws.readyState === WebSocket.OPEN) o.ws.send(JSON.stringify({ type, ...p }));
  if (type === 'remote.exit') {
    remoteOwners.delete(p.rid);
    audit('agent', 'remote.end', p.rid);
  }
}
wireBrowsers(broadcast, terminalOut, remoteOut);

export function onBrowserSocket(ws: WebSocket) {
  browsers.add(ws);
  const mine = new Map<string, string>(); // this browser's terminal sid -> agentId
  openSessions.set(ws, mine);
  const send = (msg: object) => ws.send(JSON.stringify(msg));
  const lock: Lock = { lastInput: Date.now(), locked: false, buffered: new Map() };
  locks.set(ws, lock);
  send({ type: 'agents', agents: agentList() });
  send({ type: 'alerts.firing', firing: firingList() });
  send({ type: 'updates', available: updatesAvailable() });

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

  async function startRemote(m: any) {
    const rid = randomUUID();
    remoteOwners.set(rid, { ws, agentId: m.agentId });
    try {
      const monitor = Number(m.monitor) || 0;
      const quality = isRemoteQuality(m.quality) ? m.quality : 'normal';
      await command(m.agentId, 'remote.start', { rid, monitor, reset: m.reset === true, quality });
      audit('web', 'remote.start', `${m.agentId} ${rid} screen ${monitor + 1} ${quality}`);
      send({ type: 'remote.started', rid });
    } catch (e: any) {
      remoteOwners.delete(rid);
      send({ type: 'remote.error', error: e.message });
    }
  }
  function remoteMsg(m: any) {
    const o = remoteOwners.get(m.rid);
    if (o?.ws !== ws) return;
    if (m.type === 'remote.signal') notify(o.agentId, 'remote.signal', { rid: m.rid, msg: m.msg });
    else if (m.type === 'remote.stop') {
      notify(o.agentId, 'remote.stop', { rid: m.rid });
      remoteOwners.delete(m.rid);
      audit('web', 'remote.stop', `${o.agentId} ${m.rid}`);
    }
  }

  ws.on('message', async (raw) => {
    let m: any;
    try { m = JSON.parse(String(raw)); } catch { return log.warn('bad message from browser'); }
    if (m.type === 'remote.start') return startRemote(m);
    if (m.type === 'remote.signal' || m.type === 'remote.stop') return remoteMsg(m);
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
    for (const [rid, o] of remoteOwners) {
      if (o.ws !== ws) continue;
      notify(o.agentId, 'remote.stop', { rid });
      remoteOwners.delete(rid);
      audit('web', 'remote.stop', `${o.agentId} ${rid} (page closed)`);
    }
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
