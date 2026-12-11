// Alerts in core: rules (settings key alerts.rules), the engine run on every sample + a 1 s offline check,
// delivery, and the log (table alerts_log + audit log).
// Delivery ("Browser" channel): open pages (WS { type: 'alert' }) + Web Push to devices that turned it on (push.ts);
// "Email" channel: mail.ts.
import { logger } from '../../shared/log.ts';
import { METRICS, STARTER_RULES, metricUnit, validateRules, type AlertEvent, type AlertLogRow, type AlertRule, type Firing } from '../../shared/alerts.ts';
import { db } from './db.ts';
import { audit } from './audit.ts';
import { core, getJSON, setJSON } from './settings.ts';
import { agentLabels, agentList, onSample, toBrowsers } from './agents.ts';
import { allowed, notReady, send } from './mail.ts';
import { push } from './push.ts';
import { isQuiet, stateKey, step, type Change, type Reading, type RuleState } from './alertEngine.ts';

const log = logger('alerts');
const RULES_KEY = 'alerts.rules';
const states = new Map<string, RuleState>();
const firing = new Map<string, Firing>();   // stateKey -> what the page shows
const seen = new Set<string>();             // PCs seen since core started: the offline rule watches these
let rules: AlertRule[] = loadRules();

function loadRules(): AlertRule[] {
  const stored = getJSON(RULES_KEY);
  if (stored === null) {
    setJSON(RULES_KEY, STARTER_RULES);       // first start: the starter rules, the user can change them
    log.info('starter rules created');
    return STARTER_RULES;
  }
  try { return validateRules(stored); } catch (e) {
    log.error(`stored rules are invalid, alerts are off until they are saved again`, e);
    return [];
  }
}

export const getRules = () => rules;

// Replaces the whole list. A changed or removed rule forgets its state (no "back to normal" for it).
export function saveRules(input: unknown): AlertRule[] {
  const next = validateRules(input);
  const before = new Map(rules.map((r) => [r.id, JSON.stringify(r)]));
  const after = new Map(next.map((r) => [r.id, JSON.stringify(r)]));
  for (const key of [...states.keys()]) {
    const id = key.split('|')[0];
    if (before.get(id) !== after.get(id)) { states.delete(key); firing.delete(key); }
  }
  rules = next;
  setJSON(RULES_KEY, rules);
  sendFiring();
  return rules;
}

export function firingList(): Firing[] {
  return [...firing.values()].sort((a, b) => b.since - a.since);
}
const sendFiring = () => toBrowsers({ type: 'alerts.firing', firing: firingList() });

export function readLog(limit = 50): AlertLogRow[] {
  return db.prepare('SELECT ts, agent, rule_id, kind, value, title, text, channels FROM alerts_log ORDER BY ts DESC LIMIT ?').all(limit) as AlertLogRow[];
}

// ---------- texts ----------
function metricName(metric: string, agentId: string): string {
  const labels = agentLabels(agentId);
  if (metric.startsWith('fan:')) {
    const id = metric.slice(4);
    return getJSON('ui.fans')?.labels?.[id] || (id === 'gpu' ? 'GPU fans' : labels?.fans[id] ?? id);
  }
  if (metric.startsWith('nvme:')) {
    const id = metric.slice(5);
    return getJSON('ui.specs')?.[agentId]?.values?.[id] || getJSON('ui.drives')?.labels?.[id] || labels?.nvme[id] || id;
  }
  return METRICS.find((m) => m.id === metric)?.label ?? metric;
}
const fmt = (v: number | null, metric: string) => {
  if (v == null) return '–';
  const unit = metricUnit(metric);
  return `${Math.round(v)}${unit === '%' ? '' : ' '}${unit}`;
};
const duration = (sec: number) => (sec >= 120 && sec % 60 === 0 ? `${sec / 60} min` : `${sec} s`);

export function describe(c: Change): { title: string; text: string } {
  const { rule, agentId, kind, value } = c;
  const title = kind === 'fired' ? `${rule.name} on ${agentId}` : `Back to normal: ${rule.name} on ${agentId}`;
  if (rule.metric === 'pc.offline') {
    return { title, text: kind === 'fired' ? `${agentId} has not reported for ${duration(rule.forSec)}.` : `${agentId} is back online.` };
  }
  const name = metricName(rule.metric, agentId);
  const limit = `${rule.op === '>' ? 'above' : 'below'} ${fmt(rule.value, rule.metric)}`;
  const text = kind === 'fired'
    ? `${name} is ${fmt(value, rule.metric)} (${limit}${rule.forSec ? ` for ${duration(rule.forSec)}` : ''}).`
    : `${name} is ${fmt(value, rule.metric)} again (alert was ${limit}).`;
  return { title, text };
}

