// Updates: core checks GitHub releases for a newer version; the user updates each PC by hand (Settings → Updates).
// The agent on that PC runs the release's install.sh in the background (modules/update).

// GitHub repo the releases come from (a fork changes this one line).
export const REPO = 'rem029/pc-dashboard';

// Release tags we accept: v1.2.3 or v1.2.3-beta.4
export const TAG_RE = /^v\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,30})?$/;

// Semver order: -1 a < b, 0 same, 1 a > b. A pre-release is lower than its release (1.0.0-beta.2 < 1.0.0).
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [main, pre = ''] = v.replace(/^v/, '').split(/-(.*)/s);
    return { nums: main.split('.').map((n) => Number(n) || 0), pre: pre ? pre.split('.') : [] };
  };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i++) if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) < (y.nums[i] ?? 0) ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

// First release with update.info / update.run: an older one can't be updated from the browser (install line instead).
export const FIRST_SELF_UPDATE = '0.7.0-beta.1';

export type Release = { tag: string; version: string; date: string; notes: string; prerelease: boolean; url: string };

// GET /api/updates
export type UpdatesReply = {
  coreVersion: string;
  backupPath: string;         // database copy made before every update (or going back)
  channel: 'stable' | 'beta';
  checkOn: boolean;
  checkedAt: number | null;   // last check that reached GitHub
  error: string | null;       // last check failed: why
  latest: Release | null;     // newest release on the channel
};

// Agent command update.info: can this PC update itself from the browser?
export type UpdateInfo = {
  ok: boolean;
  mode: 'all' | 'agent' | null;   // all = this PC also runs the dashboard (core); agent = agent only
  reason?: string;                // ok = false: why not, in plain words
  fix?: string;                   // ... and the command to run instead
};

// Agent command update.run { tag }: started in the background, the agent restarts in a few seconds.
export type UpdateStarted = { unit: string; log: string };
