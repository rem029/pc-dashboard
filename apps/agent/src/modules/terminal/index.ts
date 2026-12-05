// Terminal module: shell sessions through node-pty. Core relays keystrokes and output; core also enforces
// the "Terminal on/off" and "max sessions" settings. Here: which shell to start.
import type { Section, Values } from '../../../../shared/settings.ts';
import { defaults } from '../../../../shared/settings.ts';
import type { AgentModule, Send } from '../types.ts';
import { openTerminal, terminalInput, terminalResize, closeTerminal, closeAllTerminals } from './pty.ts';

const SETTINGS: Section = {
  id: 'terminal', title: 'Terminal (this PC)',
  fields: [
    { key: 'shell', label: 'Shell', help: 'Program to start, e.g. /bin/bash or /usr/bin/fish. Empty = your login shell.', type: 'string', maxLength: 200, default: '' },
  ],
};
let settings: Values = defaults(SETTINGS);

export function terminalModule(send: Send): AgentModule {
  return {
    id: 'terminal',
    title: 'Terminal',
    available: () => ({ ok: true }),
    settings: SETTINGS,
    applySettings: (v) => { settings = v; },
    onDisconnect: closeAllTerminals, // nobody can see them any more
    commands: {
      'terminal.open': (p) => openTerminal(String(p.sid), p.cols ?? 80, p.rows ?? 24, String(settings.shell), send),
      'terminal.input': (p) => terminalInput(String(p.sid), String(p.d)),
      'terminal.resize': (p) => terminalResize(String(p.sid), Number(p.cols), Number(p.rows)),
      'terminal.close': (p) => closeTerminal(String(p.sid)),
    },
  };
}
