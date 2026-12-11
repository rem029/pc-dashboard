// REST API. Public: /api/auth, /api/login, /api/setup, /api/logout. Everything else needs a session,
// and every non-GET needs our own Origin. Errors: HttpError -> its status, anything else -> 500 (logged).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { BROWSER_COMMANDS, QUIET_COMMANDS } from '../../shared/protocol.ts';
import type { AuthState, SettingsReply, Pc, PcAdded, AuditRow, McpInfo, McpToken } from '../../shared/api.ts';
import { json, readBody, clientIp, HttpError } from './http.ts';
import { hasPassword, setPassword, checkPassword, tryLogin, newSession, endSession, endAllSessions, loggedIn, originOk, MIN_PASSWORD } from './auth.ts';
import { audit, readAudit } from './audit.ts';
import { CORE_SECTIONS, core, saveCore, getJSON, setJSON, agentValues, coreSectionById } from './settings.ts';
import { maskSecrets } from '../../shared/settings.ts';
import { agentList, agentSections, command, saveAgentSettings, disconnectAgent } from './agents.ts';
import { listRegistered, registerAgent, removeAgent } from './registry.ts';
import { history } from './history.ts';
import { DEV } from './env.ts';
import { getRules, saveRules, firingList, readLog, sendTest, sendTestEmail } from './alerts.ts';
import { STARTER_RULES, type AlertsReply, type PushReply } from '../../shared/alerts.ts';
import { listSubs, publicKey, push, removeSub, subscribe } from './push.ts';
import { mcpInfo, newMcpToken, removeMcpToken } from './mcp.ts';
import { displayInfo, newDisplayKey, removeDisplayKey } from './display.ts';
import { backupDb, check, latest, settingsChanged, updatesReply } from './updates.ts';
import { compareVersions, type UpdateStarted } from '../../shared/updates.ts';
import { clearNetLog, readNetLog } from './netlog.ts';
import type { NetLogReply } from '../../shared/network.ts';
import { deleteRun, getRun, listRuns } from './stress.ts';
import type { StressRun, StressRunInfo } from '../../shared/stress.ts';

type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; params: string[] };
type Route = { method: string; path: RegExp; public?: boolean; run: (c: Ctx) => Promise<unknown> | unknown };

const ok = { ok: true };
const str = (v: unknown, what: string) => {
  if (typeof v !== 'string') throw new HttpError(400, `${what} missing`);
  return v;
};

