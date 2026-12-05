// Agent: quick actions (Linux). Allow-list only: the network can pick a name, never a command.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
const run = promisify(execFile);

type Action = { label: string; cmd: string; args: string[]; confirm: boolean };

const ACTIONS: Record<string, Action> = {
  volumeGet:   { label: 'Volume?',           cmd: 'wpctl', args: ['get-volume', '@DEFAULT_AUDIO_SINK@'], confirm: false },
  volumeUp:    { label: 'Volume +5%',        cmd: 'wpctl', args: ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'], confirm: false },
  volumeDown:  { label: 'Volume -5%',        cmd: 'wpctl', args: ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%-'], confirm: false },
  mute:        { label: 'Mute toggle',       cmd: 'wpctl', args: ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], confirm: false },
  tvOn:        { label: 'TV on',             cmd: 'kscreen-doctor', args: ['output.HDMI-A-2.enable'], confirm: false },
  tvOff:       { label: 'TV off',            cmd: 'kscreen-doctor', args: ['output.HDMI-A-2.disable'], confirm: false },
  lock:        { label: 'Lock',              cmd: 'loginctl', args: ['lock-session'], confirm: true },
  suspend:     { label: 'Sleep',             cmd: 'systemctl', args: ['suspend'], confirm: true },
  reboot:      { label: 'Reboot',            cmd: 'systemctl', args: ['reboot'], confirm: true },
  bootWindows: { label: 'Reboot to Windows', cmd: '/usr/bin/boot-windows', args: [], confirm: true },
};

function which(cmd: string): boolean {
  if (cmd.startsWith('/')) return existsSync(cmd);
  return (process.env.PATH ?? '').split(':').some((d) => existsSync(`${d}/${cmd}`));
}

export function listActions() {
  return Object.entries(ACTIONS)
    .filter(([, a]) => which(a.cmd))
    .map(([name, a]) => ({ name, label: a.label, confirm: a.confirm }));
}

export async function runAction(name: string) {
  const a = ACTIONS[name];
  if (!a) throw new Error(`unknown action ${name}`);
  const { stdout, stderr } = await run(a.cmd, a.args, { timeout: 15_000 });
  return (stdout || stderr).trim().slice(0, 500);
}
