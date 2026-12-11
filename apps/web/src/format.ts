// Number formatting + the Cool/Warm/Hot levels used across the pages.
type N = number | null | undefined;

export const n0 = (v: N) => (v == null || Number.isNaN(v) ? '–' : String(Math.round(v)));
export const n1 = (v: N) => (v == null || Number.isNaN(v) ? '–' : (Math.round(v * 10) / 10).toFixed(1));
export const ghz = (mhz: N) => (mhz ? (mhz / 1000).toFixed(2) : '–');
export const pct = (v: N) => (v == null ? '–' : `${Math.round(v)}%`);
export const mb = (v: number) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`);

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;
export function bytes(v: N): string {
  if (v == null || Number.isNaN(v)) return '–';
  if (v >= GB) return `${(v / GB).toFixed(1)} GB`;
  if (v >= MB) return `${(v / MB).toFixed(1)} MB`;
  if (v >= KB) return `${Math.round(v / KB)} KB`;
  return `${Math.round(v)} B`;
}
export const speed = (v: N): string => (v == null || Number.isNaN(v) ? '–' : `${bytes(v)}/s`);

export type Level = 'cool' | 'warm' | 'hot' | 'off';
export type Limits = [warm: number, hot: number]; // °C
export const LIMITS: Record<'cpu' | 'gpuJunction' | 'gpuEdge' | 'nvme', Limits> = {
  cpu: [70, 85], gpuJunction: [85, 100], gpuEdge: [75, 90], nvme: [60, 70],
};
export function level(v: N, [warm, hot]: Limits): Level {
  return v == null ? 'off' : v >= hot ? 'hot' : v >= warm ? 'warm' : 'cool';
}
export const LEVEL_TEXT: Record<Level, string> = { cool: 'Cool', warm: 'Warm', hot: 'Hot', off: 'No data' };
export const usageLevel = (p: N) => (p == null ? '' : p >= 90 ? 'hot' : p >= 70 ? 'warm' : '');

export const dateTime = (ts: number, seconds = false) =>
  new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
