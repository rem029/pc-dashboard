// Remote control module (phase 7, PoC = view only): screen capture -> WebRTC video straight to the browser.
// Core only relays signaling (offer/answer/ICE); the video goes browser <-> agent directly over the tailnet.
import { platform } from 'node:os';
import { REMOTE_PRESETS, isRemoteQuality, type Availability } from '../../../../shared/protocol.ts';
import type { Section, Values } from '../../../../shared/settings.ts';
import { defaults } from '../../../../shared/settings.ts';
import type { AgentModule, Send } from '../types.ts';
import { checkLinux, startRemote, remoteSignal, stopRemote } from './linux.ts';

const SETTINGS: Section = {
  id: 'remote', title: 'Remote control (this PC)',
  fields: [
    { key: 'enabled', label: 'Allow remote viewing', help: 'Off = nobody can see this screen from the dashboard.', type: 'bool', default: true },
    { key: 'control', label: 'Allow remote control (mouse + keyboard)', help: 'Off = viewers can only watch. On = anyone logged in to this dashboard can click and type on this PC. The first session asks once on the PC (KDE dialog) to allow input.', type: 'bool', default: false },
    { key: 'fps', label: 'Frames per second (Normal quality)', type: 'int', min: 5, max: 60, unit: 'fps', default: 30 },
    { key: 'kbps', label: 'Video bitrate (Normal quality)', help: 'Higher = sharper, needs a faster connection. 8000 is good on Wi-Fi. The viewer can also pick High / Low / Data saver per screen on the Remote page.', type: 'int', min: 1000, max: 50000, unit: 'kbit/s', default: 8000 },
  ],
};
let settings: Values = defaults(SETTINGS);
const availability: Availability = platform() === 'linux' ? checkLinux() : { ok: false, reason: `not built for ${platform()} yet` };

export function remoteModule(send: Send): AgentModule {
  return {
    id: 'remote',
    title: 'Remote',
    available: () => availability,
    settings: SETTINGS,
    applySettings: (v) => {
      const controlChanged = v.control !== settings.control;
      settings = v;
      if (!v.enabled || controlChanged) stopRemote(); // the viewer starts again with the new permission
    },
    onDisconnect: () => stopRemote(), // the viewer can't see it any more
    commands: {
      'remote.start': (p) => {
        if (!settings.enabled) throw new Error('Remote viewing is turned off in Settings');
        // 'normal' (or unknown) = the fps + bitrate from Settings at full size; other presets are fixed.
        const wanted: unknown = p.quality;
        const q = isRemoteQuality(wanted) && wanted !== 'normal' ? REMOTE_PRESETS[wanted] : null;
        const video = q ?? { fps: Number(settings.fps), kbps: Number(settings.kbps), scale: 1 };
        return startRemote(String(p.rid), video, Number(p.monitor) || 0, p.reset === true, settings.control === true, send);
      },
      'remote.signal': (p) => remoteSignal(String(p.rid), p.msg ?? {}),
      'remote.stop': (p) => stopRemote(String(p.rid)),
    },
  };
}
