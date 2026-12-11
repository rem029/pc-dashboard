// Agent: runs on the PC as the user. Reads sensors every second, drives the fans, and answers core's commands.
// Every feature is a module (modules/<id>/index.ts); commands are routed by name ("fans.state" -> fans).
// Bootstrap env only: CORE_URL, AGENT_TOKEN, AGENT_ID (default: hostname). Everything else = Settings in the UI.
// Run: node --env-file=~/.config/pc-dashboard/dev.env apps/agent/src/main.ts
import { hostname, platform } from 'node:os';
import { readFileSync } from 'node:fs';
import { logger } from '../../shared/log.ts';
import { PROTOCOL_VERSION, type Hello } from '../../shared/protocol.ts';
import type { AgentModule } from './modules/types.ts';
import { sensors, reader } from './modules/sensors/index.ts';
import { fans, initFans, fanSummary } from './modules/fans/index.ts';
import { processes } from './modules/processes/index.ts';
import { network } from './modules/network/index.ts';
import { stressModule } from './modules/stress/index.ts';
import { terminalModule } from './modules/terminal/index.ts';
import { actions } from './modules/actions/index.ts';
import { remoteModule } from './modules/remote/index.ts';
import { update } from './modules/update/index.ts';
import { connect } from './connection.ts';
import { applySettings, loadCachedSettings, currentSettings } from './settings.ts';

const log = logger('agent');
// package.json sits 3 folders up, in the repo and in the installed app alike; its version = the release tag.
const VERSION: string = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
const CORE_URL = process.env.CORE_URL ?? 'ws://127.0.0.1:8300/agent';
const TOKEN = process.env.AGENT_TOKEN ?? 'dev-agent-token';
const AGENT_ID = process.env.AGENT_ID ?? hostname();

const conn = connect({ url: CORE_URL, token: TOKEN, agentId: AGENT_ID, onOpen: sayHello, onClose, handle });
const MODULES: AgentModule[] = [sensors, fans, processes, network, stressModule(conn.send), terminalModule(conn.send), actions, remoteModule(conn.send), update];
loadCachedSettings(MODULES);

function sayHello() {
  const hello: Hello = {
    protocol: PROTOCOL_VERSION, os: platform(), version: VERSION,
    modules: MODULES.map((m) => ({ id: m.id, title: m.title, available: m.available(), settings: m.settings ?? null })),
    labels: reader.sensorLabels(),
    specs: reader.readSpecs(),
    settings: currentSettings(),
  };
  conn.send('hello', hello);
}

function onClose() {
  for (const m of MODULES) m.onDisconnect?.();
}

async function handle(type: string, payload: any): Promise<unknown> {
  if (type === 'settings.apply') return applySettings(MODULES, payload);
  const m = MODULES.find((x) => type in x.commands);
  if (!m) throw new Error(`unknown command ${type}`);
  const a = m.available();
  if (!a.ok) throw new Error(`${m.title}: ${a.reason}`);
  return m.commands[type](payload);
}

// Sampling + fan loop run even when core is offline (fans must keep working).
initFans();
reader.readSample(); // first call primes CPU % and CPU W
setInterval(() => {
  const s = { ...reader.readSample(), fanCtl: {} };
  for (const m of MODULES) {
    try { m.tick?.(s); } catch (e) { log.error(`${m.id} tick failed`, e); }
  }
  s.fanCtl = fanSummary();
  conn.send('samples', s);
}, 1000);
log.info(`agent ${VERSION} for ${AGENT_ID}, core ${CORE_URL}`);
