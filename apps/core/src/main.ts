// Core: web UI + REST + WebSocket. Agents dial in on /agent (token); browsers log in and use /ws.
// Stores 1 s samples (one JSON row each) in SQLite, relays live samples, relays terminal I/O.
// Run: AGENT_TOKEN=... node apps/core/src/main.ts  (the login password is created in the UI on first visit)
// Phase 2 = "make it work": one file on purpose, cleaned up in phase 3.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { randomUUID, randomBytes, timingSafeEqual, scryptSync, createHash } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT ?? 8300);
const HOST = '127.0.0.1'; // never 0.0.0.0; tailscale serve publishes it on the tailnet
const DB_PATH = process.env.DB_PATH ?? 'data/pc-dashboard.db';
const AGENT_TOKEN = process.env.AGENT_TOKEN ?? 'dev-agent-token';
const ALLOW_ORIGIN = (process.env.ALLOW_ORIGIN ?? '').split(',').filter(Boolean);
const SESSION_HOURS = 12;
const DEBUG = !!process.env.DEBUG;
const ROOT = new URL('../../../', import.meta.url).pathname;
const PUBLIC = join(ROOT, 'apps/core/public');
const PAGES = new Set(['/stats', '/processes', '/fans', '/terminal', '/actions', '/settings']);

if (!process.env.AGENT_TOKEN) console.log('AGENT_TOKEN not set, using the dev token (fine on 127.0.0.1 only)');

