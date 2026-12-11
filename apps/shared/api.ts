// REST replies (browser <-> core). Types only. Errors are always { error: string } with a 4xx/5xx status.
import type { Availability, Sample } from './protocol.ts';
import type { Section, Values } from './settings.ts';
import type { SpecRow } from './specs.ts';

export type AuthState = { loggedIn: boolean; setup: boolean; minPassword: number; dev: boolean };   // GET /api/auth
export type Ok = { ok: true };                                                         // login, setup, logout, password, ...

export type AgentSummary = {                                                           // GET /api/agents, WS {type:'agents'}
  id: string; os: string; version: string;
  labels: { fans: Record<string, string>; nvme: Record<string, string> };
  specs: SpecRow[];
  modules: { id: string; title: string; available: Availability }[];
};

export type SettingsReply = {                                                          // GET /api/settings
  core: { section: Section; values: Values }[];
  agents: { agentId: string; sections: { section: Section; values: Values }[] }[];
};

export type Pc = { id: string; name: string; created: number; last_seen: number | null; online: boolean }; // GET /api/pcs
export type PcAdded = { id: string; token: string; env: string };                      // POST /api/pcs

export type AuditRow = { ts: number; who: string | null; event: string; detail: string | null }; // GET /api/audit

export type HistoryReply = Sample[];                                                   // GET /api/history (minute rows are averages)
export type CommandReply<T = unknown> = { result: T };                                 // POST /api/agents/:id/command

export type McpInfo = { enabled: boolean; created: number | null; lastUsed: number | null }; // GET /api/mcp (AI access)
export type McpToken = { token: string };                                              // POST /api/mcp/token (shown once)
