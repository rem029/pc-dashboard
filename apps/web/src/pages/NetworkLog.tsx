// Optional network log view (GET /api/netlog). Lets the user turn the log on or off for all PCs,
// filter by search/direction/new-only, and clear a PC's saved rows.
import { useEffect, useRef, useState } from 'react';
import type { NetLogReply } from '../../../shared/network.ts';
import type { Values } from '../../../shared/settings.ts';
import { api, errorText } from '../api.ts';
import { ask } from '../dialog.tsx';
import { bytes, dateTime } from '../format.ts';
import { useApp } from '../state.tsx';
import { Card, Err, Seg } from '../ui.tsx';
import { KIND_TEXT, appLabel } from './net.ts';

type DirFilter = 'all' | 'out' | 'in';

export function NetworkLog() {
  const { agentId, coreCfg, reloadCoreCfg } = useApp();
  const [reply, setReply] = useState<NetLogReply | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [dir, setDir] = useState<DirFilter>('all');
  const [onlyNew, setOnlyNew] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const prevAgent = useRef(agentId);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (prevAgent.current !== agentId) {
      prevAgent.current = agentId;
      setReply(null);
      setErr('');
    }
    if (!agentId) return;
    let cancelled = false;

    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      const params = new URLSearchParams({ agent: agentId });
      if (debouncedQ) params.set('q', debouncedQ);
      if (dir !== 'all') params.set('dir', dir);
      if (onlyNew) params.set('new', '1');
      try {
        const res = await api<NetLogReply>(`/api/netlog?${params.toString()}`);
        if (cancelled) return;
        setReply(res);
        setErr('');
      } catch (e) {
        if (cancelled) return;
        setErr(errorText(e));
      }
    };

    load();
    const timer = setInterval(load, 10_000);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [agentId, debouncedQ, dir, onlyNew, reloadTick]);

  const enabled = reply ? reply.enabled : Boolean(coreCfg.network?.enabled);
  const days = Number(reply?.days ?? coreCfg.network?.days ?? 7);
  const hasFilters = Boolean(q.trim() || debouncedQ || dir !== 'all' || onlyNew);
  const showTable = enabled || hasFilters || (reply !== null && reply.total > 0);

  const setLogEnabled = async (next: boolean) => {
    setBusy(true);
    try {
      await api<Values>('/api/settings/core/network', {
        method: 'PUT',
        body: { enabled: next, days },
      });
      reloadCoreCfg();
      setErr('');
      setReloadTick((n) => n + 1);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    if (!agentId) return;
    const yes = await ask({
      title: `Clear network log for ${agentId}?`,
      body: `Deletes every saved network log row for ${agentId}. This cannot be undone.`,
      ok: `Clear ${agentId} log`,
      danger: true,
    });
    if (!yes) return;
    setBusy(true);
    try {
      await api(`/api/netlog?agent=${encodeURIComponent(agentId)}`, { method: 'DELETE' });
      setErr('');
      setReloadTick((n) => n + 1);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Err msg={err} />

      {!enabled ? (
        <Card title="Network log" right={<span className="badge">all PCs</span>}>
          <p style={{ marginTop: 0 }}>
            Records which app talked to which address, keeping one line per app and address each day.
            It is close to a browsing history, so it stays off unless you turn it on.
            Everything is stored only on this dashboard PC and deleted after {days} {days === 1 ? 'day' : 'days'}.
          </p>
          <p className="hint">
            Applies to all PCs of this dashboard. You can change how many days are kept in Settings → Network log.
          </p>
          <div className="row">
            <button type="button" className="primary" disabled={busy} onClick={() => setLogEnabled(true)}>
              Turn on the log
            </button>
          </div>
        </Card>
      ) : (
        <div className="row">
          <span>
            <b>Log is on</b> · kept for {days} {days === 1 ? 'day' : 'days'} <span className="dim">(all PCs)</span>
          </span>
          <button type="button" className="small" disabled={busy} onClick={() => setLogEnabled(false)}>
            Turn off
          </button>
        </div>
      )}

      {showTable && (
        <>
          <div className="row">
            <input
              type="search"
              placeholder="Search app or address"
              style={{ flex: 1, minWidth: 180 }}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Seg value={dir} options={[['all', 'All'], ['out', 'Out'], ['in', 'In']]} onChange={setDir} />
            <label className="row" style={{ margin: 0 }} title="First time this app used this address">
              <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
              New only
            </label>
            <button type="button" className="small danger" disabled={busy} onClick={clear}>
              Clear log
            </button>
          </div>

          {reply && reply.total > reply.rows.length && (
            <p className="dim">Showing the newest {reply.rows.length} of {reply.total}</p>
          )}

          <div className="card table-wrap">
            {!reply ? (
              <p className="dim" style={{ margin: 8 }}>Loading…</p>
            ) : reply.rows.length === 0 ? (
              <p className="hint" style={{ margin: 8 }}>
                {hasFilters ? 'Nothing matches the current filters.' : 'Nothing logged yet.'}
              </p>
            ) : (
              <table className="nets">
                <thead>
                  <tr>
                    <th>App</th>
                    <th>Address</th>
                    <th className="hide-sm">Direction</th>
                    <th className="num">Times</th>
                    <th className="num">Download</th>
                    <th className="num">Upload</th>
                    <th className="hide-sm">First seen</th>
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {reply.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="n-full">
                        <span className="name">{appLabel(r.app)}</span>
                        {r.isNew && <> <span className="badge" title="First time this app used this address">New</span></>}
                      </td>
                      <td className="n-full">
                        <span className="sm-only dim">{r.dir === 'in' ? 'In ← ' : 'Out → '}</span>
                        <span className="mono net-addr">{r.address}</span>
                        <small>:{r.port} · {r.proto.toUpperCase()} · {KIND_TEXT[r.kind]}</small>
                      </td>
                      <td className="hide-sm">{r.dir === 'in' ? 'In' : 'Out'}</td>
                      <td className="num"><span className="sm-only dim">×</span>{r.times}</td>
                      <td className="num"><span className="sm-only dim">↓ </span>{bytes(r.down)}</td>
                      <td className="num"><span className="sm-only dim">↑ </span>{bytes(r.up)}</td>
                      <td className="hide-sm dim">{dateTime(r.first)}</td>
                      <td className="dim">{dateTime(r.last)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <p className="hint">
            The log looks every 5 seconds: connections shorter than that can be missed. On the first day everything is new.
          </p>
        </>
      )}
    </>
  );
}
