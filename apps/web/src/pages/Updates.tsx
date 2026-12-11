// Settings → Updates card: versions of the dashboard and of each PC, the newest release on the channel,
// and an Update button per PC (by hand only, nothing updates itself). The PC's agent runs install.sh in the
// background; the page watches the agents list until that PC comes back with the new version.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { FIRST_SELF_UPDATE, REPO, compareVersions, type UpdateInfo, type UpdatesReply, type UpdateStarted } from '../../../shared/updates.ts';
import { api, cmd, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { dateTime } from '../format.ts';
import { ask } from '../dialog.tsx';
import { Err, FixBox, Fold } from '../ui.tsx';

const WAIT_MS = 2 * 60e3;
type Run = { target: string; back: boolean; started: number; log: string; failed?: string };

// The installer line for PCs whose agent can't update itself (older than this feature).
const installLine = (tag: string) => `curl -fsSL https://github.com/${REPO}/releases/download/${tag}/install.sh | PCD_VERSION=${tag} bash`;

// children = the settings form (channel, automatic checks); saving it changes coreCfg, which loads the versions again.
export function UpdatesCard({ children }: { children?: ReactNode }) {
  const { agents, coreCfg } = useApp();
  const [u, setU] = useState<UpdatesReply | null>(null);
  const [info, setInfo] = useState<Record<string, UpdateInfo | 'old'>>({});
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => api<UpdatesReply>('/api/updates').then(setU).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load, coreCfg]);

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
        const done = a && (r.back ? compareVersions(a.version, r.target) === 0 : compareVersions(a.version, r.target) >= 0);
        if (done) { delete next[id]; changed = true; load(); }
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
  const start = async (id: string, version: string, i: UpdateInfo, back: boolean) => {
    if (!latest) return;
    const ok = await ask({
      title: back ? `Go back to ${latest.version} on ${id}?` : `Update ${id} to ${latest.version}?`,
      body: <>
        {back && <p>{id} runs {version}. Features added after {latest.version} stop working until you update again. Your settings, password, fans and history stay.</p>}
        {back && compareVersions(latest.version, FIRST_SELF_UPDATE) < 0 && <>
          <p><b>{latest.version} can't update from this page.</b> To come back to {version} later, run this on {id}:</p>
          <FixBox command={installLine(`v${version}`)} />
        </>}
        {i.mode === 'all' && <p>The dashboard runs on this PC too: it restarts, and this page reconnects by itself. A copy of the database is saved first ({u?.backupPath}).</p>}
        <p>Fans go back to the BIOS for a few seconds while the agent restarts.</p>
      </>,
      ok: back ? `Go back to ${latest.version}` : `Update ${id}`,
      danger: back,
    });
    if (!ok) return;
    const run = { target: latest.version, back, started: Date.now() };
    try {
      const r = await api<UpdateStarted>('/api/updates/run', { method: 'POST', body: { agentId: id, back } });
      setRuns((m) => ({ ...m, [id]: { ...run, log: r.log } }));
    } catch (e) { setRuns((m) => ({ ...m, [id]: { ...run, log: '', failed: errorText(e) } })); }
  };

  // Header chip: only what is known. Behind = the dashboard or any connected PC.
  const behind = !!latest && !!u && [u.coreVersion, ...agents.map((a) => a.version)].some((v) => compareVersions(latest.version, v) > 0);
  const state: [cls: string, text: string] | null = behind ? ['hot', 'update available']
    : err || u?.error ? ['off', "couldn't check"]
      : !u ? null
        : latest ? ['ok', 'up to date']
          : ['off', u.checkOn ? 'not checked yet' : 'checks off'];
  return (
    <Fold id="updates" title="Updates" right={state && <span className={`chip ${state[0]}`}>{state[1]}</span>}>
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
            const order = compareVersions(latest.version, a.version);
            const behind = order > 0, ahead = order < 0, todo = order !== 0;   // ahead = runs a beta newer than the channel's newest
            const can = i && i !== 'old' && i.ok ? i : null;
            return (
              <div key={a.id}>
                <div className="item">
                  <div className="name">{a.id}<small>{a.version}{i && i !== 'old' && i.mode === 'all' ? ' · runs the dashboard too' : ''}</small></div>
                  {!todo ? <span className="chip ok">up to date</span>
                    : run && !run.failed ? <span className="chip warm" role="status">{run.back ? 'Going back…' : 'Updating…'}</span>
                    : ahead ? <span className="chip off">newer than {u?.channel}</span>
                    : can ? <button type="button" className="small primary" onClick={() => start(a.id, a.version, can, false)}>Update to {latest.version}</button>
                    : <span className="chip off">update by hand</span>}
                </div>
                {ahead && !run && (
                  <>
                    <p className="hint">
                      {a.id} runs {a.version}, newer than the newest {u?.channel} release ({latest.version}). Nothing to update:
                      it gets updates again when a newer {u?.channel} release comes out. To leave the beta now, go back to {latest.version}.
                    </p>
                    {can ? <div className="row"><button type="button" className="small danger" onClick={() => start(a.id, a.version, can, true)}>Go back to {latest.version}</button></div>
                      : <><p className="hint">{i && i !== 'old' && i.reason ? i.reason : `This PC's agent can't do it from the browser.`} To go back, run this on {a.id}:</p><FixBox command={installLine(latest.tag)} /></>}
                  </>
                )}
                {todo && run && !run.failed && <p className="hint">Installing {run.target}. {i !== 'old' && i?.mode === 'all' ? 'The page reconnects when the dashboard is back.' : 'The PC reconnects when it is done.'}</p>}
                {todo && run?.failed && (
                  <>
                    <Err msg={`${run.back ? 'Going back' : 'Update'} failed: ${run.failed}`} />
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
      {children}
    </Fold>
  );
}
