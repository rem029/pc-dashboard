// PoC 3: own web terminal. node-pty (bash) <-> WebSocket <-> xterm.js.
// Run: node poc/terminal.ts   then open the printed URL (127.0.0.1 only).
// PoC auth = random token in the URL + Origin check. Real login comes in phase 3.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';
import pty from 'node-pty';

const PORT = 8301;
const TOKEN = randomBytes(16).toString('hex');
const nm = (p: string) => readFileSync(new URL(`../node_modules/${p}`, import.meta.url));

const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<link rel=stylesheet href=/xterm.css>
<style>html,body{margin:0;height:100%;background:#0d1117}#t{height:100%}</style>
<div id=t></div>
<script src=/xterm.js></script><script src=/fit.js></script>
<script>
  const term = new Terminal({ cursorBlink: true, fontSize: 14, theme: { background: '#0d1117' } });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit); term.open(document.getElementById('t')); fit.fit();
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/pty' + location.search);
  const size = () => ws.send(JSON.stringify({ t: 'resize', cols: term.cols, rows: term.rows }));
  ws.onopen = size;
  ws.onmessage = (e) => term.write(e.data);
  ws.onclose = () => term.write('\\r\\n[closed]\\r\\n');
  term.onData((d) => ws.send(JSON.stringify({ t: 'in', d })));
  addEventListener('resize', () => { fit.fit(); size(); });
</script>`;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const files: Record<string, [Buffer | string, string]> = {
    '/': [PAGE, 'text/html'],
    '/xterm.js': [nm('@xterm/xterm/lib/xterm.js'), 'text/javascript'],
    '/xterm.css': [nm('@xterm/xterm/css/xterm.css'), 'text/css'],
    '/fit.js': [nm('@xterm/addon-fit/lib/addon-fit.js'), 'text/javascript'],
  };
  const f = files[url.pathname];
  if (!f) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': f[1] }).end(f[0]);
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const okOrigin = [`http://127.0.0.1:${PORT}`, ...(process.env.ALLOW_ORIGIN ?? '').split(',').filter(Boolean)].includes(req.headers.origin ?? '');
  if (url.pathname !== '/pty' || url.searchParams.get('k') !== TOKEN || !okOrigin) {
    console.log('rejected', req.headers.origin, url.pathname);
    return sock.destroy();
  }
  wss.handleUpgrade(req, sock, head, (ws) => {
    const shell = pty.spawn(process.env.SHELL || 'bash', [], {
      name: 'xterm-256color', cols: 80, rows: 24, cwd: process.env.HOME, env: process.env,
    });
    console.log(`session start pid=${shell.pid}`);
    shell.onData((d) => ws.readyState === ws.OPEN && ws.send(d));
    shell.onExit(() => ws.close());
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'in') shell.write(m.d);
      if (m.t === 'resize') shell.resize(m.cols, m.rows);
    });
    ws.on('close', () => { shell.kill(); console.log(`session end pid=${shell.pid}`); });
  });
});

server.listen(PORT, '127.0.0.1', () => console.log(`open http://127.0.0.1:${PORT}/?k=${TOKEN}`));
