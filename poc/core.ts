// PoC 6a: core. Agents dial in on /agent (token), browsers watch on /live.
// Core stores samples in SQLite, relays them to browsers, and can send commands
// to an agent (request id -> reply). Run: node poc/core.ts
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = 8302;
const AGENT_TOKEN = process.env.AGENT_TOKEN ?? 'poc-token';
const DEBUG = !!process.env.DEBUG;

mkdirSync('data', { recursive: true });
const db = new DatabaseSync('data/poc-core.db');
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS samples (agent TEXT, ts INTEGER, data TEXT);`); // wide row: one JSON per sample
const insert = db.prepare('INSERT INTO samples VALUES (?, ?, ?)');

const agents = new Map<string, WebSocket>();
const pending = new Map<string, (msg: any) => void>();
const browsers = new Set<WebSocket>();

// Send a command to an agent and wait for its reply.
function command(agentId: string, type: string, payload: any, timeoutMs = 5000): Promise<any> {
  const ws = agents.get(agentId);
  if (!ws) return Promise.reject(new Error(`agent ${agentId} offline`));
  const id = randomUUID();
  ws.send(JSON.stringify({ type, id, payload }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type} timed out`)); }, timeoutMs);
    pending.set(id, (msg) => { clearTimeout(timer); msg.ok ? resolve(msg.result) : reject(new Error(msg.error)); });
  });
}

const server = createServer(async (req, res) => {
  // Tiny REST: list agents, run an action on an agent.
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/api/agents') return res.end(JSON.stringify([...agents.keys()]));
  const m = url.pathname.match(/^\/api\/agents\/([^/]+)\/action\/(\w+)$/);
  if (m && req.method === 'POST') {
    try { res.end(JSON.stringify(await command(m[1], 'action.run', { name: m[2] }))); }
    catch (e: any) { res.writeHead(502).end(JSON.stringify({ error: e.message })); }
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/agent' && req.headers.authorization === `Bearer ${AGENT_TOKEN}`) {
    return wss.handleUpgrade(req, sock, head, onAgent);
  }
  if (url.pathname === '/live') return wss.handleUpgrade(req, sock, head, (ws) => {
    browsers.add(ws);
    ws.on('close', () => browsers.delete(ws));
  });
  console.log('rejected upgrade', url.pathname);
  sock.destroy();
});

function onAgent(ws: WebSocket) {
  let agentId = '?';
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (DEBUG) console.log('<-', agentId, String(raw).slice(0, 200));
    if (msg.type === 'hello') {
      agentId = msg.agentId;
      agents.set(agentId, ws);
      console.log(`agent online: ${agentId}`, msg.payload);
      // Demo: ask the new agent for its volume right away.
      command(agentId, 'action.run', { name: 'volumeGet' })
        .then((r) => console.log('volumeGet reply:', r))
        .catch((e) => console.log('volumeGet failed:', e.message));
    } else if (msg.type === 'samples') {
      insert.run(agentId, msg.payload.ts, JSON.stringify(msg.payload));
      const out = JSON.stringify({ agentId, sample: msg.payload });
      for (const b of browsers) b.send(out);
    } else if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)!(msg);
      pending.delete(msg.id);
    }
  });
  ws.on('close', () => { agents.delete(agentId); console.log(`agent offline: ${agentId}`); });
}

server.listen(PORT, '127.0.0.1', () => console.log(`core on http://127.0.0.1:${PORT}`));
