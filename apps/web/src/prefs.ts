// Choices kept on this device only (localStorage): theme and the stats chart layout.
import { useSyncExternalStore } from 'react';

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

// The theme actually showing (auto resolves to the device's choice). Charts read colours from CSS.
export const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
