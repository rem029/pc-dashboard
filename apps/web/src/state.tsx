// App-wide state, one React context:
//   - the live WebSocket to core (agents list, 1 s samples, terminal messages, alerts)
//   - the selected PC (agent) and its last 60 samples
//   - shared display settings stored in core (ui.fans, ui.drives, ui.actions, ui.specs) + core service settings
// Pages read it with useApp().
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Sample } from '../../shared/protocol.ts';
import type { AgentSummary, SettingsReply } from '../../shared/api.ts';
import { mergeSpecs, type AllSpecEdits, type SpecEdits, type SpecRow } from '../../shared/specs.ts';
import type { Values } from '../../shared/settings.ts';
import type { AlertEvent, Firing } from '../../shared/alerts.ts';
import { api, isLeaving } from './api.ts';

export type FanPrefs = { shown: string[] | null; labels: Record<string, string> }; // shown null = every fan that spins + GPU
export type TermMsg = { type: string; [k: string]: unknown };
export type LiveAlert = AlertEvent & { toast: boolean };
type Status = { cls: 'ok' | 'hot' | 'warm' | 'off'; text: string };

type App = {
  status: Status;
  agents: AgentSummary[];
  agentId: string;
  setAgentId: (id: string) => void;
  agent: AgentSummary | undefined;
  sample: Sample | null;
  sampleAt: number;        // Date.now() when the last sample arrived (0 = none)
  stale: boolean;          // no fresh sample: the values shown are old, don't trust their colours
  live: Sample[];
  connected: boolean;
  send: (msg: object) => boolean;
  onTerminal: (fn: (m: TermMsg) => void) => () => void;
  onRemote: (fn: (m: TermMsg) => void) => () => void; // remote.* messages (signaling)
  firing: Firing[];        // alerts firing now, every PC
  onAlert: (fn: (e: LiveAlert) => void) => () => void;
  updateAvailable: boolean; // core found a newer release than its own (Settings → Updates)
  logTick: number;         // goes up when core wrote a row to the alerts log (the Alerts page reloads)
  coreCfg: Record<string, Values>;
  reloadCoreCfg: () => void;
  fanPrefs: FanPrefs;
  setFanPrefs: (p: FanPrefs) => Promise<void>;
  driveLabels: Record<string, string>;
  specs: SpecRow[];        // the selected PC's specs, with the user's changes
  specEdits: SpecEdits | null; // null = not loaded yet
  setSpecEdits: (e: SpecEdits) => Promise<void>;
  hiddenActions: string[];
  setHiddenActions: (h: string[]) => Promise<void>;
  // names: the user's name (ui.*) or the default the agent found (chip header, drive model)
  fanHeader: (id: string) => string;
  fanLabel: (id: string) => string;
  driveModel: (id: string) => string;
  driveLabel: (id: string) => string;
};

const Ctx = createContext<App | null>(null);
export function useApp(): App {
  const a = useContext(Ctx);
  if (!a) throw new Error('useApp outside <AppProvider>');
  return a;
}

