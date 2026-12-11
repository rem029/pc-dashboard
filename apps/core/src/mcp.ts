// AI access: a read-only MCP server (Streamable HTTP, stateless JSON replies) on POST /mcp.
// Lets a chat app or agent (Open WebUI, Claude, an own script) read stats, history, processes, fans, alerts
// and the activity log. Nothing here changes anything on a PC.
// Auth: one bearer token, created in Settings -> AI access; only its SHA-256 is stored (settings auth.mcpToken).
// Spec: https://modelcontextprotocol.io/specification (JSON-RPC 2.0 over HTTP POST).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { logger } from '../../shared/log.ts';
import type { Sample } from '../../shared/protocol.ts';
import type { FansState, ProcessList } from '../../shared/commands.ts';
import type { McpInfo } from '../../shared/api.ts';
import { getJSON, setJSON } from './settings.ts';
import { originOk } from './auth.ts';
import { agentList, agentLabels, command, lastSample } from './agents.ts';
import { listRegistered } from './registry.ts';
import { history } from './history.ts';
import { firingList, getRules, readLog } from './alerts.ts';
import { audit, readAudit } from './audit.ts';
import { mergeSpecs, specText, type AllSpecEdits } from '../../shared/specs.ts';
import { readBody } from './http.ts';

const log = logger('mcp');
const PROTOCOL = '2025-06-18';
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const KEY = 'auth.mcpToken'; // { hash, created }
const VERSION: string = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;

// ---------- token ----------
const sha = (t: string) => createHash('sha256').update(t).digest();
let lastUsed: number | null = null;

export function mcpInfo(): McpInfo {
  const t = getJSON(KEY);
  return { enabled: !!t, created: t?.created ?? null, lastUsed };
}
// Returns the token once; it can't be shown again. Replaces the old one.
export function newMcpToken(): string {
  const token = 'pcd_' + randomBytes(32).toString('base64url');
  setJSON(KEY, { hash: sha(token).toString('hex'), created: Date.now() });
  return token;
}
export const removeMcpToken = () => setJSON(KEY, null);

