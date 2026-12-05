// Login: one password, created on the first visit (setup), stored as scrypt hash + salt (settings auth.password).
// Sessions: a random id in an HttpOnly cookie; only its SHA-256 is stored (table sessions), so they survive restarts.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual, scryptSync, createHash } from 'node:crypto';
import { db } from './db.ts';
import { getJSON, setJSON, core } from './settings.ts';
import { cookie } from './http.ts';
import { ALLOW_ORIGIN } from './env.ts';

export const MIN_PASSWORD = 3;
const fails = { count: 0, until: 0 }; // 5 wrong passwords -> 1 minute pause (all clients)

export const hasPassword = () => !!getJSON('auth.password');

export function setPassword(pw: string) {
  if (pw.length < MIN_PASSWORD) throw new Error(`use at least ${MIN_PASSWORD} characters`);
  const salt = randomBytes(16).toString('hex');
  setJSON('auth.password', { salt, hash: scryptSync(pw, salt, 64).toString('hex') });
}

export function checkPassword(given: unknown): boolean {
  const stored = getJSON('auth.password');
  if (!stored || typeof given !== 'string') return false;
  const a = scryptSync(given, stored.salt, 64), b = Buffer.from(stored.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// Login attempt with rate limiting. Returns an error message, or null when the password is right.
export function tryLogin(given: unknown): string | null {
  if (Date.now() < fails.until) return 'too many tries, wait a minute';
  if (checkPassword(given)) { fails.count = 0; return null; }
  if (++fails.count >= 5) { fails.until = Date.now() + 60e3; fails.count = 0; }
  return 'wrong password';
}

const hash = (sid: string) => createHash('sha256').update(sid).digest('hex');

export function newSession(req: IncomingMessage, res: ServerResponse) {
  const sid = randomBytes(32).toString('base64url');
  const hours = core('auth').sessionHours as number;
  db.prepare('INSERT INTO sessions (sid_hash, expires) VALUES (?, ?)').run(hash(sid), Date.now() + hours * 3600e3);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('set-cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${hours * 3600}${secure}`);
}

export function endSession(req: IncomingMessage, res: ServerResponse) {
  const sid = cookie(req, 'sid');
  if (sid) db.prepare('DELETE FROM sessions WHERE sid_hash = ?').run(hash(sid));
  res.setHeader('set-cookie', 'sid=; Path=/; Max-Age=0');
}

export const endAllSessions = () => db.exec('DELETE FROM sessions');
export const pruneSessions = () => db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());

export function loggedIn(req: IncomingMessage): boolean {
  const sid = cookie(req, 'sid');
  if (!sid) return false;
  const row = db.prepare('SELECT expires FROM sessions WHERE sid_hash = ?').get(hash(sid)) as { expires: number } | undefined;
  return !!row && row.expires > Date.now();
}

// Browsers must come from our own page (stops other sites from driving the terminal or the API).
export function originOk(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const host = new URL(origin).host;
    return host === req.headers.host || host === req.headers['x-forwarded-host'] || ALLOW_ORIGIN.includes(origin);
  } catch { return false; }
}
