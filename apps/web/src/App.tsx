// Page frame: header (PC picker, connection, theme, log out), tab nav, one URL per page (/stats, /fans, ...).
// The terminal page stays mounted (hidden) so its shells survive switching tabs; other pages mount when shown.
import { useEffect, useState } from 'react';
import { api, goLogin } from './api.ts';
import type { AuthState } from '../../shared/api.ts';
import { useApp } from './state.tsx';
import { okToLeave } from './unsaved.tsx';
import { setTheme, useTheme, type Theme } from './prefs.ts';
import { Stats } from './pages/Stats.tsx';
import { Processes } from './pages/Processes.tsx';
import { Network } from './pages/Network.tsx';
import { Fans } from './pages/Fans.tsx';
import { Stress } from './pages/Stress.tsx';
import { Terminal } from './pages/Terminal.tsx';
import { Actions } from './pages/Actions.tsx';
import { Remote } from './pages/Remote.tsx';
import { Settings } from './pages/Settings.tsx';
import { Alerts } from './pages/Alerts.tsx';
import { Toasts } from './Toasts.tsx';

export const PAGES = ['stats', 'processes', 'network', 'fans', 'stress', 'terminal', 'remote', 'actions', 'alerts', 'settings'] as const;
export type Page = (typeof PAGES)[number];
const TITLES: Record<Page, string> = { stats: 'Stats', processes: 'Processes', network: 'Network', fans: 'Fans', stress: 'Stress test', terminal: 'Terminal', remote: 'Remote', actions: 'Actions', alerts: 'Alerts', settings: 'Settings' };
const pageFromUrl = (): Page => (PAGES as readonly string[]).includes(location.pathname.slice(1)) ? (location.pathname.slice(1) as Page) : 'stats';

const THEME_NEXT: Record<Theme, Theme> = { '': 'dark', dark: 'light', light: '' };
const THEME_TEXT: Record<Theme, string> = { '': 'Auto', dark: 'Dark', light: 'Light' };

export function App() {
  const { status: wsStatus, agents, agentId, setAgentId, agent, sample, stale, connected, firing, updateAvailable } = useApp();
  // connected but no fresh samples from this PC: say so instead of "live"
  const status = connected && agentId && sample && stale ? { cls: 'warm', text: 'no data' } : wsStatus;
  const theme = useTheme();
  const [page, setPage] = useState<Page>(pageFromUrl);
  // Dev copy (core runs the .ts sources): a DEV badge + tab title, so it isn't mixed up with the installed one.
  const [dev, setDev] = useState(false);
  useEffect(() => { api<AuthState>('/api/auth').then((a) => setDev(a.dev)).catch(() => {}); }, []);

  useEffect(() => {
    const back = async () => {
      const to = pageFromUrl();
      if (to !== page && !(await okToLeave())) { history.pushState(null, '', `/${page}`); return; }
      setPage(to);
    };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, [page]);
  useEffect(() => { document.title = `${dev ? 'DEV · ' : ''}${TITLES[page]} · PC Dashboard`; }, [page, dev]);

  // card = a Settings card to open (#id in the address, see Fold)
  const go = async (p: Page, card = '') => {
    if (p !== page && !(await okToLeave())) return;
    if (location.pathname !== `/${p}`) history.pushState(null, '', `/${p}${card && `#${card}`}`);
    setPage(p);
  };

  // A page whose agent module can't run on this PC gets a dimmed tab and a notice with the reason (+ fix).
  const moduleOff = (p: Page) => {
    const m = agent?.modules.find((x) => x.id === p);
    return m && !m.available.ok ? m : null;
  };
  const off = moduleOff(page);

  return (
    <>
      <header>
        <span className="brand">PC Dash</span>
        {dev && <span className="dev-badge" title={`Development copy on port ${location.port || 443}`}>DEV<span className="hide-sm"> :{location.port || 443}</span></span>}
        <select aria-label="PC" value={agentId} onChange={async (e) => { const id = e.target.value; if (await okToLeave()) setAgentId(id); }}>
          {agents.length ? agents.map((a) => <option key={a.id} value={a.id}>{a.id}</option>) : <option value="">no PC online</option>}
        </select>
        <span className={`chip ${status.cls}`}><span className="dot" />{status.text}</span>
        <span className="grow" />
        <button className="small" title="Theme: auto / dark / light" onClick={() => setTheme(THEME_NEXT[theme])}>{THEME_TEXT[theme]}</button>
        <button className="small" onClick={async () => { if (!(await okToLeave())) return; await api('/api/logout', { method: 'POST' }); goLogin(); }}>Log out</button>
      </header>
      <nav aria-label="Pages">
        {PAGES.map((p) => (
          <button key={p} className={[p === page ? 'on' : '', moduleOff(p) ? 'off' : ''].join(' ')} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}>
            {TITLES[p]}{p === 'alerts' && firing.length > 0 && <span className="count" aria-label={`${firing.length} firing`}>{firing.length}</span>}{p === 'settings' && updateAvailable && <span className="count" aria-label="update available">1</span>}
          </button>
        ))}
      </nav>
      <main>
        <h1 className="sr-only">{TITLES[page]}</h1>
        {off && (
          <p className="warn cap-off">
            {off.title} isn't available on {agentId}: {off.available.reason}
            {off.available.fix && <> <code>{off.available.fix}</code></>}
          </p>
        )}
        {page === 'stats' && <Stats go={go} />}
        {page === 'processes' && <Processes />}
        {page === 'network' && <Network />}
        {page === 'fans' && <Fans />}
        {page === 'stress' && <Stress openSettings={(card) => go('settings', card)} />}
        <Terminal visible={page === 'terminal'} />
        {page === 'remote' && <Remote />}
        {page === 'actions' && <Actions />}
        {page === 'alerts' && <Alerts openSettings={(card) => go('settings', card)} />}
        {page === 'settings' && <Settings go={go} />}
      </main>
      <Toasts open={() => go('alerts')} />
    </>
  );
}
