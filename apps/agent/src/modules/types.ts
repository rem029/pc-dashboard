// The shape every agent module has. main.ts loads them, routes commands by name ("fans.state" -> fans module)
// and calls tick() with each 1 s sample.
import type { Availability, Sample } from '../../../shared/protocol.ts';
import type { Section, Values } from '../../../shared/settings.ts';

export type Send = (type: string, payload: unknown) => void;

export type AgentModule = {
  id: string;
  title: string;
  available(): Availability;
  commands: Record<string, (payload: any) => unknown>; // keys are full command names, e.g. 'fans.state'
  settings?: Section;          // schema; values arrive through applySettings
  applySettings?(values: Values): void;
  tick?(sample: Sample): void; // every second, after the sample is read
  onDisconnect?(): void;       // core went away
};
