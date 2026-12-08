// Web Push: alert notifications on devices that turned them on (Alerts page), also when no page is open.
// Core POSTs an encrypted message to the browser vendor's push service (Google for Chrome, Mozilla for Firefox,
// Apple for Safari), which wakes the service worker (apps/web/public/sw.js). Only node:crypto, no web-push package:
//   message encryption = RFC 8291 (aes128gcm), sender identity = VAPID (RFC 8292, ES256 JWT).
// VAPID keys: made on first use, settings key auth.vapid (auth.* is never sent to browsers; only the public key is).
// Devices: table push_subs. A device the push service no longer knows (404 / 410) is removed.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { logger } from '../../shared/log.ts';
import type { PushSub } from '../../shared/alerts.ts';
import { db } from './db.ts';
import { core, getJSON, setJSON } from './settings.ts';

const log = logger('push');
const VAPID_KEY = 'auth.vapid';
const PROJECT_URL = 'https://github.com/rem029/pc-dashboard';

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url');

// ---------- RFC 8291 ----------
// One record: salt(16) | record size(4) | key id length(1) | sender public key(65) | AES-128-GCM(payload | 0x02).
// `fixed` is only for the unit test (RFC example values).
export function encrypt(payload: Buffer, uaPublic: Buffer, authSecret: Buffer, fixed?: { asPrivate: Buffer; salt: Buffer }): Buffer {
  const ecdh = createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.asPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(uaPublic), authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

// ---------- VAPID ----------
type Vapid = { publicKey: string; privateJwk: Record<string, string> };

function vapid(): Vapid {
  const stored = getJSON(VAPID_KEY);
  if (stored?.publicKey && stored?.privateJwk) return stored;
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' }) as Record<string, string>;
  const v = { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])), privateJwk: jwk };
  setJSON(VAPID_KEY, v);
  log.info('VAPID keys created');
  return v;
}
export const publicKey = () => vapid().publicKey;

// Authorization header for one push service. sub = who to contact about this sender: the email From, or the project.
export function vapidAuth(endpoint: string, now = Date.now(), v = vapid()): string {
  const from = String(core('email').from ?? '').match(/[^\s<>]+@[^\s<>]+/)?.[0];
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: from ? `mailto:${from}` : PROJECT_URL })));
  const key = createPrivateKey({ key: v.privateJwk as any, format: 'jwk' });
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.publicKey}`;
}

// ---------- devices ----------
type Row = { id: number; endpoint: string; p256dh: string; auth: string; label: string; created: number; last_ts: number | null; last_result: string | null };
const toSub = (r: Row): PushSub => ({ id: r.id, endpoint: r.endpoint, label: r.label, created: r.created, lastTs: r.last_ts, lastResult: r.last_result });

export const listSubs = (): PushSub[] => (db.prepare('SELECT * FROM push_subs ORDER BY created').all() as Row[]).map(toSub);

// body = { subscription: PushSubscription.toJSON(), label, replaces? } (replaces = old endpoint, from sw.js on a key change)
export function subscribe(body: any): PushSub {
  const s = body?.subscription;
  const endpoint = String(s?.endpoint ?? '');
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new Error('subscription endpoint missing'); }
  if (url.protocol !== 'https:' || endpoint.length > 2000) throw new Error('subscription endpoint must be an https URL');
  const p256dh = unb64u(String(s?.keys?.p256dh ?? ''));
  const auth = unb64u(String(s?.keys?.auth ?? ''));
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) throw new Error('subscription keys are not valid');
  const old = typeof body.replaces === 'string' ? db.prepare('SELECT label FROM push_subs WHERE endpoint = ?').get(body.replaces) as { label: string } | undefined : undefined;
  const label = String(body.label ?? old?.label ?? '').trim().slice(0, 60) || 'Unnamed device';
  if (old) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(body.replaces);
  db.prepare(`INSERT INTO push_subs (endpoint, p256dh, auth, label, created) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`)
    .run(endpoint, b64u(p256dh), b64u(auth), label, Date.now());
  return toSub(db.prepare('SELECT * FROM push_subs WHERE endpoint = ?').get(endpoint) as Row);
}

export function removeSub(id: number): PushSub | null {
  const row = db.prepare('SELECT * FROM push_subs WHERE id = ?').get(id) as Row | undefined;
  if (!row) return null;
  db.prepare('DELETE FROM push_subs WHERE id = ?').run(id);
  return toSub(row);
}

// ---------- sending ----------
export type PushMsg = { title: string; body: string; tag: string; kind: 'fired' | 'resolved' | 'test'; url: string };

// Sends to one device. Returns 'sent', 'gone (removed)' or 'failed: …' and stores it as the device's last result.
async function pushOne(r: Row, m: PushMsg): Promise<string> {
  let result: string;
  try {
    const payload = Buffer.from(JSON.stringify({ ...m, body: m.body.slice(0, 1000) }));
    const res = await fetch(r.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: vapidAuth(r.endpoint), ttl: String(24 * 3600), urgency: 'high',
        'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(encrypt(payload, unb64u(r.p256dh), unb64u(r.auth))),
    });
    if (res.status === 404 || res.status === 410) {
      db.prepare('DELETE FROM push_subs WHERE id = ?').run(r.id);
      log.info(`${r.label}: push service says the subscription is gone, removed`);
      return 'gone (removed)';
    }
    result = res.ok ? 'sent' : `failed: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`.trim();
  } catch (e: any) {
    result = `failed: ${e.name === 'TimeoutError' ? 'no answer in 10 s' : e.message}`;
  }
  if (result !== 'sent') log.warn(`${r.label}: ${result}`);
  db.prepare('UPDATE push_subs SET last_ts = ?, last_result = ? WHERE id = ?').run(Date.now(), result, r.id);
  return result;
}

// Sends to every device (or one, by id). Returns one line for the alerts log.
export async function push(m: PushMsg, onlyId?: number): Promise<string> {
  const rows = (onlyId == null
    ? db.prepare('SELECT * FROM push_subs').all()
    : db.prepare('SELECT * FROM push_subs WHERE id = ?').all(onlyId)) as Row[];
  if (!rows.length) return onlyId == null ? 'no devices' : 'device not found';
  const results = await Promise.all(rows.map((r) => pushOne(r, m)));
  const failed = rows.map((r, i) => [r.label, results[i]]).filter(([, x]) => x !== 'sent');
  if (onlyId != null) return results[0];
  const n = rows.length - failed.length;
  return `sent to ${n} of ${rows.length} device${rows.length === 1 ? '' : 's'}${failed.length ? ` (${failed.map(([l, x]) => `${l}: ${x}`).join('; ')})` : ''}`;
}