function tokenOk(req: IncomingMessage): boolean {
  const stored = getJSON(KEY);
  const given = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
  if (!stored || !given) return false;
  const a = sha(given), b = Buffer.from(stored.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- helpers ----------
const round = (v: number | null | undefined, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const fanName = (pc: string, id: string) => getJSON('ui.fans')?.labels?.[id] || agentLabels(pc)?.fans[id] || (id === 'gpu' ? 'GPU fans' : id);
// Fans the user picked to show (Stats -> Fans -> Customize); null = all.
// Same rule as the web UI: the user's list, or (no list) every fan that spins + the GPU fan.
const fanShown = (id: string, rpm: number | null) => {
  const shown = getJSON('ui.fans')?.shown;
  return Array.isArray(shown) ? shown.includes(id) : id === 'gpu' || (rpm ?? 0) > 0;
};
const driveName = (pc: string, id: string) => getJSON('ui.specs')?.[pc]?.values?.[id] || getJSON('ui.drives')?.labels?.[id] || agentLabels(pc)?.nvme[id] || id;

// Which PC: the one asked for, or the only one online.
function pickPc(arg: unknown): string {
  const online = agentList().map((a) => a.id);
  if (typeof arg === 'string' && arg) {
    if (!online.includes(arg)) throw new Error(`PC "${arg}" is offline or unknown. Online now: ${online.join(', ') || 'none'}`);
    return arg;
  }
  if (online.length === 1) return online[0];
  if (!online.length) throw new Error('no PC is online right now');
  throw new Error(`several PCs are online, pass "pc": one of ${online.join(', ')}`);
}

// A sample in plain words and units.
function readable(pc: string, s: Sample) {
  return {
    time: new Date(s.ts).toISOString(),
    cpu: { usagePct: round(s.cpu.usage), mhz: round(s.cpu.mhz, 0), watts: round(s.cpu.watts), tempC: round(s.cpu.temp) },
    gpu: s.gpu && {
      usagePct: round(s.gpu.usage), mhz: round(s.gpu.mhz, 0), watts: round(s.gpu.watts),
      edgeTempC: round(s.gpu.edge), hotspotTempC: round(s.gpu.junction),
      vramUsedGb: round(s.gpu.vramUsedGb), vramTotalGb: round(s.gpu.vramTotalGb),
    },
    ram: { usedGb: round(s.mem.usedGb), totalGb: round(s.mem.totalGb), usedPct: round((s.mem.usedGb / s.mem.totalGb) * 100) },
    fans: Object.entries(s.fans).filter(([id, rpm]) => fanShown(id, rpm)).map(([id, rpm]) => ({
      name: fanName(pc, id), rpm: round(rpm, 0), ...(id in s.fanCtl ? { dutyPctSetByDashboard: s.fanCtl[id] } : {}),
    })),
    drives: Object.entries(s.nvme).map(([id, t]) => ({ name: driveName(pc, id), tempC: round(t) })),
  };
}

// Flat numeric metrics of one sample, for history summaries.
function metrics(pc: string, s: Sample, latestRpm: Record<string, number | null>): Record<string, number | null> {
  const m: Record<string, number | null> = {
    'cpu.usagePct': s.cpu.usage, 'cpu.tempC': s.cpu.temp, 'cpu.watts': s.cpu.watts,
    'gpu.usagePct': s.gpu?.usage ?? null, 'gpu.edgeTempC': s.gpu?.edge ?? null, 'gpu.hotspotTempC': s.gpu?.junction ?? null,
    'gpu.watts': s.gpu?.watts ?? null, 'gpu.vramUsedGb': s.gpu?.vramUsedGb ?? null, 'ram.usedGb': s.mem.usedGb,
  };
  for (const [id, v] of Object.entries(s.fans)) if (fanShown(id, latestRpm[id] ?? v)) m[`fan.${fanName(pc, id)}.rpm`] = v;
  for (const [id, v] of Object.entries(s.nvme)) m[`drive.${driveName(pc, id)}.tempC`] = v;
  return m;
}

// ---------- tools ----------
type Tool = {
  name: string; description: string;
  inputSchema: { type: 'object'; properties: Record<string, object>; required?: string[] };
  run: (args: Record<string, any>) => Promise<unknown> | unknown;
};
const PC_ARG = { pc: { type: 'string', description: 'PC id from list_pcs. Optional when only one PC is online.' } };

const TOOLS: Tool[] = [
  {
    name: 'list_pcs',
    description: 'List the PCs this dashboard watches: id, name, online or not, OS, agent version, last seen. For the hardware use get_specs.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const online = new Map(agentList().map((a) => [a.id, a]));
      const reg = listRegistered();
      const rows = reg.map((r) => ({ id: r.id, name: r.name, online: online.has(r.id), os: online.get(r.id)?.os ?? null, version: online.get(r.id)?.version ?? null, lastSeen: r.last_seen && new Date(r.last_seen).toISOString() }));
      for (const a of online.values()) if (!reg.some((r) => r.id === a.id)) rows.push({ id: a.id, name: a.id, online: true, os: a.os, version: a.version, lastSeen: new Date().toISOString() });
      return rows;
    },
  },
  {
    name: 'get_specs',
    description: 'The hardware of a PC: processor, graphics card, motherboard + BIOS, memory sticks, drives, operating system, and parts the user added (case, power supply, cooler, ...). Use it for "what GPU do I have" or "can my PC run this".',
    inputSchema: { type: 'object', properties: PC_ARG },
    run: (a) => {
      const pc = pickPc(a.pc);
      const edits: AllSpecEdits = getJSON('ui.specs') ?? {};
      return { pc, parts: mergeSpecs(agentList().find((x) => x.id === pc)?.specs, edits[pc]).map((r) => ({ part: r.label, name: specText(r) })) };
    },
  },
  {
    name: 'get_stats',
    description: 'Live stats of a PC right now: CPU and GPU usage, clocks, power, temperatures, VRAM, RAM, fan speeds, drive temperatures.',
    inputSchema: { type: 'object', properties: PC_ARG },
    run: ({ pc }) => {
      const id = pickPc(pc);
      const s = lastSample(id);
      if (!s) throw new Error(`no sample from ${id} yet, try again in a second`);
      return { pc: id, ...readable(id, s) };
    },
  },
  {
    name: 'get_history',
    description: 'Past stats of a PC: min / average / max (and when the max was) of every metric over the last N minutes. '
      + 'Pass "metric" (a name from the summary, e.g. "cpu.tempC") to also get about 24 points over time for that one metric.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PC_ARG,
        minutes: { type: 'number', description: 'How far back, in minutes (default 60, e.g. 1440 = one day).' },
        metric: { type: 'string', description: 'Optional: one metric to return as a time series.' },
      },
    },
    run: ({ pc, minutes, metric }) => {
      const id = pickPc(pc);
      const rows = history(id, Number(minutes) || 60) as Sample[];
      if (!rows.length) return { pc: id, samples: 0, note: 'no history for this time range' };
      const now = lastSample(id)?.fans ?? {}; // which fans to include follows what spins now
      const flat = rows.map((r) => ({ ts: r.ts, m: metrics(id, r, now) }));
      const summary: Record<string, { min: number; avg: number; max: number; maxAt: string }> = {};
      for (const name of Object.keys(flat[flat.length - 1].m)) {
        const pts = flat.filter((f) => f.m[name] != null).map((f) => ({ ts: f.ts, v: f.m[name] as number }));
        if (!pts.length) continue;
        const top = pts.reduce((a, b) => (b.v > a.v ? b : a));
        summary[name] = { min: round(Math.min(...pts.map((p) => p.v)))!, avg: round(pts.reduce((a, p) => a + p.v, 0) / pts.length)!, max: round(top.v)!, maxAt: new Date(top.ts).toISOString() };
      }
      const out: Record<string, unknown> = { pc: id, from: new Date(rows[0].ts).toISOString(), to: new Date(rows[rows.length - 1].ts).toISOString(), samples: rows.length, summary };
      if (metric) {
        if (!(metric in summary)) throw new Error(`unknown metric "${metric}". Known: ${Object.keys(summary).join(', ')}`);
        const step = Math.max(1, Math.ceil(flat.length / 24));
        out.series = flat.filter((_, i) => i % step === 0).map((f) => [new Date(f.ts).toISOString(), round(f.m[metric])]);
      }
      return out;
    },
  },
  {
    name: 'get_processes',
    description: 'Top processes on a PC by CPU or memory: app name, pid, CPU % of the whole CPU, memory MB, user.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PC_ARG,
        sort: { type: 'string', enum: ['cpu', 'memory'], description: 'Sort by (default cpu).' },
        limit: { type: 'number', description: 'How many (default 15, max 50).' },
      },
    },
    run: async ({ pc, sort, limit }) => {
      const id = pickPc(pc);
      // CPU % is measured between two lists: take a fresh 1.5 s measurement unless the last list was just now.
      let r = (await command(id, 'processes.list', {})) as ProcessList;
      if (r.measuredOverSec === 0 || r.measuredOverSec > 5) {
        await new Promise((ok) => setTimeout(ok, 1500));
        r = (await command(id, 'processes.list', {})) as ProcessList;
      }
      const key = sort === 'memory' ? 'memMb' : 'cpu';
      const n = Math.max(1, Math.min(Number(limit) || 15, 50));
      return {
        pc: id, cpuThreads: r.ncpu, measuredOverSec: r.measuredOverSec,
        processes: [...r.processes].sort((a, b) => b[key] - a[key]).slice(0, n)
          .map((p) => ({ app: p.app || p.name, process: p.name, pid: p.pid, cpuPct: round(p.cpu), memMb: round(p.memMb, 0), user: p.user })),
      };
    },
  },
  {
    name: 'get_fans',
    description: 'Fans of a PC: speed, who controls each (a dashboard profile, or the BIOS), current duty %, and the temperatures the profiles follow.',
    inputSchema: { type: 'object', properties: PC_ARG },
    run: async ({ pc }) => {
      const id = pickPc(pc);
      const f = (await command(id, 'fans.state', {})) as FansState;
      if (!f.available.ok) return { pc: id, available: false, reason: f.available.reason };
      const profileName = (p: string | null) => (p === 'manual' ? 'manual slider' : p ? f.config.profiles[p]?.name ?? p : null);
      return {
        pc: id,
        fans: f.fans.filter((x) => fanShown(x.id, x.rpm)).map((x) => ({
          name: fanName(id, x.id), rpm: x.rpm, dutyPct: x.duty,
          controlledBy: x.profile ? `dashboard profile "${profileName(x.profile)}"` : 'reason' in x ? `the card itself (${x.reason})` : 'BIOS / motherboard (not managed by the dashboard)',
          ...('pump' in x && x.pump ? { pump: true } : {}),
        })),
        temperaturesC: Object.fromEntries(Object.entries(f.temps).map(([k, v]) => [f.sources[k] ?? k, round(v)])),
        profileOutputsPct: Object.fromEntries(Object.entries(f.outputs).map(([k, v]) => [profileName(k), round(v, 0)])),
      };
    },
  },
  {
    name: 'get_alerts',
    description: 'Alerts: which are firing now, the alert rules, and the most recent alert events.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'Recent events to return (default 20).' } } },
    run: ({ limit }) => ({
      firingNow: firingList().map((f) => ({ pc: f.agentId, title: f.title, text: f.text, since: new Date(f.since).toISOString() })),
      rules: getRules().map((r) => ({ name: r.name, enabled: r.enabled, pc: r.agent, metric: r.metric, condition: `${r.op} ${r.value}`, forSec: r.forSec })),
      recent: readLog(Math.max(1, Math.min(Number(limit) || 20, 100))).map((l) => ({ time: new Date(l.ts).toISOString(), pc: l.agent, kind: l.kind, title: l.title, text: l.text })),
    }),
  },
  {
    name: 'get_activity_log',
    description: 'The dashboard activity log, newest first: logins, settings changes, commands run, terminal sessions, updates.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'How many entries (default 30, max 200).' },
        search: { type: 'string', description: 'Only entries whose event or detail contains this text.' },
      },
    },
    run: ({ limit, search }) => readAudit(Math.min(Number(limit) || 30, 200), typeof search === 'string' ? search : '')
      .map((a) => ({ time: new Date(a.ts).toISOString(), who: a.who, event: a.event, detail: a.detail })),
  },
];

