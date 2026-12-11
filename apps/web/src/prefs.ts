// Choices kept on this device only (localStorage): theme, the stats chart view, the Stats page layout, open Settings cards.
import { useSyncExternalStore } from 'react';
import { cleanLayout, type Layout } from './statsLayout.ts';

export type Theme = '' | 'dark' | 'light'; // '' = auto (follows the device)
export type ChartView = 'list' | 'grid';

const subs = new Set<() => void>();
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const changed = () => { for (const fn of subs) fn(); };

export const getTheme = () => (localStorage.getItem('theme') ?? '') as Theme;
export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('theme', t);
  changed();
}
export const useTheme = () => useSyncExternalStore(subscribe, getTheme);

export const getView = () => (localStorage.getItem('statsView') ?? 'list') as ChartView;
export function setView(v: ChartView) {
  localStorage.setItem('statsView', v);
  changed();
}
export const useView = () => useSyncExternalStore(subscribe, getView);

// Stats page layout. Parsed once per stored string, so useSyncExternalStore gets the same object back.
let layoutRaw: string | null | undefined, layoutVal: Layout;
export function getLayout(): Layout {
  const raw = localStorage.getItem('statsLayout');
  if (raw !== layoutRaw) {
    layoutRaw = raw;
    try { layoutVal = cleanLayout(raw == null ? null : JSON.parse(raw)); } catch { layoutVal = cleanLayout(null); }
  }
  return layoutVal;
}
export function setLayout(l: Layout | null) { // null = back to the default
  if (l) localStorage.setItem('statsLayout', JSON.stringify(cleanLayout(l)));
  else localStorage.removeItem('statsLayout');
  changed();
}
export const useLayout = () => useSyncExternalStore(subscribe, getLayout);

// Settings cards that are open, as ids.
const foldsRaw = () => localStorage.getItem('settingsOpen') ?? '[]';
function parseFolds(raw: string): string[] {
  try { const l = JSON.parse(raw); return Array.isArray(l) ? l : []; } catch { return []; }
}
export const useOpenFolds = () => parseFolds(useSyncExternalStore(subscribe, foldsRaw));
export function setFoldOpen(id: string, open: boolean) {
  const rest = parseFolds(foldsRaw()).filter((x) => x !== id);
  localStorage.setItem('settingsOpen', JSON.stringify(open ? [...rest, id] : rest));
  changed();
}
export function closeAllFolds() {
  localStorage.setItem('settingsOpen', '[]');
  changed();
}

// The theme actually showing (auto resolves to the device's choice). Charts read colours from CSS.
export const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