const LIVE_LEN = 60;
const STALE_MS = 3500; // samples come every 1 s

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>({ cls: 'off', text: 'connecting' });
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [agentId, setAgentIdState] = useState('');
  const [sample, setSample] = useState<Sample | null>(null);
  const [live, setLive] = useState<Sample[]>([]);
  const [sampleAt, setSampleAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [connected, setConnected] = useState(false);
  const [coreCfg, setCoreCfg] = useState<Record<string, Values>>({});
  const [fanPrefs, setFanPrefsState] = useState<FanPrefs>({ shown: null, labels: {} });
  const [driveLabels, setDriveLabels] = useState<Record<string, string>>({});
  const [allSpecEdits, setAllSpecEdits] = useState<AllSpecEdits | null>(null);
  const [hiddenActions, setHiddenActionsState] = useState<string[]>([]);
  const [firing, setFiring] = useState<Firing[]>([]);
  const [logTick, setLogTick] = useState(0);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  const ws = useRef<WebSocket | null>(null);
  const agentRef = useRef('');           // the WebSocket handler reads the current agent from here
  const termSubs = useRef(new Set<(m: TermMsg) => void>());
  const remoteSubs = useRef(new Set<(m: TermMsg) => void>());
  const alertSubs = useRef(new Set<(e: LiveAlert) => void>());

  const setAgentId = useCallback((id: string) => {
    agentRef.current = id;
    setAgentIdState(id);
    setLive([]);
    setSample(null);
  }, []);

  // ---------- live connection (reconnects every 2 s) ----------
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    function connect() {
      const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.current = sock;
      sock.onopen = () => { setConnected(true); setStatus({ cls: 'ok', text: 'live' }); };
      sock.onclose = () => {
        setConnected(false);
        setStatus({ cls: 'hot', text: 'offline' });
        if (!stopped && !isLeaving()) timer = window.setTimeout(connect, 2000);
      };
      sock.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === 'agents') {
          const list: AgentSummary[] = m.agents;
          setAgents(list);
          if (!list.length) setStatus({ cls: 'warm', text: 'PC offline' });
          else if (sock.readyState === WebSocket.OPEN) setStatus({ cls: 'ok', text: 'live' });
          if (!list.some((a) => a.id === agentRef.current)) setAgentId(list[0]?.id ?? '');
        } else if (m.type === 'sample' && m.agentId === agentRef.current) {
          const s: Sample = m.sample;
          setSample(s);
          setSampleAt(Date.now());
          setLive((l) => [...l.slice(-(LIVE_LEN - 1)), s]);
        } else if (m.type === 'alerts.firing') {
          setFiring(m.firing);
        } else if (m.type === 'updates') {
          setUpdateAvailable(!!m.available);
        } else if (m.type === 'alerts.logged') {
          setLogTick((n) => n + 1);
        } else if (m.type === 'alert') {
          for (const fn of alertSubs.current) fn(m.event);
        } else if (typeof m.type === 'string' && m.type.startsWith('terminal.')) {
          for (const fn of termSubs.current) fn(m);
        } else if (typeof m.type === 'string' && m.type.startsWith('remote.')) {
          for (const fn of remoteSubs.current) fn(m);
        }
      };
    }
    connect();
    return () => { stopped = true; clearTimeout(timer); ws.current?.close(); };
  }, [setAgentId]);

  // 1 s clock, so `stale` turns on by itself when samples stop coming
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const stale = !connected || !sample || now - sampleAt > STALE_MS;

  const send = useCallback((msg: object) => {
    if (ws.current?.readyState !== WebSocket.OPEN) return false;
    ws.current.send(JSON.stringify(msg));
    return true;
  }, []);
  const onTerminal = useCallback((fn: (m: TermMsg) => void) => {
    termSubs.current.add(fn);
    return () => { termSubs.current.delete(fn); };
  }, []);
  const onRemote = useCallback((fn: (m: TermMsg) => void) => {
    remoteSubs.current.add(fn);
    return () => { remoteSubs.current.delete(fn); };
  }, []);

  const onAlert = useCallback((fn: (e: LiveAlert) => void) => {
    alertSubs.current.add(fn);
    return () => { alertSubs.current.delete(fn); };
  }, []);

  // ---------- settings stored in core ----------
  const reloadCoreCfg = useCallback(() => {
    api<SettingsReply>('/api/settings')
      .then((all) => setCoreCfg(Object.fromEntries(all.core.map((c) => [c.section.id, c.values]))))
      .catch(() => {});
  }, []);
  useEffect(() => {
    reloadCoreCfg();
    api<{ labels?: Record<string, string> } | null>('/api/settings/ui.drives').then((d) => setDriveLabels(d?.labels ?? {})).catch(() => {});
    api<AllSpecEdits | null>('/api/settings/ui.specs').then((e) => setAllSpecEdits(e ?? {})).catch(() => {});
    api<{ hidden?: string[] } | null>('/api/settings/ui.actions').then((a) => setHiddenActionsState(a?.hidden ?? [])).catch(() => {});
    api<Partial<FanPrefs> | null>('/api/settings/ui.fans').then((s) => { if (s) setFanPrefsState({ shown: s.shown ?? null, labels: s.labels ?? {} }); }).catch(() => {});
  }, [reloadCoreCfg]);

  const setFanPrefs = async (p: FanPrefs) => {
    await api('/api/settings/ui.fans', { method: 'PUT', body: p });
    setFanPrefsState(p);
  };
  const setSpecEdits = async (e: SpecEdits) => {
    // read first: another device may have changed another PC's specs
    const all = { ...(await api<AllSpecEdits | null>('/api/settings/ui.specs')), [agentId]: e };
    await api('/api/settings/ui.specs', { method: 'PUT', body: all });
    setAllSpecEdits(all);
  };
  const setHiddenActions = async (h: string[]) => {
    setHiddenActionsState(h);
    await api('/api/settings/ui.actions', { method: 'PUT', body: { hidden: h } });
  };

  const agent = agents.find((a) => a.id === agentId);
  const labels = agent?.labels ?? { fans: {}, nvme: {} };
  const specEdits = allSpecEdits && (allSpecEdits[agentId] ?? { values: {}, extra: [] });
  const specs = mergeSpecs(agent?.specs, specEdits ?? undefined);
  const fanHeader = (id: string) => (id === 'gpu' ? 'Graphics card' : labels.fans[id] ?? id);
  const fanLabel = (id: string) => fanPrefs.labels[id] || (id === 'gpu' ? 'GPU fans' : fanHeader(id));
  const driveModel = (id: string) => labels.nvme[id] ?? id;
  const driveLabel = (id: string) => specEdits?.values[id] || driveLabels[id] || driveModel(id);

  const value: App = {
    status, agents, agentId, setAgentId, agent, sample, sampleAt, stale, live, connected, send, onTerminal, onRemote, firing, onAlert, logTick, updateAvailable,
    coreCfg, reloadCoreCfg, fanPrefs, setFanPrefs, driveLabels, specs, specEdits, setSpecEdits, hiddenActions, setHiddenActions,
    fanHeader, fanLabel, driveModel, driveLabel,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