// ---------- JSON-RPC ----------
type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any };
const reply = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handle(msg: Rpc): Promise<object | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'invalid request');
  if (msg.id === undefined) return null; // a notification (e.g. notifications/initialized): no reply
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return reply(msg.id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'pc-dashboard', version: VERSION },
        instructions: 'Read-only access to the user\'s PCs: live stats, history, processes, fans, alerts, activity log. '
          + 'Call list_pcs first when unsure which PC. Temperatures are °C, times are ISO UTC.',
      });
    }
    case 'ping': return reply(msg.id, {});
    case 'tools/list': return reply(msg.id, { tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, `unknown tool ${msg.params?.name}`);
      const args = msg.params?.arguments ?? {};
      audit('ai', `mcp.${tool.name}`, JSON.stringify(args));
      try {
        const out = await tool.run(args);
        return reply(msg.id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: Array.isArray(out) ? { items: out } : out, isError: false });
      } catch (e: any) {
        log.warn(`${tool.name} failed`, e.message);
        return reply(msg.id, { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
      }
    }
    default: return rpcError(msg.id, -32601, `method ${msg.method} not supported`);
  }
}

// POST /mcp. GET (server-sent events) and DELETE (sessions) are not offered: this server is stateless.
export async function mcp(req: IncomingMessage, res: ServerResponse) {
  const send = (code: number, body?: unknown) =>
    res.writeHead(code, body === undefined ? {} : { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body === undefined ? undefined : JSON.stringify(body));
  if (req.headers.origin && !originOk(req)) return send(403, rpcError(null, -32000, 'bad origin'));
  if (!tokenOk(req)) {
    res.setHeader('www-authenticate', 'Bearer');
    return send(401, rpcError(null, -32001, mcpInfo().enabled ? 'wrong token' : 'AI access is off: create a token in the dashboard, Settings -> AI access'));
  }
  if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST' }).end();
  lastUsed = Date.now();
  let body;
  try { body = await readBody(req); } catch (e: any) { return send(400, rpcError(null, -32700, e.message)); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(handle))).filter(Boolean);
    return out.length ? send(200, out) : send(202);
  }
  const out = await handle(body);
  return out ? send(200, out) : send(202);
}
