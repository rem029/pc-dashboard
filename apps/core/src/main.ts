// Core: web UI + REST + WebSocket. Agents dial in on /agent (token); browsers log in and use /ws.
// Stores 1 s samples (one JSON row each) in SQLite, relays live samples, relays terminal I/O.
// Run: CORE_PASSWORD=... AGENT_TOKEN=... node apps/core/src/main.ts
// Phase 2 = "make it work": one file on purpose, cleaned up in phase 3.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT ?? 8300);
const HOST = '127.0.0.1'; // never 0.0.0.0; tailscale serve publishes it on the tailnet
const DB_PATH = process.env.DB_PATH ?? 'data/pc-dashboard.db';
const AGENT_TOKEN = process.env.AGENT_TOKEN ?? 'dev-agent-token';
const PASSWORD = process.env.CORE_PASSWORD ?? randomBytes(9).toString('base64url');
const ALLOW_ORIGIN = (process.env.ALLOW_ORIGIN ?? '').split(',').filter(Boolean);
const SESSION_HOURS = 12;
const RAW_KEEP_HOURS = 24;
const DEBUG = !!process.env.DEBUG;
const ROOT = new URL('../../../', import.meta.url).pathname;
const PUBLIC = join(ROOT, 'apps/core/public');

if (!process.env.CORE_PASSWORD) console.log(`CORE_PASSWORD not set, generated one for this run: ${PASSWORD}`);
if (!process.env.AGENT_TOKEN) console.log('AGENT_TOKEN not set, using the dev token (fine on 127.0.0.1 only)');

