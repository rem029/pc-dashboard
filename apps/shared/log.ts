// Tiny logger used by core and agent: `const log = logger('fans'); log.info('took over', { fan })`.
// Prints "HH:MM:SS INFO  [fans] took over {"fan":"nct6798-fan2"}". Level from LOG_LEVEL (debug|info|warn|error),
// DEBUG=1 is the same as LOG_LEVEL=debug.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

const envLevel = (process.env.DEBUG ? 'debug' : process.env.LOG_LEVEL ?? 'info') as Level;
const minLevel = LEVELS[envLevel] ?? LEVELS.info;

function print(level: Level, tag: string, msg: string, ctx?: unknown) {
  if (LEVELS[level] < minLevel) return;
  const time = new Date().toTimeString().slice(0, 8);
  const extra = ctx === undefined ? '' : ' ' + (ctx instanceof Error ? ctx.message : JSON.stringify(ctx));
  const line = `${time} ${level.toUpperCase().padEnd(5)} [${tag}] ${msg}${extra}`;
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}

export function logger(tag: string) {
  return {
    debug: (msg: string, ctx?: unknown) => print('debug', tag, msg, ctx),
    info: (msg: string, ctx?: unknown) => print('info', tag, msg, ctx),
    warn: (msg: string, ctx?: unknown) => print('warn', tag, msg, ctx),
    error: (msg: string, ctx?: unknown) => print('error', tag, msg, ctx),
  };
}
export const isDebug = minLevel <= LEVELS.debug;
