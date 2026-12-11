// Core: web UI + REST + WebSocket. Agents dial in on /agent (token); browsers log in and use /ws.
//   env.ts bootstrap · db.ts SQLite + migrations · settings.ts sections · auth.ts login/sessions · audit.ts
//   agents.ts agent hub · browsers.ts live WS + terminal relay · history.ts samples + rollups
//   registry.ts registered PCs + tokens · alerts.ts + alertEngine.ts alert rules · push.ts + mail.ts delivery
//   updates.ts release check · routes.ts REST · static.ts pages/files
// Run: AGENT_TOKEN=... node apps/core/src/main.ts  (the login password is created in the UI on first visit)
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { logger } from '../../shared/log.ts';
import { db } from './db.ts';
import { PORT, HOST, AGENT_TOKEN } from './env.ts';
import { loggedIn, originOk, pruneSessions } from './auth.ts';
import { onAgentSocket } from './agents.ts';
import { agentForToken } from './registry.ts';
import { onBrowserSocket } from './browsers.ts';
import { rollup, prune } from './history.ts';
import { startAlerts } from './alerts.ts';
import { startUpdateChecks } from './updates.ts';
import { pruneNetLog, startNetLog } from './netlog.ts';
import { api } from './routes.ts';
import { serveStatic } from './static.ts';
import { mcp } from './mcp.ts';
import { display } from './display.ts';

const log = logger('core');
if (!process.env.AGENT_TOKEN) log.warn('AGENT_TOKEN not set, using the dev token (fine on 127.0.0.1 only)');

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    if (url.pathname === '/api/display') return await display(req, res, url);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname === '/mcp') return await mcp(req, res);
    serveStatic(req, res, url);
  } catch (e: any) {
    log.error(`${req.method} ${url.pathname}`, e);
    if (!res.headersSent) res.writeHead(500).end('server error');
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/agent') {
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const registered = token ? agentForToken(token) : null;
    if (registered || token === AGENT_TOKEN) {
      return wss.handleUpgrade(req, sock, head, (ws) => onAgentSocket(ws, registered));
    }
  }
  if (url.pathname === '/ws' && loggedIn(req) && originOk(req)) {
    return wss.handleUpgrade(req, sock, head, onBrowserSocket);
  }
  log.warn(`rejected upgrade ${url.pathname}`, req.headers.origin ?? '');
  sock.destroy();
});

// Background jobs: minute averages every minute, pruning every 10 minutes.
const safely = (name: string, fn: () => void) => () => { try { fn(); } catch (e) { log.error(`${name} failed`, e); } };
setInterval(safely('rollup', rollup), 60e3);
setInterval(safely('prune', () => { prune(); pruneSessions(); pruneNetLog(); }), 10 * 60e3);
safely('rollup', rollup)();
startAlerts();
startUpdateChecks();
startNetLog();

server.listen(PORT, HOST, () => log.info(`core on http://${HOST}:${PORT}`));

// systemd / docker stop: close the database cleanly (as PID 1 in a container, Node ignores SIGTERM without this).
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    log.info(`${sig}: stopping`);
    try { db.close(); } catch (e) { log.error('db close failed', e); }
    process.exit(0);
  });
}
