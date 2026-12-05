// REST calls to core. Errors come back as { error } with a 4xx/5xx status; 401 = session gone -> login page.
import type { BrowserCommand } from '../../shared/protocol.ts';
import type { CommandResults } from '../../shared/commands.ts';
import type { CommandReply } from '../../shared/api.ts';

let leaving = false;
export function goLogin() {
  leaving = true;
  location.replace(`/login?next=${location.pathname}`);
}
export const isLeaving = () => leaving;

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(path, {
    method: opts.method ?? 'GET',
    headers: { 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { goLogin(); throw new Error('login first'); }
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j as T;
}

// A command for one agent, relayed by core. The result type comes from shared/commands.ts.
export async function cmd<K extends BrowserCommand>(agentId: string, type: K, payload: object = {}): Promise<CommandResults[K]> {
  const r = await api<CommandReply<CommandResults[K]>>(`/api/agents/${encodeURIComponent(agentId)}/command`, { method: 'POST', body: { type, payload } });
  return r.result;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
