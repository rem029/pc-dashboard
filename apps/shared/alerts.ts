// Alerts: rules the user defines, what they measure, and what core sends when one fires or resolves.
// Used by core (engine + storage), the web UI (rules editor, toasts) and the tests.
import type { Sample } from './protocol.ts';

export type Op = '>' | '<';
export type Channels = { browser: boolean; email: boolean };

export type AlertRule = {
  id: string;
  name: string;
  enabled: boolean;
  agent: string;          // '*' = every PC, else one agent id
  metric: string;         // see METRICS; per-device ones: 'fan:<id>', 'nvme:<id>'
  op: Op;
  value: number;          // threshold (ignored for pc.offline)
  forSec: number;         // the condition must hold this long before it fires (and be gone this long to resolve)
  channels: Channels;
  ignoreQuiet: boolean;   // true = also sent during quiet hours (critical rules)
};

// Fixed metrics. Fans and drives come from the PC's own sample ('fan:<id>' rpm, 'nvme:<id>' °C).
export const METRICS: { id: string; label: string; unit: string }[] = [
  { id: 'cpu.temp', label: 'CPU temperature', unit: '°C' },
  { id: 'cpu.usage', label: 'CPU usage', unit: '%' },
  { id: 'gpu.junction', label: 'GPU hotspot (junction)', unit: '°C' },
  { id: 'gpu.edge', label: 'GPU temperature (edge)', unit: '°C' },
  { id: 'gpu.usage', label: 'GPU usage', unit: '%' },
  { id: 'mem.pct', label: 'RAM used', unit: '%' },
  { id: 'vram.pct', label: 'VRAM used', unit: '%' },
  { id: 'pc.offline', label: 'PC offline', unit: '' },
];

export function metricUnit(metric: string): string {
  if (metric.startsWith('fan:')) return 'rpm';
  if (metric.startsWith('nvme:')) return '°C';
  return METRICS.find((m) => m.id === metric)?.unit ?? '';
}

const pctOf = (used: number | null | undefined, total: number | null | undefined) =>
  used == null || !total ? null : (used / total) * 100;

// The metric's current value in a sample; null = not measured on this PC (the rule then waits).
export function metricValue(s: Sample, metric: string): number | null {
  switch (metric) {
    case 'cpu.temp': return s.cpu.temp;
    case 'cpu.usage': return s.cpu.usage;
    case 'gpu.junction': return s.gpu?.junction ?? null;
    case 'gpu.edge': return s.gpu?.edge ?? null;
    case 'gpu.usage': return s.gpu?.usage ?? null;
    case 'mem.pct': return pctOf(s.mem.usedGb, s.mem.totalGb);
    case 'vram.pct': return pctOf(s.gpu?.vramUsedGb, s.gpu?.vramTotalGb);
  }
  if (metric.startsWith('fan:')) return s.fans[metric.slice(4)] ?? null;
  if (metric.startsWith('nvme:')) return s.nvme[metric.slice(5)] ?? null;
  return null;
}

export const STARTER_RULES: AlertRule[] = [
  { id: 'cpu-hot', name: 'CPU very hot', enabled: true, agent: '*', metric: 'cpu.temp', op: '>', value: 95, forSec: 30, channels: { browser: true, email: true }, ignoreQuiet: true },
  { id: 'gpu-hot', name: 'GPU hotspot very hot', enabled: true, agent: '*', metric: 'gpu.junction', op: '>', value: 105, forSec: 30, channels: { browser: true, email: true }, ignoreQuiet: true },
  { id: 'pc-offline', name: 'PC offline', enabled: true, agent: '*', metric: 'pc.offline', op: '>', value: 0, forSec: 120, channels: { browser: true, email: true }, ignoreQuiet: false },
];

export const MAX_RULES = 50;

// Checks a whole rules list from the browser. Throws with every problem in one message.
export function validateRules(input: unknown): AlertRule[] {
  if (!Array.isArray(input)) throw new Error('rules must be a list');
  if (input.length > MAX_RULES) throw new Error(`at most ${MAX_RULES} rules`);
  const errors: string[] = [];
  const ids = new Set<string>();
  const out = input.map((r: any, i): AlertRule => {
    const where = `rule ${i + 1}${typeof r?.name === 'string' && r.name ? ` (${r.name})` : ''}`;
    const bad = (msg: string) => errors.push(`${where}: ${msg}`);
    if (!r || typeof r !== 'object') { bad('not a rule'); return r; }
    if (typeof r.id !== 'string' || !/^[\w-]{1,40}$/.test(r.id)) bad('bad id');
    else if (ids.has(r.id)) bad('id used twice');
    else ids.add(r.id);
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > 60) bad('name: 1-60 characters');
    if (typeof r.agent !== 'string' || !r.agent || r.agent.length > 100) bad('pick a PC');
    if (typeof r.metric !== 'string' || !(METRICS.some((m) => m.id === r.metric) || /^(fan|nvme):[\w.-]{1,80}$/.test(r.metric))) bad('pick what to watch');
    if (r.op !== '>' && r.op !== '<') bad('above or below');
    if (typeof r.value !== 'number' || !Number.isFinite(r.value) || Math.abs(r.value) > 100_000) bad('threshold must be a number');
    if (!Number.isInteger(r.forSec) || r.forSec < 0 || r.forSec > 86_400) bad('"for" must be 0-86400 seconds');
    if (typeof r.enabled !== 'boolean' || typeof r.ignoreQuiet !== 'boolean') bad('on/off switches missing');
    if (!r.channels || typeof r.channels.browser !== 'boolean' || typeof r.channels.email !== 'boolean') bad('channels missing');
    return {
      id: r.id, name: String(r.name ?? '').trim(), enabled: r.enabled, agent: r.agent, metric: r.metric, op: r.op,
      value: r.value, forSec: r.forSec, channels: { browser: r.channels?.browser, email: r.channels?.email }, ignoreQuiet: r.ignoreQuiet,
    };
  });
  if (errors.length) throw new Error(errors.join('; '));
  return out;
}

// What core sends when a rule changes state (WS { type: 'alert', event }), and what the log keeps.
export type AlertEvent = {
  ts: number;
  agentId: string;
  ruleId: string;
  kind: 'fired' | 'resolved';
  value: number | null;
  title: string;          // "CPU very hot on bazzite-desktop"
  text: string;           // "CPU temperature 97 °C (above 95 °C for 30 s)"
  quiet: boolean;         // quiet hours: logged + shown in open pages, not pushed/emailed
};

// A rule that is firing right now on one PC (WS { type: 'alerts.firing', firing }).
export type Firing = { ruleId: string; agentId: string; since: number; title: string; text: string };

export type AlertLogRow = { ts: number; agent: string; rule_id: string; kind: string; value: number | null; title: string; text: string; channels: string };

export type AlertsReply = { rules: AlertRule[]; firing: Firing[]; log: AlertLogRow[] }; // GET /api/alerts

// A device that gets Web Push notifications (GET /api/push). endpoint = the browser's push URL (the page finds itself by it).
export type PushSub = { id: number; endpoint: string; label: string; created: number; lastTs: number | null; lastResult: string | null };
export type PushReply = { publicKey: string; subs: PushSub[] };