// ---------- SQLite ----------
mkdirSync(join(DB_PATH, '..'), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS samples (agent TEXT NOT NULL, ts INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS samples_agent_ts ON samples (agent, ts);
  CREATE TABLE IF NOT EXISTS audit_log (ts INTEGER NOT NULL, who TEXT, event TEXT NOT NULL, detail TEXT);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const insertSample = db.prepare('INSERT INTO samples (agent, ts, data) VALUES (?, ?, ?)');
const insertAudit = db.prepare('INSERT INTO audit_log (ts, who, event, detail) VALUES (?, ?, ?, ?)');
const audit = (who: string, event: string, detail = '') => {
  insertAudit.run(Date.now(), who, event, detail);
  console.log(`[audit] ${who} ${event} ${detail}`);
};
setInterval(() => db.prepare('DELETE FROM samples WHERE ts < ?').run(Date.now() - RAW_KEEP_HOURS * 3600e3), 10 * 60e3);

// ---------- Auth (password + session cookie) ----------
const sessions = new Map<string, number>(); // sid -> expiry ms
const loginFails = { count: 0, until: 0 };

function checkPassword(given: string) {
  const a = Buffer.from(given), b = Buffer.from(PASSWORD);
  return a.length === b.length && timingSafeEqual(a, b);
}
function cookie(req: IncomingMessage, name: string) {
  return (req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name)?.[1];
}
function loggedIn(req: IncomingMessage) {
  const sid = cookie(req, 'sid');
  const exp = sid ? sessions.get(sid) : undefined;
  return !!exp && exp > Date.now();
}
// Browsers must come from our own page (stops other sites from driving the terminal via WebSocket).
function originOk(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) return false;
  const host = new URL(origin).host;
  return host === req.headers.host || host === req.headers['x-forwarded-host'] || ALLOW_ORIGIN.includes(origin);
}

// ---------- Agents ----------
type Agent = { ws: WebSocket; info: any; last: any };
const agents = new Map<string, Agent>();
const pending = new Map<string, (msg: any) => void>();
const browsers = new Set<WebSocket>();
const termOwners = new Map<string, WebSocket>(); // terminal sid -> browser socket

function command(agentId: string, type: string, payload: any, timeoutMs = 15_000): Promise<any> {
  const a = agents.get(agentId);
  if (!a) return Promise.reject(new Error(`agent ${agentId} offline`));
  const id = randomUUID();
  a.ws.send(JSON.stringify({ type, id, payload }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type} timed out`)); }, timeoutMs);
    pending.set(id, (msg) => { clearTimeout(timer); msg.ok ? resolve(msg.result) : reject(new Error(msg.error)); });
  });
}
function notify(agentId: string, type: string, payload: any) { // fire and forget (terminal keystrokes)
  agents.get(agentId)?.ws.send(JSON.stringify({ type, payload }));
}
function toBrowsers(msg: any) {
  const out = JSON.stringify(msg);
  for (const b of browsers) if (b.readyState === WebSocket.OPEN) b.send(out);
}

function onAgent(ws: WebSocket) {
  let agentId = '';
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (DEBUG && msg.type !== 'samples') console.log('<- agent', String(raw).slice(0, 200));
    if (msg.type === 'hello') {
      agentId = msg.agentId;
      agents.get(agentId)?.ws.terminate(); // replace a stale connection
      agents.set(agentId, { ws, info: msg.payload, last: null });
      console.log(`agent online: ${agentId}`, msg.payload);
      toBrowsers({ type: 'agents', agents: agentList() });
    } else if (msg.type === 'samples' && agentId) {
      agents.get(agentId)!.last = msg.payload;
      insertSample.run(agentId, msg.payload.ts, JSON.stringify(msg.payload));
      toBrowsers({ type: 'sample', agentId, sample: msg.payload });
    } else if (msg.type === 'terminal.data' || msg.type === 'terminal.exit') {
      const b = termOwners.get(msg.payload.sid);
      if (b?.readyState === WebSocket.OPEN) b.send(JSON.stringify({ type: msg.type, ...msg.payload }));
      if (msg.type === 'terminal.exit') termOwners.delete(msg.payload.sid);
    } else if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)!(msg);
      pending.delete(msg.id);
    }
  });
  ws.on('close', () => {
    if (agents.get(agentId)?.ws === ws) agents.delete(agentId);
    console.log(`agent offline: ${agentId}`);
    toBrowsers({ type: 'agents', agents: agentList() });
  });
}
const agentList = () => [...agents.entries()].map(([id, a]) => ({ id, ...a.info }));

// ---------- Browser WebSocket: live samples + terminal ----------
function onBrowser(ws: WebSocket) {
  browsers.add(ws);
  const mine = new Map<string, string>(); // terminal sid -> agentId
  ws.send(JSON.stringify({ type: 'agents', agents: agentList() }));
  ws.on('message', async (raw) => {
    const m = JSON.parse(String(raw));
    if (m.type === 'terminal.open') {
      const sid = randomUUID();
      termOwners.set(sid, ws);
      mine.set(sid, m.agentId);
      try {
        await command(m.agentId, 'terminal.open', { sid, cols: m.cols, rows: m.rows });
        audit('web', 'terminal.open', `${m.agentId} ${sid}`);
        ws.send(JSON.stringify({ type: 'terminal.opened', sid, ref: m.ref }));
      } catch (e: any) {
        termOwners.delete(sid); mine.delete(sid);
        ws.send(JSON.stringify({ type: 'terminal.error', ref: m.ref, error: e.message }));
      }
    } else if (m.type === 'terminal.input' && mine.has(m.sid)) {
      notify(mine.get(m.sid)!, 'terminal.input', { sid: m.sid, d: m.d });
    } else if (m.type === 'terminal.resize' && mine.has(m.sid)) {
      notify(mine.get(m.sid)!, 'terminal.resize', { sid: m.sid, cols: m.cols, rows: m.rows });
    } else if (m.type === 'terminal.close' && mine.has(m.sid)) {
      notify(mine.get(m.sid)!, 'terminal.close', { sid: m.sid });
    }
  });
  ws.on('close', () => {
    browsers.delete(ws);
    for (const [sid, agentId] of mine) { notify(agentId, 'terminal.close', { sid }); termOwners.delete(sid); }
  });
}

// ---------- REST ----------
const BROWSER_COMMANDS = new Set(['fans.state', 'fans.setConfig', 'actions.list', 'action.run', 'processes.list', 'processes.end']);
const QUIET_COMMANDS = new Set(['fans.state', 'actions.list', 'processes.list']); // read-only, not audited
const MIME: Record<string, string> = { '.woff2': 'font/woff2', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const VENDOR: Record<string, string> = {
  '/vendor/xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js',
  '/vendor/xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
  '/vendor/fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js',
};

function json(res: ServerResponse, code: number, body: any) {
  res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
async function body(req: IncomingMessage): Promise<any> {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 64_000) throw new Error('body too large'); }
  return s ? JSON.parse(s) : {};
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname;
  if (p === '/api/login' && req.method === 'POST') {
    if (Date.now() < loginFails.until) return json(res, 429, { error: 'too many tries, wait a minute' });
    const { password } = await body(req);
    if (typeof password !== 'string' || !checkPassword(password)) {
      if (++loginFails.count >= 5) { loginFails.until = Date.now() + 60e3; loginFails.count = 0; }
      audit('web', 'login.fail', String(req.headers['x-forwarded-for'] ?? ''));
      return json(res, 401, { error: 'wrong password' });
    }
    loginFails.count = 0;
    const sid = randomBytes(32).toString('base64url');
    sessions.set(sid, Date.now() + SESSION_HOURS * 3600e3);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('set-cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure}`);
    audit('web', 'login.ok', String(req.headers['x-forwarded-for'] ?? ''));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/logout' && req.method === 'POST') {
    const sid = cookie(req, 'sid');
    if (sid) sessions.delete(sid);
    res.setHeader('set-cookie', 'sid=; Path=/; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/me') return json(res, 200, { loggedIn: loggedIn(req) });

  if (!loggedIn(req)) return json(res, 401, { error: 'login first' });
  if (req.method !== 'GET' && !originOk(req)) return json(res, 403, { error: 'bad origin' });

  if (p === '/api/agents') return json(res, 200, agentList());
  // UI settings, e.g. ui.fans = which fans to show + their names. Value = any JSON (max 64 KB).
  const sm = p.match(/^\/api\/settings\/([\w.-]{1,60})$/);
  if (sm && req.method === 'GET') {
    const row = getSetting.get(sm[1]) as { value: string } | undefined;
    return json(res, 200, row ? JSON.parse(row.value) : null);
  }
  if (sm && req.method === 'PUT') {
    putSetting.run(sm[1], JSON.stringify(await body(req)));
    audit('web', 'settings.save', sm[1]);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/history') {
    // ?agent=..&minutes=60 -> about 300 points, evenly spaced
    const agent = url.searchParams.get('agent') ?? '';
    const minutes = Math.min(Number(url.searchParams.get('minutes') ?? 60), RAW_KEEP_HOURS * 60);
    const step = Math.max(1, Math.round((minutes * 60) / 300));
    const rows = db.prepare('SELECT data FROM samples WHERE agent = ? AND ts > ? AND (ts / 1000) % ? = 0 ORDER BY ts')
      .all(agent, Date.now() - minutes * 60e3, step) as { data: string }[];
    return json(res, 200, rows.map((r) => JSON.parse(r.data)));
  }
  const m = p.match(/^\/api\/agents\/([^/]+)\/command$/);
  if (m && req.method === 'POST') {
    const { type, payload } = await body(req);
    if (!BROWSER_COMMANDS.has(type)) return json(res, 400, { error: `command ${type} not allowed` });
    if (!QUIET_COMMANDS.has(type)) audit('web', type, `${m[1]} ${JSON.stringify(payload)}`);
    try { return json(res, 200, { result: await command(decodeURIComponent(m[1]), type, payload ?? {}) }); }
    catch (e: any) { return json(res, 502, { error: e.message }); }
  }
  json(res, 404, { error: 'not found' });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const font = url.pathname.match(/^\/fonts\/([a-z-]+)\/([\w-]+\.woff2)$/);
    if (font) {
      const f = join(ROOT, 'node_modules/@fontsource', font[1], 'files', font[2]);
      if (!existsSync(f)) return res.writeHead(404).end();
      return res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'max-age=604800' }).end(readFileSync(f));
    }
    const vendor = VENDOR[url.pathname];
    // Two separate pages: /login (public) and / (dashboard, only when logged in).
    if (url.pathname === '/' || url.pathname === '/index.html') {
      if (!loggedIn(req)) return res.writeHead(302, { location: '/login' }).end();
    } else if (url.pathname === '/login') {
      if (loggedIn(req)) return res.writeHead(302, { location: '/' }).end();
      url.pathname = '/login.html';
    }
    const file = vendor ? join(ROOT, vendor) : join(PUBLIC, normalize(url.pathname === '/' ? '/index.html' : url.pathname));
    if ((!vendor && !file.startsWith(PUBLIC + '/')) || !existsSync(file)) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
      .end(readFileSync(file));
  } catch (e: any) {
    console.error(`[http] ${req.method} ${url.pathname}: ${e.message}`);
    if (!res.headersSent) json(res, 500, { error: e.message });
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/agent' && req.headers.authorization === `Bearer ${AGENT_TOKEN}`) {
    return wss.handleUpgrade(req, sock, head, onAgent);
  }
  if (url.pathname === '/ws' && loggedIn(req) && originOk(req)) {
    return wss.handleUpgrade(req, sock, head, onBrowser);
  }
  console.log('rejected upgrade', url.pathname, req.headers.origin ?? '');
  sock.destroy();
});

server.listen(PORT, HOST, () => console.log(`core on http://${HOST}:${PORT}`));