// ---------- SQLite ----------
mkdirSync(join(DB_PATH, '..'), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS samples (agent TEXT NOT NULL, ts INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS samples_agent_ts ON samples (agent, ts);
  CREATE TABLE IF NOT EXISTS audit_log (ts INTEGER NOT NULL, who TEXT, event TEXT NOT NULL, detail TEXT);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (sid_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);`);
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const insertSample = db.prepare('INSERT INTO samples (agent, ts, data) VALUES (?, ?, ?)');
const insertAudit = db.prepare('INSERT INTO audit_log (ts, who, event, detail) VALUES (?, ?, ?, ?)');
const audit = (who: string, event: string, detail = '') => {
  insertAudit.run(Date.now(), who, event, detail);
  console.log(`[audit] ${who} ${event} ${detail}`);
};
const getJSON = (key: string, fallback: any = null) => {
  const row = getSetting.get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : fallback;
};
const setJSON = (key: string, value: any) => putSetting.run(key, JSON.stringify(value));

// ---------- App settings (core-side services). Every service gets a section here + in the Settings tab. ----------
const APP_DEFAULTS = { historyHours: 24, terminalEnabled: true, terminalMaxSessions: 4, processesRefreshSec: 2, sessionHours: SESSION_HOURS };
function appSettings(): typeof APP_DEFAULTS { return { ...APP_DEFAULTS, ...getJSON('app', {}) }; }
function validateApp(v: any) {
  const a = { ...appSettings(), ...v };
  const int = (k: string, lo: number, hi: number) => {
    if (!Number.isInteger(a[k]) || a[k] < lo || a[k] > hi) throw new Error(`${k} must be a whole number ${lo}-${hi}`);
  };
  int('historyHours', 1, 168); int('terminalMaxSessions', 1, 10); int('processesRefreshSec', 1, 30); int('sessionHours', 1, 720);
  if (typeof a.terminalEnabled !== 'boolean') throw new Error('terminalEnabled must be true/false');
  return Object.fromEntries(Object.keys(APP_DEFAULTS).map((k) => [k, a[k]]));
}
setInterval(() => {
  db.prepare('DELETE FROM samples WHERE ts < ?').run(Date.now() - appSettings().historyHours * 3600e3);
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
}, 10 * 60e3);

// ---------- Auth (password + session cookie) ----------
// Password: created on the first visit (setup), stored as scrypt hash + salt in settings key auth.password.
// Sessions: random id in an HttpOnly cookie; only its SHA-256 is stored (sessions table), so they survive restarts.
const loginFails = { count: 0, until: 0 };
const MIN_PASSWORD = 3;
const hasPassword = () => !!getJSON('auth.password');
function setPassword(pw: string) {
  const salt = randomBytes(16).toString('hex');
  setJSON('auth.password', { salt, hash: scryptSync(pw, salt, 64).toString('hex') });
}
function checkPassword(given: string) {
  const stored = getJSON('auth.password');
  if (!stored) return false;
  const a = scryptSync(given, stored.salt, 64), b = Buffer.from(stored.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
const sidHash = (sid: string) => createHash('sha256').update(sid).digest('hex');
function newSession(req: IncomingMessage, res: ServerResponse) {
  const sid = randomBytes(32).toString('base64url');
  const hours = appSettings().sessionHours;
  db.prepare('INSERT INTO sessions (sid_hash, expires) VALUES (?, ?)').run(sidHash(sid), Date.now() + hours * 3600e3);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('set-cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${hours * 3600}${secure}`);
}
function cookie(req: IncomingMessage, name: string) {
  return (req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name)?.[1];
}
function loggedIn(req: IncomingMessage) {
  const sid = cookie(req, 'sid');
  if (!sid) return false;
  const row = db.prepare('SELECT expires FROM sessions WHERE sid_hash = ?').get(sidHash(sid)) as { expires: number } | undefined;
  return !!row && row.expires > Date.now();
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
      const app = appSettings();
      const open = [...mine.values()].length;
      if (!app.terminalEnabled || open >= app.terminalMaxSessions) {
        const error = app.terminalEnabled ? `max ${app.terminalMaxSessions} sessions (Settings)` : 'Terminal is turned off in Settings';
        return ws.send(JSON.stringify({ type: 'terminal.error', ref: m.ref, error }));
      }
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
const BROWSER_COMMANDS = new Set(['fans.state', 'fans.setConfig', 'fans.calibrate', 'fans.calibrateStop', 'fans.test', 'actions.list', 'action.run', 'processes.list', 'processes.end']);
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
    if (!hasPassword()) return json(res, 409, { error: 'no password yet, create one first' });
    if (typeof password !== 'string' || !checkPassword(password)) {
      if (++loginFails.count >= 5) { loginFails.until = Date.now() + 60e3; loginFails.count = 0; }
      audit('web', 'login.fail', String(req.headers['x-forwarded-for'] ?? ''));
      return json(res, 401, { error: 'wrong password' });
    }
    loginFails.count = 0;
    newSession(req, res);
    audit('web', 'login.ok', String(req.headers['x-forwarded-for'] ?? ''));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/setup' && req.method === 'POST') {
    // First visit only: create the password. Refused once one exists.
    if (hasPassword()) return json(res, 409, { error: 'password already set, log in instead' });
    if (!originOk(req)) return json(res, 403, { error: 'bad origin' });
    const { password } = await body(req);
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) return json(res, 400, { error: `use at least ${MIN_PASSWORD} characters` });
    setPassword(password);
    newSession(req, res);
    audit('web', 'password.created', String(req.headers['x-forwarded-for'] ?? ''));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/logout' && req.method === 'POST') {
    const sid = cookie(req, 'sid');
    if (sid) db.prepare('DELETE FROM sessions WHERE sid_hash = ?').run(sidHash(sid));
    res.setHeader('set-cookie', 'sid=; Path=/; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/auth') return json(res, 200, { loggedIn: loggedIn(req), setup: !hasPassword(), minPassword: MIN_PASSWORD });

  if (!loggedIn(req)) return json(res, 401, { error: 'login first' });
  if (req.method !== 'GET' && !originOk(req)) return json(res, 403, { error: 'bad origin' });

  if (p === '/api/agents') return json(res, 200, agentList());
  if (p === '/api/password' && req.method === 'POST') {
    const { current, next } = await body(req);
    if (typeof current !== 'string' || !checkPassword(current)) return json(res, 401, { error: 'current password is wrong' });
    if (typeof next !== 'string' || next.length < MIN_PASSWORD) return json(res, 400, { error: `use at least ${MIN_PASSWORD} characters` });
    setPassword(next);
    db.exec('DELETE FROM sessions'); // log out every device ...
    newSession(req, res);            // ... except this one
    audit('web', 'password.changed');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/sessions/logout-all' && req.method === 'POST') {
    db.exec('DELETE FROM sessions');
    audit('web', 'sessions.logout_all');
    return json(res, 200, { ok: true });
  }
  // Settings. "app" = core services (validated). "ui.*" = display choices (any JSON). auth.* is never exposed.
  const sm = p.match(/^\/api\/settings\/(app|ui\.[\w-]{1,40})$/);
  if (sm && req.method === 'GET') return json(res, 200, sm[1] === 'app' ? appSettings() : getJSON(sm[1]));
  if (sm && req.method === 'PUT') {
    let value = await body(req);
    if (sm[1] === 'app') {
      try { value = validateApp(value); } catch (e: any) { return json(res, 400, { error: e.message }); }
    }
    setJSON(sm[1], value);
    audit('web', 'settings.save', `${sm[1]} ${JSON.stringify(value).slice(0, 200)}`);
    return json(res, 200, sm[1] === 'app' ? appSettings() : { ok: true });
  }
  if (p === '/api/history') {
    // ?agent=..&minutes=60 -> about 300 points, evenly spaced
    const agent = url.searchParams.get('agent') ?? '';
    const minutes = Math.min(Number(url.searchParams.get('minutes') ?? 60), appSettings().historyHours * 60);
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
    // Pages: /login (public) and one URL per service (dashboard, only when logged in).
    // Every service page serves the same index.html; app.js shows the section that matches the URL.
    if (url.pathname === '/') return res.writeHead(302, { location: '/stats' }).end();
    if (PAGES.has(url.pathname) || url.pathname === '/index.html') {
      if (!loggedIn(req)) return res.writeHead(302, { location: `/login?next=${encodeURIComponent(url.pathname)}` }).end();
      url.pathname = '/index.html';
    } else if (url.pathname === '/login') {
      if (loggedIn(req)) return res.writeHead(302, { location: '/stats' }).end();
      url.pathname = '/login.html';
    }
    const file = vendor ? join(ROOT, vendor) : join(PUBLIC, normalize(url.pathname));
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
