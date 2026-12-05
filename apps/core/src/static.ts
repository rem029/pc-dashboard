// Pages and files: /login (public), one URL per service (same index.html, logged in only), /public files,
// fonts from @fontsource and xterm from node_modules.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { loggedIn } from './auth.ts';
import { ROOT } from './env.ts';

const PUBLIC = join(ROOT, 'apps/core/public');
const PAGES = new Set(['/stats', '/processes', '/fans', '/terminal', '/actions', '/settings']);
const MIME: Record<string, string> = { '.woff2': 'font/woff2', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const VENDOR: Record<string, string> = {
  '/vendor/xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js',
  '/vendor/xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
  '/vendor/fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js',
};

const redirect = (res: ServerResponse, to: string) => res.writeHead(302, { location: to }).end();

export function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL) {
  let path = url.pathname;
  const font = path.match(/^\/fonts\/([a-z-]+)\/([\w-]+\.woff2)$/);
  if (font) {
    const f = join(ROOT, 'node_modules/@fontsource', font[1], 'files', font[2]);
    if (!existsSync(f)) return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'max-age=604800' }).end(readFileSync(f));
  }
  if (path === '/') return redirect(res, '/stats');
  if (PAGES.has(path) || path === '/index.html') {
    if (!loggedIn(req)) return redirect(res, `/login?next=${encodeURIComponent(path)}`);
    path = '/index.html';
  } else if (path === '/login') {
    if (loggedIn(req)) return redirect(res, '/stats');
    path = '/login.html';
  }
  const vendor = VENDOR[path];
  const file = vendor ? join(ROOT, vendor) : join(PUBLIC, normalize(path));
  if ((!vendor && !file.startsWith(PUBLIC + '/')) || !existsSync(file)) return res.writeHead(404).end('not found');
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(readFileSync(file));
}
