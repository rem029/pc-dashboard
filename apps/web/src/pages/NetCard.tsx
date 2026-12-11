// Stats block: total download/upload and the 3 apps using the network most right now (refreshed every 3 s).
import { useEffect, useState } from 'react';
import type { NetworkState } from '../../../shared/network.ts';
import { cmd, errorText } from '../api.ts';
import { speed } from '../format.ts';
import { useApp } from '../state.tsx';
import { Card, Err } from '../ui.tsx';
import { appLabel, topApps } from './net.ts';

export function NetCard({ open }: { open: () => void }) {
  const { agentId, agent } = useApp();
  const [data, setData] = useState<NetworkState | null>(null);
  const [err, setErr] = useState('');
  const mod = agent?.modules.find((m) => m.id === 'network');
  const ok = !!mod?.available.ok;

  useEffect(() => {
    setData(null);
    setErr('');
    if (!agentId || !ok) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await cmd(agentId, 'network.state');
        if (alive) { setData(r); setErr(''); }
      } catch (e) { if (alive) setErr(errorText(e)); }
    };
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [agentId, ok]);

  const measured = !!data && data.measuredOverSec > 0; // the first look has no speeds yet
  const apps = data ? topApps(data.connections, 3) : [];
  return (
    <Card title="Network" right={<button className="small" onClick={open}>Network →</button>}>
      {agent && !mod && <p className="dim">The agent on {agentId} is too old for this. Update it in Settings → Updates.</p>}
      {mod && !mod.available.ok && <p className="dim">Not available on {agentId}: {mod.available.reason}</p>}
      <Err msg={err} />
      {ok && (
        <>
          <div className="net-total">
            <div><span className="k">↓ Download</span><b>{measured ? speed(data.total.downBps) : '–'}</b></div>
            <div><span className="k">↑ Upload</span><b>{measured ? speed(data.total.upBps) : '–'}</b></div>
          </div>
          <div className="list">
            {apps.map((a) => (
              <div className="item" key={a.app}>
                <div className="name">{appLabel(a.app)}<small>{a.count} connection{a.count === 1 ? '' : 's'}</small></div>
                <span className="num">↓ {measured ? speed(a.downBps) : '–'}</span>
                <span className="num">↑ {measured ? speed(a.upBps) : '–'}</span>
              </div>
            ))}
            {data && !apps.length && <p className="dim">No app is using the network right now.</p>}
          </div>
        </>
      )}
    </Card>
  );
}
