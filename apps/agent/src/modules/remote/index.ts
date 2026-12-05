// Remote control module: slot only. Built in phase 7 (own WebRTC helper: portal screen capture -> GStreamer
// -> browser, input over a data channel). Core will only relay signaling; video goes browser <-> agent directly.
import type { AgentModule } from '../types.ts';

export const remote: AgentModule = {
  id: 'remote',
  title: 'Remote control',
  available: () => ({ ok: false, reason: 'not built yet (phase 7)' }),
  commands: {},
};
