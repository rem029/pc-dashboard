// Shared fan and drive display names + which fans are shown (used by MCP and the desktop widget).
import { getJSON } from './settings.ts';
import { agentLabels } from './agents.ts';

export const fanName = (
  pc: string,
  id: string,
  labels: Record<string, string> | undefined = getJSON('ui.fans')?.labels,
  found: Record<string, string> | undefined = agentLabels(pc)?.fans,
): string => labels?.[id] || found?.[id] || (id === 'gpu' ? 'GPU fans' : id);

// Fans the user picked to show (Stats -> Fans -> Customize); null = all.
// Same rule as the web UI: the user's list, or (no list) every fan that spins + the GPU fan.
export function fanShown(id: string, rpm: number | null, shown: string[] | null | undefined = getJSON('ui.fans')?.shown): boolean {
  return Array.isArray(shown) ? shown.includes(id) : id === 'gpu' || (rpm ?? 0) > 0;
}

export const driveName = (
  pc: string,
  id: string,
  specValues: Record<string, string> | undefined = getJSON('ui.specs')?.[pc]?.values,
  labels: Record<string, string> | undefined = getJSON('ui.drives')?.labels,
  found: Record<string, string> | undefined = agentLabels(pc)?.nvme,
): string => specValues?.[id] || labels?.[id] || found?.[id] || id;
