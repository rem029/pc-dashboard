// Browser WebSocket (/ws, logged in only): live samples, agent list, terminal I/O relay.
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { logger } from '../../shared/log.ts';
import { agentList, command, notify, wireBrowsers } from './agents.ts';
import { audit } from './audit.ts';
import { core } from './settings.ts';

const log = logger('browsers');
const browsers = new Set<WebSocket>();
const termOwners = new Map<string, WebSocket>(); // terminal sid -> browser socket

function broadcast(msg: object) {
  const out = JSON.stringify(msg);
  for (const b of browsers) if (b.readyState === WebSocket.OPEN) b.send(out);
}
function terminalOut(type: string, p: { sid: string; d?: string }) {
  const b = termOwners.get(p.sid);
  if (b?.readyState === WebSocket.OPEN) b.send(JSON.stringify({ type, ...p }));
  if (type === 'terminal.exit') termOwners.delete(p.sid);
}
wireBrowsers(broadcast, terminalOut);

export function onBrowserSocket(ws: WebSocket) {
  browsers.add(ws);
  const mine = new Map<string, string>(); // this browser's terminal sid -> agentId
  const send = (msg: object) => ws.send(JSON.stringify(msg));
  send({ type: 'agents', agents: agentList() });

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
    if (m.type === 'terminal.open') return openTerminal(m);
    const agentId = mine.get(m.sid);
    if (!agentId) return;
    if (m.type === 'terminal.input') notify(agentId, 'terminal.input', { sid: m.sid, d: m.d });
    else if (m.type === 'terminal.resize') notify(agentId, 'terminal.resize', { sid: m.sid, cols: m.cols, rows: m.rows });
    else if (m.type === 'terminal.close') notify(agentId, 'terminal.close', { sid: m.sid });
  });
  ws.on('close', () => {
    browsers.delete(ws);
    for (const [sid, agentId] of mine) { notify(agentId, 'terminal.close', { sid }); termOwners.delete(sid); }
  });
}
