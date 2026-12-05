// Quick actions on Linux (KDE Plasma). Allow-list only: the network picks a name, never a command.
// Actions whose program is missing are not listed. TV on/off only appears when a TV output is set in Settings.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
const run = promisify(execFile);

type Action = { label: string; cmd: string; args: string[]; confirm: boolean };

function actions(tvOutput: string): Record<string, Action> {
  const tv: Record<string, Action> = tvOutput ? {
    tvOn: { label: 'TV on', cmd: 'kscreen-doctor', args: [`output.${tvOutput}.enable`], confirm: false },
    tvOff: { label: 'TV off', cmd: 'kscreen-doctor', args: [`output.${tvOutput}.disable`], confirm: false },
  } : {};
  return {
    volumeGet:   { label: 'Volume?',           cmd: 'wpctl', args: ['get-volume', '@DEFAULT_AUDIO_SINK@'], confirm: false },
    volumeUp:    { label: 'Volume +5%',        cmd: 'wpctl', args: ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'], confirm: false },
    volumeDown:  { label: 'Volume -5%',        cmd: 'wpctl', args: ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%-'], confirm: false },
    mute:        { label: 'Mute toggle',       cmd: 'wpctl', args: ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], confirm: false },
    ...tv,
    lock:        { label: 'Lock',              cmd: 'loginctl', args: ['lock-session'], confirm: true },
    suspend:     { label: 'Sleep',             cmd: 'systemctl', args: ['suspend'], confirm: true },
    reboot:      { label: 'Reboot',            cmd: 'systemctl', args: ['reboot'], confirm: true },
    bootWindows: { label: 'Reboot to Windows', cmd: '/usr/bin/boot-windows', args: [], confirm: true },
  };
}

function which(cmd: string): boolean {
  if (cmd.startsWith('/')) return existsSync(cmd);
  return (process.env.PATH ?? '').split(':').some((d) => existsSync(`${d}/${cmd}`));
}

export function listActions(tvOutput: string) {
  return Object.entries(actions(tvOutput))
    .filter(([, a]) => which(a.cmd))
    .map(([name, a]) => ({ name, label: a.label, confirm: a.confirm }));
}

export async function runAction(name: string, tvOutput: string) {
  const a = actions(tvOutput)[name];
  if (!a) throw new Error(`unknown action ${name}`);
  if (!which(a.cmd)) throw new Error(`${a.cmd} is not installed on this PC`);
  const { stdout, stderr } = await run(a.cmd, a.args, { timeout: 15_000 });
  return (stdout || stderr).trim().slice(0, 500);
}