// ---------- delivery ----------
const insertLog = db.prepare('INSERT INTO alerts_log (ts, agent, rule_id, kind, value, title, text, channels) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

function quietNow(): boolean {
  const q = core('alerts');
  return isQuiet(new Date(), { on: q.quietOn as boolean, from: q.quietFrom as string, to: q.quietTo as string, days: q.quietDays as string });
}

function deliver(c: Change) {
  const { title, text } = describe(c);
  const quiet = !c.rule.ignoreQuiet && quietNow();
  const key = stateKey(c.rule.id, c.agentId);
  if (c.kind === 'fired') firing.set(key, { ruleId: c.rule.id, agentId: c.agentId, since: c.ts, title, text });
  else firing.delete(key);

  // Open pages always get it (the Alerts page lists it); the toast only for rules with browser on.
  const event: AlertEvent & { toast: boolean } = { ts: c.ts, agentId: c.agentId, ruleId: c.rule.id, kind: c.kind, value: c.value, title, text, quiet, toast: c.rule.channels.browser };
  toBrowsers({ type: 'alert', event });
  sendFiring();

  audit('alerts', `alert.${c.kind}`, `${title}: ${text}${quiet ? ' (quiet hours)' : ''}`);
  // The log row is written once push + email are out (or failed), so it says what happened.
  Promise.all([pushFor(c, title, text, quiet), emailFor(c, title, text, quiet)]).then(([pushed, email]) => {
    const channels = { browser: c.rule.channels.browser ? (quiet ? 'quiet hours: open pages only' : 'open pages') : 'off', push: pushed, email };
    insertLog.run(c.ts, c.agentId, c.rule.id, c.kind, c.value, title, text, JSON.stringify(channels));
    toBrowsers({ type: 'alerts.logged' });
  }).catch((e) => log.error(`logging ${c.rule.id} on ${c.agentId} failed`, e));
}

// What happened with the push notifications for this alert (shown in the log).
async function pushFor(c: Change, title: string, text: string, quiet: boolean): Promise<string> {
  if (!c.rule.channels.browser) return 'off';
  if (quiet) return 'quiet hours: not sent';
  return push({ title, body: text, tag: stateKey(c.rule.id, c.agentId), kind: c.kind, url: '/alerts' });
}

// What happened with the email for this alert (shown in the log).
async function emailFor(c: Change, title: string, text: string, quiet: boolean): Promise<string> {
  if (!c.rule.channels.email) return 'off';
  if (quiet) return 'quiet hours: not sent';
  const why = notReady() ?? allowed(`${c.rule.id}|${c.agentId}|${c.kind}`);
  if (why) return why;
  const lines = [text, `PC: ${c.agentId}`, `Time: ${new Date(c.ts).toLocaleString()}`];
  if (c.kind === 'resolved') lines.push(`Started: ${new Date(c.firedAt).toLocaleString()}`);
  try { return await send({ subject: title, lines, kind: c.kind }); }
  catch (e: any) { return `failed: ${e.message}`; }
}

// "Send test email" on the Alerts page: no rate limit; throws with the server's answer so the page can show it.
export async function sendTestEmail(): Promise<string> {
  const why = notReady();
  if (why) throw new Error(why);
  const title = 'Test email';
  const text = 'If you can read this, alert emails work.';
  const result = await send({ subject: title, lines: [text, `Time: ${new Date().toLocaleString()}`], kind: 'test' });
  insertLog.run(Date.now(), '', 'test', 'test', null, title, text, JSON.stringify({ email: result }));
  audit('web', 'alert.test_email', result);
  toBrowsers({ type: 'alerts.logged' });
  return result;
}

function run(r: Reading) {
  for (const c of step(rules, states, r)) {
    try { deliver(c); } catch (e) { log.error(`delivering ${c.rule.id} on ${c.agentId} failed`, e); }
  }
}

// A test the user starts from the Alerts page: goes through the same path as a real alert, logged as rule "test".
// Also pushed to every device with notifications on (no quiet hours: the user asked for it).
export async function sendTest(agentId: string) {
  const ts = Date.now();
  const title = `Test alert from ${agentId || 'the dashboard'}`;
  const text = 'If you see this, alerts reach this device.';
  toBrowsers({ type: 'alert', event: { ts, agentId, ruleId: 'test', kind: 'fired', value: null, title, text, quiet: false, toast: true } });
  audit('web', 'alert.test', agentId);
  const pushed = await push({ title, body: text, tag: 'test', kind: 'test', url: '/alerts' });
  insertLog.run(ts, agentId, 'test', 'test', null, title, text, JSON.stringify({ browser: 'open pages', push: pushed }));
  toBrowsers({ type: 'alerts.logged' });
}

// ---------- start ----------
export function startAlerts() {
  onSample((agentId, sample) => {
    seen.add(agentId);
    run({ ts: Date.now(), agentId, online: true, sample });
  });
  // PCs that stopped sending: only the offline rule can fire for them (other metrics wait).
  setInterval(() => {
    const online = new Set(agentList().map((a) => a.id));
    for (const agentId of seen) if (!online.has(agentId)) run({ ts: Date.now(), agentId, online: false, sample: null });
  }, 1000);
  log.info(`${rules.filter((r) => r.enabled).length} of ${rules.length} rules on`);
}
