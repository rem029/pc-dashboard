// The agent's one WebSocket to core. Reconnects with backoff (1 s .. 30 s). Commands with an id get a reply.
import WebSocket from 'ws';
import { logger, isDebug } from '../../shared/log.ts';

const log = logger('conn');

export type Handler = (type: string, payload: any) => Promise<unknown>;
type Opts = { url: string; token: string; agentId: string; onOpen: () => void; onClose: () => void; handle: Handler };

export function connect(o: Opts) {
  let ws: WebSocket | null = null;
  let backoff = 1000;

  function send(type: string, payload: unknown) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, agentId: o.agentId, payload }));
  }

  function open() {
    ws = new WebSocket(o.url, { headers: { authorization: `Bearer ${o.token}` } });
    ws.on('open', () => {
      backoff = 1000;
      log.info(`connected to ${o.url} as ${o.agentId}`);
      o.onOpen();
    });
    ws.on('message', async (raw) => {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return log.warn('bad message from core', String(raw).slice(0, 100)); }
      if (isDebug && msg.type !== 'terminal.input') log.debug(`<- ${String(raw).slice(0, 200)}`);
      const reply = (r: object) => { if (msg.id && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id: msg.id, ...r })); };
      try {
        reply({ ok: true, result: await o.handle(msg.type, msg.payload ?? {}) });
      } catch (e: any) {
        log.warn(`${msg.type} failed`, e);
        reply({ ok: false, error: e.message });
      }
    });
    ws.on('close', () => {
      o.onClose();
      log.info(`disconnected, retry in ${backoff / 1000}s`);
      setTimeout(open, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    });
    ws.on('error', (e) => log.warn('socket error', e)); // 'close' follows
  }

  open();
  return { send };
}
