// Network page: live connections + open ports ("Now") and the optional history ("Log").
import { useState } from 'react';
import { useApp } from '../state.tsx';
import { Seg } from '../ui.tsx';
import { NetworkNow } from './NetworkNow.tsx';
import { NetworkLog } from './NetworkLog.tsx';

type Tab = 'now' | 'log';

export function Network() {
  const { agent } = useApp();
  const [tab, setTab] = useState<Tab>('now');

  if (!agent) return <section><p className="dim">No PC online.</p></section>;
  const mod = agent.modules.find((m) => m.id === 'network');
  if (!mod) {
    return (
      <section>
        <p className="warn">The agent on {agent.id} is too old for this page. Update it in Settings → Updates.</p>
      </section>
    );
  }
  // App.tsx already renders the capability-off banner with reason + fix.
  if (!mod.available.ok) return null;

  return (
    <section>
      <div className="row" style={{ marginTop: 0 }}>
        <Seg value={tab} options={[['now', 'Now'], ['log', 'Log']]} onChange={setTab} />
      </div>
      {tab === 'now' ? <NetworkNow /> : <NetworkLog />}
    </section>
  );
}
