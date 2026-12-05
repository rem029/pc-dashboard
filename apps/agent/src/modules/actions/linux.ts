// Quick actions on Linux (KDE Plasma). Allow-list only: the network picks a name, never a command.
// Actions whose program is missing are not listed. TV on/off only appears when a TV output is set in Settings.
import { execFile } from 'node:child_process';
import type { ActionInfo } from '../../../../shared/commands.ts';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
const run = promisify(execFile);

// confirm: ask first. warn: what is lost (set = destructive: red button, said in the confirm).
type Action = { label: string; cmd: string; args: string[]; confirm: boolean; warn?: string };

function actions(tvOutput: string): Record<string, Action> {
  const tv: Record<string, Action> = tvOutput ? {
    tvOn: { label: 'TV on', cmd: 'kscreen-doctor', args: [`output.${tvOutput}.enable`], confirm: false },
    tvOff: { label: 'TV off', cmd: 'kscreen-doctor', args: [`output.${tvOutput}.disable`], confirm: false },
  } : {};
  return {
    volumeGet:   { label: 'Show volume',       cmd: 'wpctl', args: ['get-volume', '@DEFAULT_AUDIO_SINK@'], confirm: false },
    volumeUp:    { label: 'Volume +5%',        cmd: 'wpctl', args: ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'], confirm: false },
    volumeDown:  { label: 'Volume -5%',        cmd: 'wpctl', args: ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%-'], confirm: false },
    mute:        { label: 'Mute toggle',       cmd: 'wpctl', args: ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], confirm: false },
    ...tv,
    lock:        { label: 'Lock',              cmd: 'loginctl', args: ['lock-session'], confirm: true },
    suspend:     { label: 'Sleep',             cmd: 'systemctl', args: ['suspend'], confirm: true,
      warn: 'The dashboard loses this PC until it wakes up.' },
    reboot:      { label: 'Reboot',            cmd: 'systemctl', args: ['reboot'], confirm: true,
      warn: 'Open apps close without saving, and terminal sessions end. The PC is back here once it has started and you have logged in.' },
    bootWindows: { label: 'Reboot to Windows', cmd: '/usr/bin/boot-windows', args: [], confirm: true,
      warn: 'Open apps close without saving. The PC stays away from the dashboard until it boots Linux again.' },
  };
}

function which(cmd: string): boolean {
  if (cmd.startsWith('/')) return existsSync(cmd);
  return (process.env.PATH ?? '').split(':').some((d) => existsSync(`${d}/${cmd}`));
}

export function listActions(tvOutput: string): ActionInfo[] {
  return Object.entries(actions(tvOutput))
    .filter(([, a]) => which(a.cmd))
    .map(([name, a]) => ({ name, label: a.label, confirm: a.confirm, warn: a.warn ?? null }));
}

export async function runAction(name: string, tvOutput: string) {
  const a = actions(tvOutput)[name];
  if (!a) throw new Error(`unknown action ${name}`);
  if (!which(a.cmd)) throw new Error(`${a.cmd} is not installed on this PC`);
  const { stdout, stderr } = await run(a.cmd, a.args, { timeout: 15_000 });
  return (stdout || stderr).trim().slice(0, 500);
}
