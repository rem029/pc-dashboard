// Alert rule engine: pure functions (no database, no clock), so the tests can drive it step by step.
//   step(): rules + state + one PC's reading -> fired/resolved changes
//   isQuiet(): is this moment inside the quiet hours?
import type { Sample } from '../../shared/protocol.ts';
import { metricValue, type AlertRule } from '../../shared/alerts.ts';

// One rule on one PC. `since` = when the condition first went the other way (null = matches `firing`).
export type RuleState = { firing: boolean; since: number | null; firedAt: number };
export type Reading = { ts: number; agentId: string; online: boolean; sample: Sample | null };
export type Change = { rule: AlertRule; agentId: string; kind: 'fired' | 'resolved'; value: number | null; ts: number; firedAt: number };

export const stateKey = (ruleId: string, agentId: string) => `${ruleId}|${agentId}`;

// The rule's value + whether its condition holds; null = can't tell now (sensor missing, PC offline).
export function evaluate(rule: AlertRule, r: Reading): { value: number | null; holds: boolean } | null {
  if (rule.metric === 'pc.offline') return { value: r.online ? 0 : 1, holds: !r.online };
  if (!r.online || !r.sample) return null;
  const value = metricValue(r.sample, rule.metric);
  if (value == null) return null;
  return { value, holds: rule.op === '>' ? value > rule.value : value < rule.value };
}

// Runs every enabled rule that applies to this PC. Mutates `states`, returns what changed.
export function step(rules: AlertRule[], states: Map<string, RuleState>, r: Reading): Change[] {
  const out: Change[] = [];
  for (const rule of rules) {
    if (!rule.enabled || (rule.agent !== '*' && rule.agent !== r.agentId)) continue;
    const e = evaluate(rule, r);
    if (!e) continue;
    const key = stateKey(rule.id, r.agentId);
    const st = states.get(key) ?? { firing: false, since: null, firedAt: 0 };
    states.set(key, st);
    if (e.holds === st.firing) { st.since = null; continue; }
    st.since ??= r.ts;
    // A PC that comes back is "back online" at once; everything else must stay normal for forSec too.
    const hold = rule.metric === 'pc.offline' && !e.holds ? 0 : rule.forSec * 1000;
    if (r.ts - st.since < hold) continue;
    st.firing = e.holds;
    st.since = null;
    if (st.firing) st.firedAt = r.ts;
    out.push({ rule, agentId: r.agentId, kind: st.firing ? 'fired' : 'resolved', value: e.value, ts: r.ts, firedAt: st.firedAt });
  }
  return out;
}

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export type Quiet = { on: boolean; from: string; to: string; days: string }; // "HH:MM", days "Mon,Tue,..."

const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// Quiet hours may cross midnight ("22:00" to "07:00"): the night belongs to the day it started on.
// from == to = the whole day. `d` is local time of the machine core runs on.
export function isQuiet(d: Date, q: Quiet): boolean {
  if (!q.on) return false;
  const days = q.days.split(',');
  const now = d.getHours() * 60 + d.getMinutes();
  const from = minutes(q.from), to = minutes(q.to);
  const today = DAYS[d.getDay()], yesterday = DAYS[(d.getDay() + 6) % 7];
  if (from === to) return days.includes(today);
  if (from < to) return now >= from && now < to && days.includes(today);
  if (now >= from) return days.includes(today);
  if (now < to) return days.includes(yesterday);
  return false;
}
