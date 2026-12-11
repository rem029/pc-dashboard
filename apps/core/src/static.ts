// Pages and files from the web UI build (apps/web/dist, made by `npm run build`):
// /login (public), one URL per page (same index.html, logged in only), /assets/* (hashed names, cached),
// files from apps/web/public (sw.js, manifest, icons: public, never cached, so a new sw.js is picked up).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { loggedIn } from './auth.ts';
import { ROOT } from './env.ts';
import { logger } from '../../shared/log.ts';

const log = logger('static');
const DIST = join(ROOT, 'apps/web/dist');
const PAGES = new Set(['/stats', '/processes', '/network', '/fans', '/stress', '/terminal', '/remote', '/actions', '/alerts', '/settings']);
const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
if (!existsSync(join(DIST, 'index.html'))) log.error(`no web UI build in ${DIST}: run "npm run build"`);

const redirect = (res: ServerResponse, to: string) => res.writeHead(302, { location: to }).end();

export function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL) {
  let path = url.pathname;
  if (path === '/') return redirect(res, '/stats');
  if (PAGES.has(path) || path === '/index.html') {
    if (!loggedIn(req)) return redirect(res, `/login?next=${encodeURIComponent(path)}`);
    path = '/index.html';
  } else if (path === '/login') {
    if (loggedIn(req)) return redirect(res, '/stats');
    path = '/login.html';
  }
  const file = join(DIST, normalize(path));
  if (!file.startsWith(DIST + '/') || !existsSync(file)) {
    if (path === '/index.html' || path === '/login.html') return res.writeHead(503).end('web UI not built: run "npm run build"');
    return res.writeHead(404).end('not found');
  }
  // Files in /assets/ have a content hash in their name: cache them for good. Pages: always ask.
  const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': cache }).end(readFileSync(file));
}
