// Bootstrap config: the only settings that come from env vars (everything else is set in the UI).
export const PORT = Number(process.env.PORT ?? 8300);
// Desktop widget port (local only, never publish it with tailscale serve). 0 = off.
export const DISPLAY_PORT = Number(process.env.DISPLAY_PORT ?? 8301);
export const HOST = '127.0.0.1'; // never 0.0.0.0; tailscale serve publishes it on the tailnet
export const DB_PATH = process.env.DB_PATH ?? 'data/pc-dashboard.db';
export const AGENT_TOKEN = process.env.AGENT_TOKEN ?? 'dev-agent-token';
export const ALLOW_ORIGIN = (process.env.ALLOW_ORIGIN ?? '').split(',').filter(Boolean);
export const ROOT = new URL('../../../', import.meta.url).pathname;
// NODE_ENV=development (npm run dev, test copies) = DEV badge in the UI. Unset or anything else = production.
export const DEV = process.env.NODE_ENV === 'development';
