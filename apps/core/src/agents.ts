// Agent hub: agents dial in on /agent (token checked in main.ts). Keeps one connection per agent id,
// sends commands and waits for replies, stores samples, pushes settings.
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { logger, isDebug } from '../../shared/log.ts';
import type { Hello, Sample } from '../../shared/protocol.ts';
import type { AgentSummary } from '../../shared/api.ts';
import type { Section } from '../../shared/settings.ts';
import { storeSample } from './history.ts';
import { agentValues, hasAgentValues, saveAgent } from './settings.ts';
import { touchAgent } from './registry.ts';
import { saveRun } from './stress.ts';

const log = logger('agents');
type Agent = { ws: WebSocket; hello: Hello; last: Sample | null };
const agents = new Map<string, Agent>();
const pending = new Map<string, (msg: any) => void>();

// Set by browsers.ts (avoids a circular import): broadcast to all browsers, deliver terminal output and
// remote-control signaling to the browser that owns the session.
let broadcast: (msg: object) => void = () => {};
let terminalOut: (type: string, payload: any) => void = () => {};
let remoteOut: (type: string, payload: any) => void = () => {};
export function wireBrowsers(b: typeof broadcast, t: typeof terminalOut, r: typeof remoteOut) { broadcast = b; terminalOut = t; remoteOut = r; }
export const toBrowsers = (msg: object) => broadcast(msg);

// Called with every sample after it is stored (alerts.ts).
const sampleHooks: ((agentId: string, s: Sample) => void)[] = [];
export const onSample = (fn: (agentId: string, s: Sample) => void) => { sampleHooks.push(fn); };

export const agentLabels = (agentId: string) => agents.get(agentId)?.hello.labels;
export const lastSample = (agentId: string): Sample | null => agents.get(agentId)?.last ?? null;

// What browsers see about each agent.
export const agentList = (): AgentSummary[] => [...agents.entries()].map(([id, a]) => ({
  id, os: a.hello.os, version: a.hello.version, labels: a.hello.labels, specs: a.hello.specs ?? [],
  modules: a.hello.modules.map((m) => ({ id: m.id, title: m.title, available: m.available })),
}));

export function agentSections(agentId: string): Section[] {
  return agents.get(agentId)?.hello.modules.map((m) => m.settings).filter((s): s is Section => !!s) ?? [];
}

export function command(agentId: string, type: string, payload: unknown, timeoutMs = 15_000): Promise<any> {
  const a = agents.get(agentId);
  if (!a) return Promise.reject(new Error(`agent ${agentId} is offline`));
  const id = randomUUID();
  a.ws.send(JSON.stringify({ type, id, payload }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type} timed out`)); }, timeoutMs);
    pending.set(id, (msg) => { clearTimeout(timer); msg.ok ? resolve(msg.result) : reject(new Error(msg.error)); });
  });
}

// Drops a PC's connection (after its registration was removed).
export function disconnectAgent(agentId: string) {
  agents.get(agentId)?.ws.close(4001, 'removed');
}

// Fire and forget (terminal keystrokes).
export function notify(agentId: string, type: string, payload: unknown) {
  agents.get(agentId)?.ws.send(JSON.stringify({ type, payload }));
}

// Saves a settings section for an agent and pushes all its settings to it.
export async function saveAgentSettings(agentId: string, sectionId: string, update: unknown) {
  const s = agentSections(agentId).find((x) => x.id === sectionId);
  if (!s) throw new Error(`agent ${agentId} has no settings section ${sectionId} (is it online?)`);
  const v = saveAgent(agentId, s, update);
  await pushSettings(agentId);
  return v;
}

function pushSettings(agentId: string) {
  const all = Object.fromEntries(agentSections(agentId).map((s) => [s.id, agentValues(agentId, s)]));
  return command(agentId, 'settings.apply', all);
}

function onHello(ws: WebSocket, agentId: string, hello: Hello) {
  agents.get(agentId)?.ws.terminate(); // replace a stale connection
  agents.set(agentId, { ws, hello, last: null });
  log.info(`agent online: ${agentId}`, { os: hello.os, version: hello.version, modules: hello.modules.map((m) => `${m.id}${m.available.ok ? '' : '(off)'}`) });
  // First time we see a section: adopt what the agent runs with (its cache), so nothing changes under it.
  for (const s of agentSections(agentId)) {
    if (!hasAgentValues(agentId, s.id) && hello.settings?.[s.id]) saveAgent(agentId, s, hello.settings[s.id]);
  }
  const hasStress = hello.modules.some((m) => m.id === 'stress' && m.available.ok);
  pushSettings(agentId)
    .catch((e) => log.warn(`settings push to ${agentId} failed`, e))
    .then(() => {
      if (!hasStress || agents.get(agentId)?.ws !== ws) return;
      return command(agentId, 'stress.last', {})
        .then((run) => {
          if (run && saveRun(agentId, run)) log.info(`caught up stress run for ${agentId}`, { id: run.id });
        })
        .catch((e) => log.warn(`stress.last from ${agentId} failed`, e));
    });
  broadcast({ type: 'agents', agents: agentList() });
}

// registeredId: set when the agent used its own token (Settings → PCs); null = bootstrap AGENT_TOKEN.
export function onAgentSocket(ws: WebSocket, registeredId: string | null) {
  let agentId = '';
  ws.on('message', (raw) => {
    let msg: any;
    try { msg = JSON.parse(String(raw)); } catch { return log.warn('bad message from agent', String(raw).slice(0, 100)); }
    if (isDebug && msg.type !== 'samples' && msg.type !== 'terminal.data') log.debug(`<- ${String(raw).slice(0, 200)}`);
    if (msg.type === 'hello') {
      agentId = registeredId ?? String(msg.agentId);
      onHello(ws, agentId, msg.payload);
      if (registeredId) touchAgent(registeredId);
    } else if (msg.type === 'samples' && agentId) {
      agents.get(agentId)!.last = msg.payload;
      storeSample(agentId, msg.payload);
      broadcast({ type: 'sample', agentId, sample: msg.payload });
      for (const fn of sampleHooks) {
        try { fn(agentId, msg.payload); } catch (e) { log.error(`sample hook failed for ${agentId}`, e); }
      }
    } else if (msg.type === 'terminal.data' || msg.type === 'terminal.exit') {
      terminalOut(msg.type, msg.payload);
    } else if (msg.type === 'remote.signal' || msg.type === 'remote.exit') {
      remoteOut(msg.type, msg.payload);
    } else if (msg.type === 'stress.done' && agentId) {
      try {
        if (saveRun(agentId, msg.payload)) log.info(`stress run saved for ${agentId}`, { id: msg.payload?.id, end: msg.payload?.end });
      } catch (e) {
        log.error(`saving stress run from ${agentId} failed`, e);
      }
    } else if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)!(msg);
      pending.delete(msg.id);
    }
  });
  ws.on('close', () => {
    if (registeredId) touchAgent(registeredId);
    if (agents.get(agentId)?.ws === ws) agents.delete(agentId);
    log.info(`agent offline: ${agentId}`);
    broadcast({ type: 'agents', agents: agentList() });
  });
}
