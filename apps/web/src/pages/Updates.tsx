// Settings → Updates card: versions of the dashboard and of each PC, the newest release on the channel,
// and an Update button per PC (by hand only, nothing updates itself). The PC's agent runs install.sh in the
// background; the page watches the agents list until that PC comes back with the new version.
import { useCallback, useEffect, useState } from 'react';
import { REPO, compareVersions, type UpdateInfo, type UpdatesReply, type UpdateStarted } from '../../../shared/updates.ts';
import { api, cmd, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { dateTime } from '../format.ts';
import { ask } from '../dialog.tsx';
import { Card, Err, FixBox } from '../ui.tsx';

const WAIT_MS = 2 * 60e3;
type Run = { target: string; started: number; log: string; failed?: string };

// The installer line for PCs whose agent can't update itself (older than this feature).
const installLine = (tag: string) => `curl -fsSL https://github.com/${REPO}/releases/download/${tag}/install.sh | PCD_VERSION=${tag} bash`;

export function UpdatesCard() {
  const { agents } = useApp();
  const [u, setU] = useState<UpdatesReply | null>(null);
  const [info, setInfo] = useState<Record<string, UpdateInfo | 'old'>>({});
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => api<UpdatesReply>('/api/updates').then(setU).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load]);

  // Ask each PC once whether it can update itself (agents older than this feature don't know the command).
  const ids = agents.map((a) => `${a.id}@${a.version}`).join(',');
  useEffect(() => {
    for (const a of agents) {
      cmd(a.id, 'update.info').then((i) => setInfo((m) => ({ ...m, [a.id]: i })))
        .catch(() => setInfo((m) => ({ ...m, [a.id]: 'old' })));
    }
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  // A running update is done when the PC is back with the new version; failed after 2 min without it.
  useEffect(() => {
    const t = setInterval(() => setRuns((rs) => {
      let changed = false;
      const next = { ...rs };
      for (const [id, r] of Object.entries(rs)) {
        if (r.failed) continue;
        const a = agents.find((x) => x.id === id);
        if (a && compareVersions(a.version, r.target) >= 0) { delete next[id]; changed = true; load(); }
        else if (Date.now() - r.started > WAIT_MS) { next[id] = { ...r, failed: a ? `${id} is back but still runs ${a.version}.` : `${id} has not come back after 2 minutes.` }; changed = true; }
      }
      return changed ? next : rs;
    }), 1000);
    return () => clearInterval(t);
  }, [agents, load]);

  const checkNow = async () => {
    setChecking(true);
    try { setU(await api<UpdatesReply>('/api/updates/check', { method: 'POST' })); setErr(''); } catch (e) { setErr(errorText(e)); }
    setChecking(false);
  };

  const latest = u?.latest;
  const start = async (id: string, i: UpdateInfo) => {
    if (!latest) return;
    const ok = await ask({
      title: `Update ${id} to ${latest.version}?`,
      body: <>
        {i.mode === 'all' && <p>The dashboard runs on this PC too: it restarts, and this page reconnects by itself.</p>}
        <p>Fans go back to the BIOS for a few seconds while the agent restarts.</p>
      </>,
      ok: `Update ${id}`,
    });
    if (!ok) return;
    try {
      const r = await api<UpdateStarted>('/api/updates/run', { method: 'POST', body: { agentId: id } });
      setRuns((m) => ({ ...m, [id]: { target: latest.version, started: Date.now(), log: r.log } }));
    } catch (e) { setRuns((m) => ({ ...m, [id]: { target: latest.version, started: Date.now(), log: '', failed: errorText(e) } })); }
  };

  const newerThanCore = !!latest && !!u && compareVersions(latest.version, u.coreVersion) > 0;
  return (
    <Card title="Updates" right={<span className={`chip ${newerThanCore ? 'hot' : 'ok'}`}>{newerThanCore ? 'update available' : 'up to date'}</span>}>
      {u && (
        <p className="hint" style={{ marginTop: 0 }}>
          Dashboard runs <b>{u.coreVersion}</b>. Newest {u.channel} release: <b>{latest ? latest.version : 'not known yet'}</b>
          {latest?.date && ` (${dateTime(Date.parse(latest.date))})`}.
          {' '}{u.checkOn ? (u.checkedAt ? `Checked ${dateTime(u.checkedAt)}.` : 'Not checked yet.') : 'Automatic checks are off.'}
        </p>
      )}
      <div className="row">
        <button type="button" onClick={checkNow} disabled={checking}>{checking ? 'Checking…' : 'Check now'}</button>
      </div>
      <Err msg={err || u?.error} />

      {latest?.notes && (
        <details>
          <summary>What's new in {latest.version}</summary>
          <pre>{latest.notes}</pre>
          {latest.url && <a href={latest.url} target="_blank" rel="noreferrer">Release on GitHub</a>}
        </details>
      )}

      {latest && (
        <div className="list" style={{ marginTop: 12 }}>
          {agents.map((a) => {
            const i = info[a.id];
            const run = runs[a.id];
            const behind = compareVersions(latest.version, a.version) > 0;
            return (
              <div key={a.id}>
                <div className="item">
                  <div className="name">{a.id}<small>{a.version}{i && i !== 'old' && i.mode === 'all' ? ' · runs the dashboard too' : ''}</small></div>
                  {!behind ? <span className="chip ok">up to date</span>
                    : run && !run.failed ? <span className="chip warm" role="status">Updating…</span>
                    : i && i !== 'old' && i.ok ? <button type="button" className="small primary" onClick={() => start(a.id, i)}>Update to {latest.version}</button>
                    : <span className="chip off">update by hand</span>}
                </div>
                {behind && run && !run.failed && <p className="hint">Installing {run.target}. {i !== 'old' && i?.mode === 'all' ? 'The page reconnects when the dashboard is back.' : 'The PC reconnects when it is done.'}</p>}
                {behind && run?.failed && (
                  <>
                    <Err msg={`Update failed: ${run.failed}`} />
                    {run.log && <><p className="hint">What the installer said, on {a.id}:</p><FixBox command={run.log} /></>}
                  </>
                )}
                {behind && !run && i === 'old' && (
                  <>
                    <p className="hint">This PC's agent is too old to update from the browser. Run this once on {a.id} (add <code>-s -- --agent-only</code> after <code>bash</code> if the dashboard runs on another PC):</p>
                    <FixBox command={installLine(latest.tag)} />
                  </>
                )}
                {behind && !run && i && i !== 'old' && !i.ok && <><p className="hint">{i.reason}</p><FixBox command={i.fix} /></>}
              </div>
            );
          })}
          {agents.length > 1 && <p className="hint">Update the PC that runs the dashboard first.</p>}
        </div>
      )}
      <p className="hint">Nothing updates by itself. Channel and automatic checks: the Updates section below.</p>
    </Card>
  );
}
