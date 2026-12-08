// Alert emails over SMTP (nodemailer), settings in core section "email" (Settings → Email (SMTP)).
// Rate limits, so a flapping sensor can't flood the inbox:
//   one email per rule + PC + kind (fired / back to normal) per 10 min, at most 20 per hour in total.
import nodemailer from 'nodemailer';
import { logger } from '../../shared/log.ts';
import { core } from './settings.ts';
import { ALLOW_ORIGIN } from './env.ts';

const log = logger('mail');
const PER_KEY_MS = 10 * 60e3;
const MAX_PER_HOUR = 20;
const lastByKey = new Map<string, number>();
let sentTimes: number[] = [];

export type Mail = { subject: string; lines: string[]; kind: 'fired' | 'resolved' | 'test' };

// Why email can't be sent now, or null when it can.
export function notReady(): string | null {
  const e = core('email');
  if (!e.enabled) return 'email is off (Settings → Email (SMTP))';
  if (!e.host || !e.from || !e.to) return 'email settings incomplete: server, From and Send to are needed';
  return null;
}

// Checks (and counts) the rate limits. key = rule|PC|kind.
export function allowed(key: string, now = Date.now()): string | null {
  sentTimes = sentTimes.filter((t) => now - t < 3600e3);
  const last = lastByKey.get(key);
  if (last && now - last < PER_KEY_MS) return 'skipped: same alert emailed less than 10 min ago';
  if (sentTimes.length >= MAX_PER_HOUR) return `skipped: ${MAX_PER_HOUR} emails in the last hour`;
  lastByKey.set(key, now);
  sentTimes.push(now);
  return null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const COLOR = { fired: '#ff6464', resolved: '#6fdc8c', test: '#8fd3ff' };

// Sends one email. Returns 'sent to …' or throws with the SMTP server's answer.
export async function send(m: Mail): Promise<string> {
  const e = core('email');
  const link = ALLOW_ORIGIN.find((o) => o.startsWith('https://')) ?? ALLOW_ORIGIN[0];
  const lines = link ? [...m.lines, '', `Open the dashboard: ${link}/alerts`] : m.lines;
  const transport = nodemailer.createTransport({
    host: String(e.host), port: Number(e.port),
    secure: e.security === 'tls',                 // TLS from the start (465)
    requireTLS: e.security === 'starttls',        // refuse to send in plain text when STARTTLS was asked for
    ignoreTLS: e.security === 'none',
    auth: e.user ? { user: String(e.user), pass: String(e.password) } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  const to = String(e.to).split(',').map((x) => x.trim()).filter(Boolean);
  try {
    await transport.sendMail({
      from: String(e.from), to,
      subject: `${e.subjectPrefix ? `${e.subjectPrefix} ` : ''}${m.subject}`,
      text: lines.join('\n'),
      html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5">
<div style="border-left:6px solid ${COLOR[m.kind]};padding:4px 12px"><b>${esc(m.subject)}</b></div>
${m.lines.map((l) => `<p style="margin:8px 0">${esc(l)}</p>`).join('\n')}
${link ? `<p><a href="${esc(link)}/alerts">Open the dashboard</a></p>` : ''}</div>`,
    });
  } catch (err: any) {
    log.warn(`send to ${to.join(', ')} failed`, err.message);
    throw new Error(err.response ? `${err.message} (server said: ${err.response})` : err.message);
  } finally {
    transport.close();
  }
  return `sent to ${to.join(', ')}`;
}
