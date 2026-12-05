// PoC 6b: agent. Dials core, says hello, sends a sample every second,
// answers commands, reconnects with backoff. Run: node poc/agent.ts
import { hostname, platform } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import { readSample } from './sensors.ts';

const run = promisify(execFile);
const CORE_URL = process.env.CORE_URL ?? 'ws://127.0.0.1:8302/agent';
const TOKEN = process.env.AGENT_TOKEN ?? 'poc-token';
const AGENT_ID = hostname();

// Only allow-listed actions (never arbitrary commands from the network).
const ACTIONS: Record<string, [string, string[]]> = {
  volumeGet: ['wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@']],
};

async function handle(msg: any): Promise<any> {
  if (msg.type === 'action.run') {
    const a = ACTIONS[msg.payload.name];
    if (!a) throw new Error(`unknown action ${msg.payload.name}`);
    const { stdout } = await run(a[0], a[1], { timeout: 10_000 });
    return stdout.trim();
  }
  throw new Error(`unknown command ${msg.type}`);
}

let backoff = 1000;
function connect() {
  const ws = new WebSocket(CORE_URL, { headers: { authorization: `Bearer ${TOKEN}` } });
  let timer: NodeJS.Timeout | undefined;

  ws.on('open', () => {
    backoff = 1000;
    console.log('connected to core');
    ws.send(JSON.stringify({ type: 'hello', agentId: AGENT_ID, payload: { os: platform(), version: 'poc', capabilities: ['sensors', 'actions'] } }));
    readSample();
    timer = setInterval(() => ws.send(JSON.stringify({ type: 'samples', agentId: AGENT_ID, payload: readSample() })), 1000);
  });
  ws.on('message', async (raw) => {
    const msg = JSON.parse(String(raw));
    try { ws.send(JSON.stringify({ id: msg.id, ok: true, result: await handle(msg) })); }
    catch (e: any) { ws.send(JSON.stringify({ id: msg.id, ok: false, error: e.message })); }
  });
  ws.on('close', () => {
    clearInterval(timer);
    console.log(`disconnected, retry in ${backoff / 1000}s`);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  });
  ws.on('error', (e) => console.log('ws error:', e.message)); // 'close' follows
}
connect();