const ROUTES: Route[] = [
  // ---------- login ----------
  { method: 'GET', path: /^\/api\/auth$/, public: true, run: ({ req }): AuthState => ({ loggedIn: loggedIn(req), setup: !hasPassword(), minPassword: MIN_PASSWORD, dev: DEV }) },
  {
    method: 'POST', path: /^\/api\/login$/, public: true, run: async ({ req, res }) => {
      if (!hasPassword()) throw new HttpError(409, 'no password yet, create one first');
      const err = tryLogin((await readBody(req)).password);
      audit('web', err ? 'login.fail' : 'login.ok', clientIp(req));
      if (err) throw new HttpError(err.startsWith('too many') ? 429 : 401, err);
      newSession(req, res);
      return ok;
    },
  },
  {
    // First visit only: create the password. Refused once one exists.
    method: 'POST', path: /^\/api\/setup$/, public: true, run: async ({ req, res }) => {
      if (hasPassword()) throw new HttpError(409, 'password already set, log in instead');
      if (!originOk(req)) throw new HttpError(403, 'bad origin');
      try { setPassword(str((await readBody(req)).password, 'password')); } catch (e: any) { throw new HttpError(400, e.message); }
      newSession(req, res);
      audit('web', 'password.created', clientIp(req));
      return ok;
    },
  },
  { method: 'POST', path: /^\/api\/logout$/, public: true, run: ({ req, res }) => { endSession(req, res); return ok; } },

  // ---------- account ----------
  {
    method: 'POST', path: /^\/api\/password$/, run: async ({ req, res }) => {
      const { current, next } = await readBody(req);
      if (!checkPassword(current)) throw new HttpError(401, 'current password is wrong');
      try { setPassword(str(next, 'new password')); } catch (e: any) { throw new HttpError(400, e.message); }
      endAllSessions();      // log out every device ...
      newSession(req, res);  // ... except this one
      audit('web', 'password.changed');
      return ok;
    },
  },
  { method: 'POST', path: /^\/api\/sessions\/logout-all$/, run: () => { endAllSessions(); audit('web', 'sessions.logout_all'); return ok; } },

  // ---------- settings ----------
  {
    // Every section with its schema + values: core services, then each online agent's modules.
    method: 'GET', path: /^\/api\/settings$/, run: (): SettingsReply => ({
      core: CORE_SECTIONS.map((s) => ({ section: s, values: maskSecrets(s, core(s.id as any)) })),
      agents: agentList().map((a) => ({ agentId: a.id, sections: agentSections(a.id).map((s) => ({ section: s, values: maskSecrets(s, agentValues(a.id, s)) })) })),
    }),
  },
  {
    method: 'PUT', path: /^\/api\/settings\/core\/(\w+)$/, run: async ({ req, params }) => {
      let v;
      try { v = maskSecrets(coreSectionById(params[0]), saveCore(params[0], await readBody(req))); } catch (e: any) { throw new HttpError(400, e.message); }
      audit('web', 'settings.save', `core:${params[0]} ${JSON.stringify(v)}`);
      if (params[0] === 'updates') settingsChanged();
      return v;
    },
  },
  {
    method: 'PUT', path: /^\/api\/settings\/agent\/([^/]+)\/(\w+)$/, run: async ({ req, params }) => {
      const agentId = decodeURIComponent(params[0]);
      let v;
      try { v = await saveAgentSettings(agentId, params[1], await readBody(req)); } catch (e: any) { throw new HttpError(400, e.message); }
      audit('web', 'settings.save', `agent:${agentId}:${params[1]} ${JSON.stringify(v)}`);
      return v;
    },
  },
  // Display choices (fan/drive names, hidden actions): any JSON, shared by all devices.
  { method: 'GET', path: /^\/api\/settings\/(ui\.[\w-]{1,40})$/, run: ({ params }) => getJSON(params[0]) },
  {
    method: 'PUT', path: /^\/api\/settings\/(ui\.[\w-]{1,40})$/, run: async ({ req, params }) => {
      const v = await readBody(req);
      setJSON(params[0], v);
      audit('web', 'settings.save', `${params[0]} ${JSON.stringify(v)}`);
      return ok;
    },
  },

  // ---------- alerts ----------
  { method: 'GET', path: /^\/api\/alerts$/, run: (): AlertsReply => ({ rules: getRules(), firing: firingList(), log: readLog(50) }) },
  {
    // The whole rules list at once (the page edits a copy and saves it).
    method: 'PUT', path: /^\/api\/alerts\/rules$/, run: async ({ req }) => {
      let r;
      try { r = saveRules(await readBody(req)); } catch (e: any) { throw new HttpError(400, e.message); }
      audit('web', 'alerts.rules', `${r.length} rules: ${r.map((x) => `${x.name}${x.enabled ? '' : ' (off)'}`).join(', ')}`.slice(0, 500));
      return r;
    },
  },
  {
    method: 'POST', path: /^\/api\/alerts\/rules\/reset$/, run: () => {
      const r = saveRules(STARTER_RULES);
      audit('web', 'alerts.rules_reset');
      return r;
    },
  },
  {
    method: 'POST', path: /^\/api\/alerts\/test-email$/, run: async () => {
      try { return { result: await sendTestEmail() }; } catch (e: any) { throw new HttpError(502, e.message); }
    },
  },
  { method: 'POST', path: /^\/api\/alerts\/test$/, run: async ({ req }) => { await sendTest(String((await readBody(req)).agentId ?? '')); return ok; } },

  // ---------- Web Push devices ----------
  { method: 'GET', path: /^\/api\/push$/, run: (): PushReply => ({ publicKey: publicKey(), subs: listSubs() }) },
  {
    method: 'POST', path: /^\/api\/push\/subscribe$/, run: async ({ req }) => {
      let s;
      try { s = subscribe(await readBody(req)); } catch (e: any) { throw new HttpError(400, e.message); }
      audit('web', 'push.subscribe', `${s.label} (${new URL(s.endpoint).host})`);
      return s;
    },
  },
  {
    method: 'DELETE', path: /^\/api\/push\/subs\/(\d+)$/, run: ({ params }) => {
      const s = removeSub(Number(params[0]));
      if (!s) throw new HttpError(404, 'device not found');
      audit('web', 'push.remove', s.label);
      return ok;
    },
  },
  {
    method: 'POST', path: /^\/api\/push\/subs\/(\d+)\/test$/, run: async ({ params }) => {
      const result = await push({ title: 'Test notification', body: 'If you see this, alerts reach this device even with the page closed.', tag: 'test', kind: 'test', url: '/alerts' }, Number(params[0]));
      audit('web', 'push.test', result);
      return { result };
    },
  },

  // ---------- AI access (MCP, read-only) ----------
  { method: 'GET', path: /^\/api\/mcp$/, run: (): McpInfo => mcpInfo() },
  {
    // New token (replaces the old one); shown once.
    method: 'POST', path: /^\/api\/mcp\/token$/, run: (): McpToken => {
      const token = newMcpToken();
      audit('web', 'mcp.token_created');
      return { token };
    },
  },
  { method: 'DELETE', path: /^\/api\/mcp\/token$/, run: () => { removeMcpToken(); audit('web', 'mcp.off'); return ok; } },

  // ---------- desktop widget (read-only) ----------
  { method: 'GET', path: /^\/api\/display\/key$/, run: (): McpInfo => displayInfo() },
  {
    // New key (replaces the old one); shown once.
    method: 'POST', path: /^\/api\/display\/key$/, run: (): McpToken => {
      const token = newDisplayKey();
      audit('web', 'display.key_created');
      return { token };
    },
  },
  { method: 'DELETE', path: /^\/api\/display\/key$/, run: () => { removeDisplayKey(); audit('web', 'display.off'); return ok; } },
  // ---------- updates ----------
  { method: 'GET', path: /^\/api\/updates$/, run: () => updatesReply() },
  { method: 'POST', path: /^\/api\/updates\/check$/, run: () => check() },
  {
    // Update one PC to the newest release on the channel (the tag comes from core's check, not from the browser).
    // back: true = that release is OLDER than the PC (beta -> stable channel): go back to it.
    method: 'POST', path: /^\/api\/updates\/run$/, run: async ({ req }): Promise<UpdateStarted> => {
      const body = await readBody(req);
      const agentId = str(body.agentId, 'agentId');
      const back = body.back === true;
      const l = latest();
      if (!l) throw new HttpError(409, 'no release known yet: press Check now first');
      const agent = agentList().find((a) => a.id === agentId);
      if (!agent) throw new HttpError(404, `${agentId} is offline`);
      const order = compareVersions(l.version, agent.version);
      if (order === 0) throw new HttpError(409, `${agentId} already runs ${agent.version}`);
      if (order < 0 && !back) throw new HttpError(409, `${agentId} runs ${agent.version}, newer than ${l.version}`);
      if (order > 0 && back) throw new HttpError(409, `${l.version} is newer than ${agent.version}: that is an update`);
      try { backupDb(); } catch (e: any) { throw new HttpError(500, `couldn't copy the database first: ${e.message}`); }
      audit('web', back ? 'update.back' : 'update.run', `${agentId} ${agent.version} -> ${l.version}`);
      try { return await command(agentId, 'update.run', { tag: l.tag }, 60_000); }
      catch (e: any) { throw new HttpError(502, e.message); }
    },
  },

  // ---------- audit log ----------
  { method: 'GET', path: /^\/api\/audit$/, run: ({ url }): AuditRow[] => readAudit(Number(url.searchParams.get('limit') ?? 200) || 200, url.searchParams.get('q') ?? '') },

  // ---------- network log ----------
  {
    method: 'GET', path: /^\/api\/netlog$/, run: ({ url }): NetLogReply => {
      const agent = url.searchParams.get('agent')?.trim() ?? '';
      if (!agent) throw new HttpError(400, 'agent missing');
      const dirRaw = url.searchParams.get('dir') ?? '';
      if (dirRaw !== '' && dirRaw !== 'in' && dirRaw !== 'out') throw new HttpError(400, 'dir must be in or out');
      const limitRaw = url.searchParams.get('limit');
      return readNetLog(agent, {
        q: url.searchParams.get('q') ?? '',
        dir: dirRaw || undefined,
        onlyNew: url.searchParams.get('new') === '1',
        limit: limitRaw !== null && limitRaw !== '' ? Number(limitRaw) : undefined,
      });
    },
  },
  {
    method: 'DELETE', path: /^\/api\/netlog$/, run: ({ url }) => {
      const agent = url.searchParams.get('agent')?.trim() ?? '';
      if (!agent) throw new HttpError(400, 'agent missing');
      const cleared = clearNetLog(agent);
      audit('web', 'network.log_cleared', `${agent} (${cleared} rows)`);
      return { cleared };
    },
  },

  // ---------- stress tests ----------
  {
    method: 'GET', path: /^\/api\/stress$/, run: ({ url }): StressRunInfo[] => {
      const agent = url.searchParams.get('agent')?.trim() ?? '';
      if (!agent) throw new HttpError(400, 'agent missing');
      return listRuns(agent);
    },
  },
  {
    method: 'GET', path: /^\/api\/stress\/run$/, run: ({ url }): StressRun => {
      const agent = url.searchParams.get('agent')?.trim() ?? '';
      const id = url.searchParams.get('id')?.trim() ?? '';
      if (!agent) throw new HttpError(400, 'agent missing');
      if (!id) throw new HttpError(400, 'id missing');
      const run = getRun(agent, id);
      if (!run) throw new HttpError(404, 'stress run not found');
      return run;
    },
  },
  {
    method: 'DELETE', path: /^\/api\/stress\/run$/, run: ({ url }) => {
      const agent = url.searchParams.get('agent')?.trim() ?? '';
      const id = url.searchParams.get('id')?.trim() ?? '';
      if (!agent) throw new HttpError(400, 'agent missing');
      if (!id) throw new HttpError(400, 'id missing');
      if (!deleteRun(agent, id)) throw new HttpError(404, 'stress run not found');
      audit('web', 'stress.delete', `${agent} ${id}`);
      return ok;
    },
  },

  // ---------- agents ----------
  { method: 'GET', path: /^\/api\/agents$/, run: () => agentList() },
  {
    // Registered PCs + whether each is online now.
    method: 'GET', path: /^\/api\/pcs$/, run: (): Pc[] => {
      const online = new Set(agentList().map((a) => a.id));
      return listRegistered().map((r) => ({ ...r, online: online.has(r.id) }));
    },
  },
  {
    // Add a PC: returns its token once, plus the env lines to put in the agent's env file.
    method: 'POST', path: /^\/api\/pcs$/, run: async ({ req }): Promise<PcAdded> => {
      let r;
      try { r = registerAgent(str((await readBody(req)).name, 'name')); } catch (e: any) { throw new HttpError(400, e.message); }
      audit('web', 'pc.add', r.id);
      const host = req.headers['x-forwarded-host'] ?? req.headers.host;
      const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
      return { id: r.id, token: r.token, env: `CORE_URL=${proto}://${host}/agent\nAGENT_TOKEN=${r.token}` };
    },
  },
  {
    method: 'DELETE', path: /^\/api\/pcs\/([\w-]+)$/, run: ({ params }) => {
      if (!removeAgent(params[0])) throw new HttpError(404, `no PC ${params[0]}`);
      disconnectAgent(params[0]);
      audit('web', 'pc.remove', params[0]);
      return ok;
    },
  },
  {
    // ?agent=..&minutes=60 -> about 300 points, evenly spaced
    method: 'GET', path: /^\/api\/history$/, run: ({ url }) =>
      history(url.searchParams.get('agent') ?? '', Number(url.searchParams.get('minutes') ?? 60) || 60),
  },
  {
    method: 'POST', path: /^\/api\/agents\/([^/]+)\/command$/, run: async ({ req, params }) => {
      const agentId = decodeURIComponent(params[0]);
      const { type, payload } = await readBody(req);
      if (!(BROWSER_COMMANDS as readonly string[]).includes(type)) throw new HttpError(400, `command ${type} not allowed`);
      if (!QUIET_COMMANDS.includes(type)) audit('web', type, `${agentId} ${JSON.stringify(payload ?? {})}`);
      try { return { result: await command(agentId, type, payload ?? {}) }; }
      catch (e: any) { throw new HttpError(502, e.message); }
    },
  },
];

export async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  const route = ROUTES.find((r) => r.method === req.method && r.path.test(url.pathname));
  if (!route) return json(res, 404, { error: 'not found' });
  if (!route.public) {
    if (!loggedIn(req)) return json(res, 401, { error: 'login first' });
    if (req.method !== 'GET' && !originOk(req)) return json(res, 403, { error: 'bad origin' });
  }
  const params = route.path.exec(url.pathname)!.slice(1);
  try {
    json(res, 200, await route.run({ req, res, url, params }));
  } catch (e: any) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(`[api] ${req.method} ${url.pathname}`, e);
    json(res, status, { error: e.message });
  }
}
