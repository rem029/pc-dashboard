// PC specs: what the agent found (hello.specs) + what the user changed or added (settings key ui.specs, per PC).

export type SpecRow = { key: string; label: string; value: string }; // key = stable id ("cpu", "gpu", "drive-xpg-…")
export type SpecEdits = {
  values: Record<string, string>;                 // found row key -> the user's text
  extra: { label: string; value: string }[];      // rows the PC can't report (case, power supply, cooler, …)
};
export type AllSpecEdits = Record<string, SpecEdits>; // by agent id

// What to store: trimmed, without empty texts and texts equal to the found name.
export function cleanValues(found: SpecRow[], values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()] as const)
    .filter(([k, v]) => v && v !== found.find((r) => r.key === k)?.value));
}

// The rows to show: the user's text wins over the found one, the added rows come last.
export function mergeSpecs(found: SpecRow[] | undefined, edits: SpecEdits | undefined): SpecRow[] {
  return [
    ...(found ?? []).map((r) => ({ ...r, value: edits?.values?.[r.key] || r.value })),
    ...(edits?.extra ?? []).map((r, i) => ({ key: `extra-${i}`, label: r.label, value: r.value })),
  ];
}
