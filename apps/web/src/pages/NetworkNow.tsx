// Live network view: total download/upload speeds, active connections grouped by app, and open ports.
// Polls network.state every 2 s while visible.
import { Fragment, useEffect, useState } from 'react';
import type { NetDir, NetworkState } from '../../../shared/network.ts';
import { cmd, errorText } from '../api.ts';
import { bytes, speed } from '../format.ts';
import { useApp } from '../state.tsx';
import { Card, Err } from '../ui.tsx';
import { KIND_TEXT, REACH_TEXT, appLabel, groupByApp, mergePorts, type AppGroup } from './net.ts';

export function NetworkNow() {
  const { agentId } = useApp();
  const [data, setData] = useState<NetworkState | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [showInside, setShowInside] = useState(false);
  const [openApps, setOpenApps] = useState<Record<string, boolean>>({});
  const [showLocalPorts, setShowLocalPorts] = useState(false);

  useEffect(() => {
    setData(null);
    setErr('');
    setOpenApps({});
    if (!agentId) return;
    let cancelled = false;

    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const next = await cmd(agentId, 'network.state');
        if (cancelled) return;
        setData(next);
        setErr('');
      } catch (e) {
        if (cancelled) return;
        setErr(errorText(e));
      }
    };

    load();
    const timer = setInterval(load, 2000);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [agentId]);

  const toggleApp = (key: string) => setOpenApps((prev) => ({ ...prev, [key]: !prev[key] }));

  const hasSpeed = !!data && data.measuredOverSec > 0;
  const needle = q.trim().toLowerCase();

  const baseConns = (data?.connections ?? []).filter((c) => showInside || c.kind !== 'this-pc');
  const rawOutCount = baseConns.filter((c) => c.dir === 'out').length;
  const rawInCount = baseConns.filter((c) => c.dir === 'in').length;

  const filteredConns = needle
    ? baseConns.filter((c) =>
        appLabel(c.app).toLowerCase().includes(needle) ||
        c.address.toLowerCase().includes(needle) ||
        String(c.port).includes(needle),
      )
    : baseConns;

  const outGroups = groupByApp(filteredConns.filter((c) => c.dir === 'out'));
  const inGroups = groupByApp(filteredConns.filter((c) => c.dir === 'in'));

  const mergedPorts = mergePorts(data?.ports ?? []);
  const matchingPorts = needle
    ? mergedPorts.filter((p) =>
        appLabel(p.app).toLowerCase().includes(needle) ||
        String(p.port).includes(needle) ||
        p.protos.toLowerCase().includes(needle),
      )
    : mergedPorts;
  const exposedPorts = matchingPorts.filter((p) => p.reach !== 'this-pc');
  const localPorts = matchingPorts.filter((p) => p.reach === 'this-pc');
  const shownPorts = showLocalPorts ? matchingPorts : exposedPorts;

  return (
    <>
      <Err msg={err} />
      <div className="grid">
        <div className="card tile">
          <div className="top"><span className="k">Download</span></div>
          <div className="v">{hasSpeed ? speed(data.total.downBps) : '–'}</div>
        </div>
        <div className="card tile">
          <div className="top"><span className="k">Upload</span></div>
          <div className="v">{hasSpeed ? speed(data.total.upBps) : '–'}</div>
        </div>
      </div>

      <div className="row">
        <input
          type="search"
          placeholder="Search app, address or port"
          style={{ flex: 1, minWidth: 180 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="row" style={{ margin: 0 }}>
          <input type="checkbox" checked={showInside} onChange={(e) => setShowInside(e.target.checked)} />
          Show connections inside this PC
        </label>
      </div>

      {!data ? (
        !err && <p className="dim">Loading…</p>
      ) : (
        <>
          <ConnectionsCard
            title="Going out"
            dir="out"
            groups={outGroups}
            hasSpeed={hasSpeed}
            openApps={openApps}
            onToggle={toggleApp}
            emptyText={needle && rawOutCount > 0 ? 'Nothing matches.' : 'No app is talking to the outside right now.'}
          />

          <ConnectionsCard
            title="Coming in"
            dir="in"
            groups={inGroups}
            hasSpeed={hasSpeed}
            openApps={openApps}
            onToggle={toggleApp}
            emptyText={needle && rawInCount > 0 ? 'Nothing matches.' : 'Nobody is connected to this PC right now.'}
          />

          <Card title="Open ports">
            {shownPorts.length > 0 ? (
              <div className="table-wrap">
                <table className="nets">
                  <thead>
                    <tr>
                      <th>Port</th>
                      <th>App</th>
                      <th>Protocol</th>
                      <th>Who can reach it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownPorts.map((p) => (
                      <tr key={`${p.port}:${p.app}`}>
                        <td className="mono"><b>{p.port}</b></td>
                        <td className="n-grow"><span className="name">{appLabel(p.app)}</span></td>
                        <td className="dim">{p.protos}</td>
                        <td><span className="badge">{REACH_TEXT[p.reach]}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="hint" style={{ marginTop: 0 }}>
                {needle && mergedPorts.length > 0 ? 'Nothing matches.' : 'No ports are open to other devices.'}
              </p>
            )}
            {localPorts.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <button type="button" className="link" onClick={() => setShowLocalPorts(!showLocalPorts)}>
                  {showLocalPorts ? 'Hide them' : `Show ${localPorts.length} port${localPorts.length === 1 ? '' : 's'} only this PC can reach`}
                </button>
              </div>
            )}
            <p className="hint">
              Whole network = every device on the same network can try to connect. A firewall on this PC may still block it.
            </p>
          </Card>

          <p className="hint">
            UDP traffic (video calls, games, parts of the web) has no per-app numbers: the system only counts it in the total. System service = runs as another user, its name needs root.
          </p>
        </>
      )}
    </>
  );
}

function ConnectionsCard({
  title,
  dir,
  groups,
  hasSpeed,
  openApps,
  onToggle,
  emptyText,
}: {
  title: string;
  dir: NetDir;
  groups: AppGroup[];
  hasSpeed: boolean;
  openApps: Record<string, boolean>;
  onToggle: (key: string) => void;
  emptyText: string;
}) {
  return (
    <Card title={title}>
      {groups.length === 0 ? (
        <p className="hint" style={{ marginTop: 0 }}>{emptyText}</p>
      ) : (
        <div className="table-wrap">
          <table className="nets">
            <thead>
              <tr>
                <th>App</th>
                <th className="num">Connections</th>
                <th className="num">Download</th>
                <th className="num">Upload</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const key = `${dir}:${g.app}`;
                const isOpen = !!openApps[key];
                return (
                  <Fragment key={key}>
                    <tr>
                      <td className="n-full">
                        <button
                          type="button"
                          className="net-app"
                          aria-expanded={isOpen}
                          onClick={() => onToggle(key)}
                        >
                          <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                          <span className="name">{appLabel(g.app)}</span>
                        </button>
                      </td>
                      <td className="num"><span className="sm-only dim">×</span>{g.count}</td>
                      <td className="num"><span className="sm-only dim">↓ </span>{hasSpeed ? speed(g.downBps) : '–'}</td>
                      <td className="num"><span className="sm-only dim">↑ </span>{hasSpeed ? speed(g.upBps) : '–'}</td>
                    </tr>
                    {isOpen && g.addresses.map((a) => (
                      <tr key={`${key}/${a.proto}/${a.address}/${a.port}`} className="net-sub">
                        <td className="n-full">
                          <span className="mono net-addr">{a.address}</span>
                          <span className="net-meta">
                            <span className="mono">:{a.port}</span> · {a.proto.toUpperCase()}{' '}
                            <span className="badge">{KIND_TEXT[a.kind]}</span>
                          </span>
                        </td>
                        <td className="num">×{a.count}</td>
                        <td className="num">
                          <span className="sm-only dim">↓ </span>
                          {hasSpeed ? speed(a.downBps) : '–'}
                          {a.down !== null && <small>{bytes(a.down)}</small>}
                        </td>
                        <td className="num">
                          <span className="sm-only dim">↑ </span>
                          {hasSpeed ? speed(a.upBps) : '–'}
                          {a.up !== null && <small>{bytes(a.up)}</small>}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
