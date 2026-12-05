// PoC 4: quick actions (Linux). Each action = one command, run as the user, no sudo.
// Run: node poc/actions.ts            -> lists actions and checks the binaries exist
//      node poc/actions.ts <name>     -> runs one (only "safe" ones unless --yes)
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
const run = promisify(execFile);

type Action = { cmd: string; args: string[]; safe: boolean; label: string };

const ACTIONS: Record<string, Action> = {
  volumeGet:   { label: 'Volume (get)',        cmd: 'wpctl', args: ['get-volume', '@DEFAULT_AUDIO_SINK@'], safe: true },
  volumeUp:    { label: 'Volume +5%',          cmd: 'wpctl', args: ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'], safe: true },
  volumeDown:  { label: 'Volume -5%',          cmd: 'wpctl', args: ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%-'], safe: true },
  screenshot:  { label: 'Screenshot',          cmd: 'spectacle', args: ['-b', '-n', '-f', '-o', '/tmp/pc-dashboard-shot.png'], safe: true },
  monitors:    { label: 'List monitors',       cmd: 'kscreen-doctor', args: ['-o'], safe: true },
  tvOn:        { label: 'TV on',               cmd: 'kscreen-doctor', args: ['output.HDMI-A-2.enable'], safe: false },
  tvOff:       { label: 'TV off',              cmd: 'kscreen-doctor', args: ['output.HDMI-A-2.disable'], safe: false },
  lock:        { label: 'Lock',                cmd: 'loginctl', args: ['lock-session'], safe: false },
  suspend:     { label: 'Sleep',               cmd: 'systemctl', args: ['suspend'], safe: false },
  reboot:      { label: 'Reboot',              cmd: 'systemctl', args: ['reboot'], safe: false },
  bootWindows: { label: 'Reboot to Windows',   cmd: '/usr/bin/boot-windows', args: [], safe: false },
};

function which(cmd: string): boolean {
  if (cmd.startsWith('/')) return existsSync(cmd);
  return (process.env.PATH ?? '').split(':').some((d) => existsSync(`${d}/${cmd}`));
}

const name = process.argv[2];
if (!name) {
  for (const [k, a] of Object.entries(ACTIONS)) {
    console.log(`${which(a.cmd) ? 'ok     ' : 'MISSING'} ${k.padEnd(12)} ${a.safe ? 'safe ' : 'ASK  '} ${a.cmd} ${a.args.join(' ')}`);
  }
} else {
  const a = ACTIONS[name];
  if (!a) throw new Error(`unknown action ${name}`);
  if (!a.safe && !process.argv.includes('--yes')) {
    console.log(`"${name}" is not safe to run in a test; add --yes to really run it.`);
    process.exit(1);
  }
  const t0 = performance.now();
  try {
    const { stdout, stderr } = await run(a.cmd, a.args, { timeout: 10_000 });
    console.log({ ok: true, ms: Math.round(performance.now() - t0), stdout: stdout.trim().slice(0, 400), stderr: stderr.trim() });
  } catch (e: any) {
    console.log({ ok: false, code: e.code, stderr: e.stderr?.trim() });
  }
}
