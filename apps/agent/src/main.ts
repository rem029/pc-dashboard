// Agent: runs on the PC as the user. Dials core over one WebSocket, sends a sample every second,
// answers commands (fans, terminal, actions). Reconnects with backoff.
// Run: CORE_URL=ws://127.0.0.1:8300/agent AGENT_TOKEN=... node apps/agent/src/main.ts
import { hostname, platform } from 'node:os';
import WebSocket from 'ws';
import { readSample } from './sensors.ts';
import { initFans, fanTick, fanState, setFanConfig, fanSummary, fansAvailable, startCalibration, stopCalibration, startControlTest } from './fans.ts';
import { listActions, runAction } from './actions.ts';
import { listProcesses, endProcess } from './processes.ts';
import { openTerminal, terminalInput, terminalResize, closeTerminal, closeAllTerminals } from './terminal.ts';

const CORE_URL = process.env.CORE_URL ?? 'ws://127.0.0.1:8300/agent';
const TOKEN = process.env.AGENT_TOKEN ?? 'dev-agent-token';
const AGENT_ID = process.env.AGENT_ID ?? hostname();
const DEBUG = !!process.env.DEBUG;

let ws: WebSocket | null = null;
function send(type: string, payload: any) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, agentId: AGENT_ID, payload }));
}

async function handle(type: string, p: any): Promise<any> {
  switch (type) {
    case 'fans.state': return fanState();
    case 'fans.setConfig': return setFanConfig(p.config);
    case 'fans.calibrate': return startCalibration(String(p.fan));
    case 'fans.calibrateStop': return stopCalibration();
    case 'fans.test': return startControlTest(String(p.fan));
    case 'processes.list': return listProcesses();
    case 'processes.end': return endProcess(Number(p.pid), !!p.force);
    case 'actions.list': return listActions();
    case 'action.run': return runAction(p.name);
    case 'terminal.open': return openTerminal(p.sid, p.cols ?? 80, p.rows ?? 24, send);
    case 'terminal.input': return terminalInput(p.sid, p.d);
    case 'terminal.resize': return terminalResize(p.sid, p.cols, p.rows);
    case 'terminal.close': return closeTerminal(p.sid);
    default: throw new Error(`unknown command ${type}`);
  }
}

// Sampling + fan loop runs even when core is offline (fans must keep working).
readSample();
initFans();
setInterval(() => {
  const s = readSample();
  fanTick(s);
  send('samples', { ...s, fanCtl: fanSummary() });
}, 1000);

let backoff = 1000;
function connect() {
  ws = new WebSocket(CORE_URL, { headers: { authorization: `Bearer ${TOKEN}` } });
  ws.on('open', () => {
    backoff = 1000;
    console.log(`connected to core ${CORE_URL} as ${AGENT_ID}`);
    const caps = ['sensors', 'actions', 'terminal', 'processes', ...(fansAvailable().ok ? ['fans'] : [])];
    send('hello', { os: platform(), version: '0.2.0', capabilities: caps });
  });
  ws.on('message', async (raw) => {
    const msg = JSON.parse(String(raw));
    if (DEBUG) console.log('<-', String(raw).slice(0, 200));
    try {
      const result = await handle(msg.type, msg.payload ?? {});
      if (msg.id) ws?.send(JSON.stringify({ id: msg.id, ok: true, result }));
    } catch (e: any) {
      console.error(`[agent] ${msg.type} failed: ${e.message}`);
      if (msg.id) ws?.send(JSON.stringify({ id: msg.id, ok: false, error: e.message }));
    }
  });
  ws.on('close', () => {
    closeAllTerminals(); // nobody can see them any more
    console.log(`disconnected, retry in ${backoff / 1000}s`);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  });
  ws.on('error', (e) => console.log('ws error:', e.message)); // 'close' follows
}
connect();
