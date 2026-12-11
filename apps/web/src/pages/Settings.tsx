// Settings page. Rule: every service has a section here.
//   "this device"  = saved in the browser (theme, chart layout)
//   "all devices"  = core services, saved in core's SQLite
//   "PC: <name>"   = an agent's module settings (stored by core, pushed to that PC)
// Layout: groups of full-width cards, top to bottom, each one opens and closes (Fold). No badge = all devices.
// Service cards are built from the schemas in GET /api/settings: a new service only declares its schema.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { AuditRow, McpInfo, McpToken, Pc, PcAdded, SettingsReply } from '../../../shared/api.ts';
import type { ActionInfo } from '../../../shared/commands.ts';
import { SECRET_SET, WEEK_DAYS, type Field, type Section, type Values } from '../../../shared/settings.ts';
import { api, cmd, errorText, goLogin } from '../api.ts';
import { useApp } from '../state.tsx';
import { dateTime } from '../format.ts';
import { closeAllFolds, setTheme, setView, useOpenFolds, useTheme, useView } from '../prefs.ts';
import type { Page } from '../App.tsx';
import { Err, FixBox, Fold, Seg } from '../ui.tsx';
import { ask } from '../dialog.tsx';
import { useUnsaved } from '../unsaved.tsx';
import { SpecsCard } from './Specs.tsx';
import { UpdatesCard } from './Updates.tsx';

export function Settings({ go }: { go: (p: Page) => void }) {
  const openCards = useOpenFolds();
  const [all, setAll] = useState<SettingsReply | null>(null);
  const [err, setErr] = useState('');
  const load = () => { setErr(''); api<SettingsReply>('/api/settings').then(setAll).catch((e) => setErr(`Couldn't load the settings: ${errorText(e)}`)); };
  useEffect(load, []);

  // Everything appears at once: cards that drop in later would move the others under your finger.
  if (!all) {
    return (
      <section>
        {err ? <><Err msg={err} /><button type="button" onClick={load}>Try again</button></> : <p className="dim" role="status">Loading…</p>}
      </section>
    );
  }

  const placed = new Set<string>(); // sections shown in a group below; the rest go under "Other"
  const coreForm = (id: string) => {
    placed.add(id);
    const c = all.core.find((x) => x.section.id === id);
    return c && { section: c.section, values: c.values, url: `/api/settings/core/${id}` };
  };
  const core = (id: string, note?: ReactNode) => {
    const form = coreForm(id);
    return form && <ServiceCard key={id} id={id} {...form} note={note} />;
  };
  // One card per PC that has this module.
  const agent = (id: string, note?: ReactNode) => {
    placed.add(`agent/${id}`);
    return all.agents.flatMap((a) => a.sections.filter((c) => c.section.id === id).map((c) => (
      <ServiceCard key={`${a.agentId}/${id}`} id={`${a.agentId}/${id}`} section={c.section} values={c.values} badge={`PC: ${a.agentId}`}
        url={`/api/settings/agent/${encodeURIComponent(a.agentId)}/${id}`} note={note} />
    )));
  };
  const updates = coreForm('updates'), login = coreForm('auth');

  const groups = (
    <>
      <Group title="General">
        <UpdatesCard>{updates && <ServiceForm {...updates} />}</UpdatesCard>
        <Appearance />
        <Account>{login && <ServiceForm {...login} />}</Account>
      </Group>
      <Group title="PCs and stats">
        <SpecsCard />
        <Pcs />
        {core('history')}
        {core('processes')}
        {core('network')}
        {agent('fans', (
          <p className="hint">
            Profiles and control: <button type="button" className="link inline" onClick={() => go('fans')}>Fans</button>.
            Which fans are shown, and their names: <button type="button" className="link inline" onClick={() => go('stats')}>Stats</button> → Fans → Customize.
          </p>
        ))}
      </Group>
      <Group title="Terminal, remote and actions">
        {core('terminal')}
        {agent('terminal')}
        {agent('remote')}
        {agent('actions')}
        <ActionsShown />
      </Group>
      <Group title="Alerts">
        {core('alerts')}
        {core('email', <EmailCheck />)}
      </Group>
      <Group title="Access and log">
        <AiAccess />
        <DesktopWidget />
        <Audit />
      </Group>
    </>
  );
  // A new service shows up here by itself until it gets a place above.
  const otherCore = all.core.map((c) => c.section.id).filter((id) => !placed.has(id));
  const otherAgent = [...new Set(all.agents.flatMap((a) => a.sections.map((c) => c.section.id)))].filter((id) => !placed.has(`agent/${id}`));

  return (
    <section>
      <div className="row set-top">
        <p className="hint">Settings apply to every device and PC, unless a block says otherwise.</p>
        <button type="button" className="small" disabled={!openCards.length} onClick={closeAllFolds}>Close all</button>
      </div>
      {groups}
      {otherCore.length + otherAgent.length > 0 && <Group title="Other">{otherCore.map((id) => core(id))}{otherAgent.map((id) => agent(id))}</Group>}
    </section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <div className="set-group"><h2>{title}</h2>{children}</div>;
}

// ---------- one service section, rendered from its schema ----------
type ServiceProps = { section: Section; values: Values; url: string };

// A section whose first field is an on/off switch shows On or Off (as saved) in the header.
function ServiceCard({ id, badge, note, ...form }: ServiceProps & { id: string; badge?: string; note?: ReactNode }) {
  const [saved, setSaved] = useState<Values>(form.values);
  const first = form.section.fields[0];
  const right = (
    <>
      {first?.type === 'bool' && <OnOff on={!!saved[first.key]} />}
      {badge && <span className="badge">{badge}</span>}
    </>
  );
  return (
    <Fold id={id} title={form.section.title} right={right}>
      <ServiceForm {...form} onSaved={setSaved} />
      {note}
    </Fold>
  );
}

const OnOff = ({ on }: { on: boolean }) => <span className={`chip ${on ? 'ok' : 'off'}`}>{on ? 'On' : 'Off'}</span>;

function ServiceForm({ section, values, url, onSaved }: ServiceProps & { onSaved?: (v: Values) => void }) {
  const { reloadCoreCfg } = useApp();
  const [saved, setSaved] = useState<Values>(values);
  const [v, setV] = useState<Values>(values);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const unsaved = section.fields.some((f) => v[f.key] !== saved[f.key]);
  useUnsaved(unsaved ? `Your changes in "${section.title}" are not saved yet.` : '');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const now = await api<Values>(url, { method: 'PUT', body: v });
      setV(now); setSaved(now); onSaved?.(now);
      setMsg('Saved.'); setErr('');
      reloadCoreCfg();
    } catch (x) { setMsg(''); setErr(`Not saved: ${errorText(x)}`); }
  };
  return (
    <form onSubmit={submit}>
      {section.help && <p className="hint">{section.help}</p>}
      {section.fields.map((f) => <FieldInput key={f.key} f={f} value={v[f.key]} set={(x) => { setV({ ...v, [f.key]: x }); setMsg(''); }} />)}
      <div className="row"><button className={unsaved ? 'primary' : ''}>Save</button><span className="hint" role="status">{msg}</span></div>
      <Err msg={err} />
    </form>
  );
}

// Below the email settings: what is still missing (email on, but nothing can be sent), and a test with the saved settings.
function EmailCheck() {
  const { coreCfg } = useApp();
  const email = coreCfg?.email;
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  if (!email?.enabled) return null;
  const missing = [!email.host && 'SMTP server', !email.from && 'From address', !email.to && 'Send to'].filter(Boolean);
  if (missing.length) return <p className="warn" role="status">Email is on, but nothing can be sent yet. Still empty: {missing.join(', ')}.</p>;
  const test = async () => {
    setMsg('Sending…'); setErr('');
    try { setMsg(`Test email ${(await api<{ result: string }>('/api/alerts/test-email', { method: 'POST' })).result}.`); }
    catch (e) { setMsg(''); setErr(errorText(e)); }
  };
  return (
    <>
      <div className="row"><button type="button" onClick={test}>Send test email</button><span className="hint" role="status">{msg || 'Uses the saved settings.'}</span></div>
      <Err msg={err} />
    </>
  );
}

function FieldInput({ f, value, set }: { f: Field; value: Values[string]; set: (v: Values[string]) => void }) {
  const help = f.help ? <small className="hint">{f.help}</small> : null;
  if (f.type === 'bool') {
    return <><label className="row" style={{ margin: 0 }}><input type="checkbox" checked={!!value} onChange={(e) => set(e.target.checked)} /> {f.label}</label>{help}</>;
  }
  let el;
  if (f.type === 'int') el = <IntInput f={f} value={Number(value)} set={set} />;
  else if (f.type === 'enum') el = <select value={String(value)} onChange={(e) => set(e.target.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  else if (f.type === 'time') el = <input type="time" value={String(value)} onChange={(e) => set(e.target.value)} />;
  else if (f.type === 'days') el = <DaysInput value={String(value)} set={set} />;
  else if (f.type === 'secret') el = <SecretInput value={String(value)} max={f.maxLength} set={set} />;
  else el = <input type="text" maxLength={f.maxLength} value={String(value)} onChange={(e) => set(e.target.value)} />;
  return <><label className="field">{f.label}{f.type === 'int' ? ` (${f.min} to ${f.max}${f.unit ? ` ${f.unit}` : ''})` : ''} {el}</label>{help}</>;
}

// Number field: keeps the text while typing, so it can be emptied. Empty = NaN, and the browser asks for a number on Save.
function IntInput({ f, value, set }: { f: Field & { type: 'int' }; value: number; set: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  return (
    <input type="number" required min={f.min} max={f.max} step={1} value={text}
      onChange={(e) => { setText(e.target.value); set(e.target.value === '' ? NaN : Number(e.target.value)); }} />
  );
}

// Password field: the stored one never comes back from core (it sends SECRET_SET). Typing replaces it,
// Remove clears it, leaving it alone keeps it.
function SecretInput({ value, max, set }: { value: string; max: number; set: (v: string) => void }) {
  const [kept, setKept] = useState(value === SECRET_SET); // a stored one is kept unless typed over or removed
  const typed = value === SECRET_SET ? '' : value;
  return (
    <span className="row" style={{ margin: 0, flexWrap: 'nowrap' }}>
      <input type="password" autoComplete="new-password" maxLength={max} style={{ flex: 1 }}
        placeholder={kept ? 'stored (type to change)' : 'not set'} value={typed}
        onChange={(e) => set(e.target.value === '' && kept ? SECRET_SET : e.target.value)} />
      {kept && <button type="button" className="small" onClick={() => { setKept(false); set(''); }}>Remove</button>}
    </span>
  );
}

// Seven toggle buttons; value "Mon,Wed" (always in week order).
function DaysInput({ value, set }: { value: string; set: (v: string) => void }) {
  const on = new Set(value ? value.split(',') : []);
  const flip = (d: string) => { on.has(d) ? on.delete(d) : on.add(d); set(WEEK_DAYS.filter((x) => on.has(x)).join(',')); };
  return (
    <span className="seg days">
      {WEEK_DAYS.map((d) => <button key={d} type="button" className={on.has(d) ? 'on' : ''} aria-pressed={on.has(d)} onClick={() => flip(d)}>{d}</button>)}
    </span>
  );
}

// ---------- this device ----------
function Appearance() {
  const theme = useTheme(), view = useView();
  return (
    <Fold id="appearance" title="Appearance" right={<span className="badge">this device</span>}>
      <div className="field">Theme <Seg value={theme} options={[['', 'Auto'], ['dark', 'Dark'], ['light', 'Light']]} onChange={setTheme} /></div>
      <div className="field">History charts <Seg value={view} options={[['list', 'List'], ['grid', 'Grid']]} onChange={setView} /></div>
    </Fold>
  );
}

// ---------- account ----------
// children = the "Stay logged in" form
function Account({ children }: { children?: ReactNode }) {
  const [cur, setCur] = useState(''), [next, setNext] = useState(''), [next2, setNext2] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(''); setErr('');
    if (next !== next2) return setErr('The two new passwords are different.');
    try {
      await api('/api/password', { method: 'POST', body: { current: cur, next } });
      setCur(''); setNext(''); setNext2('');
      setMsg('Password changed. Other devices are logged out.');
    } catch (x) { setErr(`Password not changed: ${errorText(x)}`); }
  };
  const logoutAll = async () => {
    if (!(await ask({ title: 'Log out every device?', body: 'This one too. Each device needs the password again.', ok: 'Log out all devices', danger: true }))) return;
    try { await api('/api/sessions/logout-all', { method: 'POST' }); } catch (x) { return setErr(errorText(x)); }
    goLogin();
  };
  return (
    <Fold id="account" title="Account">
      <form onSubmit={submit}>
        <label className="field">Current password <input type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></label>
        <label className="field">New password <input type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} /></label>
        <label className="field">Repeat new password <input type="password" autoComplete="new-password" required value={next2} onChange={(e) => setNext2(e.target.value)} /></label>
        <div className="row"><button className={cur || next ? 'primary' : ''}>Change password</button><button type="button" onClick={logoutAll}>Log out all devices</button></div>
        <p className="hint">Changing the password logs out every other device.</p>
        <p className="hint" role="status">{msg}</p>
        <Err msg={err} />
      </form>
      {children}
    </Fold>
  );
}

// ---------- actions: which buttons are shown ----------
function ActionsShown() {
  const { agentId, hiddenActions, setHiddenActions } = useApp();
  const [list, setList] = useState<ActionInfo[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => { if (agentId) cmd(agentId, 'actions.list').then(setList).catch((e) => setErr(errorText(e))); }, [agentId]);
  const toggle = (name: string, shown: boolean) =>
    setHiddenActions(shown ? hiddenActions.filter((h) => h !== name) : [...hiddenActions, name]).then(() => setErr(''), (e) => setErr(`Not saved: ${errorText(e)}`));
  return (
    <Fold id="action-buttons" title="Buttons on the Actions tab">
      <p className="hint">Untick the buttons you don't use.</p>
      <div className="custom" style={{ border: 0, margin: 0, padding: 0 }}>
        {list.map((a) => (
          <label key={a.name}><input type="checkbox" checked={!hiddenActions.includes(a.name)} onChange={(e) => toggle(a.name, e.target.checked)} /> {a.label}</label>
        ))}
      </div>
      <Err msg={err} />
    </Fold>
  );
}

// ---------- PCs (registered agents, one token each) ----------
function Pcs() {
  const { agents } = useApp();
  const [pcs, setPcs] = useState<Pc[]>([]);
  const [name, setName] = useState('');
  const [added, setAdded] = useState<PcAdded | null>(null);
  const [err, setErr] = useState('');
  const load = () => api<Pc[]>('/api/pcs').then(setPcs).catch(() => {});
  useEffect(() => { load(); }, []);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    try { setAdded(await api<PcAdded>('/api/pcs', { method: 'POST', body: { name } })); setName(''); setErr(''); load(); }
    catch (e) { setErr(`Couldn't add ${name}: ${errorText(e)}`); }
  };
  const remove = async (id: string) => {
    if (!(await ask({ title: `Remove ${id}?`, body: 'Its token stops working and it disconnects now. To bring it back, add it again and give it the new token.', ok: `Remove ${id}`, danger: true }))) return;
    try { await api(`/api/pcs/${id}`, { method: 'DELETE' }); setErr(''); } catch (e) { setErr(`Couldn't remove ${id}: ${errorText(e)}`); }
    load();
  };

  return (
    <Fold id="pcs" title="PCs">
      <p className="hint">Each PC runs the agent with its own token. Add one here, then put the two lines in that PC's agent env file.</p>
      <div className="list">
        {pcs.map((p) => (
          <div className="item" key={p.id}>
            <div className="name">{p.name}<small>{p.id} · last seen {p.last_seen ? dateTime(p.last_seen) : 'never'}</small></div>
            <span className={`chip ${p.online ? 'ok' : 'off'}`}>{p.online ? 'Online' : 'Offline'}</span>
            <button className="small danger" onClick={() => remove(p.id)}>Remove</button>
          </div>
        ))}
        {!pcs.length && <p className="hint">No PCs added yet. {agents.length > 0 && `Connected now with the start-up token: ${agents.map((a) => a.id).join(', ')}.`}</p>}
      </div>
      <form className="row" onSubmit={add}>
        <input aria-label="PC name" placeholder="PC name, e.g. legion-go" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />
        <button className="primary small">Add PC</button>
      </form>
      <Err msg={err} />
      {added && (
        <div>
          <p className="hint"><b>Added {added.id}.</b> On that PC, put these lines in <code>~/.config/pc-dashboard/pc-dashboard.env</code>. The token is shown only now.</p>
          <FixBox command={added.env} pre />
          <p className="hint">Then restart its agent:</p>
          <FixBox command="systemctl --user restart pc-dashboard-agent" />
        </div>
      )}
    </Fold>
  );
}

// ---------- AI access (read-only MCP server at /mcp) ----------
function AiAccess() {
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const load = () => api<McpInfo>('/api/mcp').then(setInfo).catch((e) => setErr(errorText(e)));
  useEffect(() => { load(); }, []);
  const url = `${location.origin}/mcp`;

  const create = async () => {
    if (info?.enabled && !(await ask({ title: 'Make a new token?', body: 'The old token stops working now. Apps that use it need the new one.', ok: 'New token', danger: true }))) return;
    try { setToken((await api<McpToken>('/api/mcp/token', { method: 'POST' })).token); setErr(''); } catch (e) { setErr(`Couldn't make a token: ${errorText(e)}`); }
    load();
  };
  const off = async () => {
    if (!(await ask({ title: 'Turn AI access off?', body: 'The token stops working and AI apps can no longer read this dashboard.', ok: 'Turn off', danger: true }))) return;
    try { await api('/api/mcp/token', { method: 'DELETE' }); setToken(''); setErr(''); } catch (e) { setErr(`Couldn't turn it off: ${errorText(e)}`); }
    load();
  };

  return (
    <Fold id="ai" title="AI access" right={info ? <OnOff on={info.enabled} /> : err && <span className="chip off">couldn't check</span>}>
      <p className="hint">
        Lets an AI chat app or agent (Open WebUI, Claude, your own code) <b>read</b> this dashboard: live stats, history,
        processes, fans, alerts and the activity log. It can't change anything. It uses MCP (Streamable HTTP) with a token.
      </p>
      {info?.enabled && <div className="field">Token made <span>{info.created ? dateTime(info.created) : '?'} · last used {info.lastUsed ? dateTime(info.lastUsed) : 'not since restart'}</span></div>}
      <p className="hint">Server URL (type: MCP Streamable HTTP, auth: Bearer token)</p>
      <FixBox command={url} />
      <div className="row">
        <button className="primary small" onClick={create}>{info?.enabled ? 'New token' : 'Turn on (make token)'}</button>
        {info?.enabled && <button className="small danger" onClick={off}>Turn off</button>}
      </div>
      <Err msg={err} />
      {token && (
        <div>
          <p className="hint"><b>Your token.</b> Paste it in the AI app's MCP settings as the Bearer token. It is shown only now.</p>
          <FixBox command={token} />
        </div>
      )}
    </Fold>
  );
}

// ---------- desktop widget (read-only endpoint at /api/display) ----------
function DesktopWidget() {
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const load = () => api<McpInfo>('/api/display/key').then(setInfo).catch((e) => setErr(errorText(e)));
  useEffect(() => { load(); }, []);
  const url = location.origin;

  const create = async () => {
    if (info?.enabled && !(await ask({ title: 'Make a new key?', body: 'The old key stops working now. Widgets that use it need the new one.', ok: 'New key', danger: true }))) return;
    try { setKey((await api<McpToken>('/api/display/key', { method: 'POST' })).token); setErr(''); } catch (e) { setErr(`Couldn't make a key: ${errorText(e)}`); }
    load();
  };
  const remove = async () => {
    if (!(await ask({ title: 'Remove the widget key?', body: 'The key stops working and the desktop widget can no longer read this dashboard.', ok: 'Remove', danger: true }))) return;
    try { await api('/api/display/key', { method: 'DELETE' }); setKey(''); setErr(''); } catch (e) { setErr(`Couldn't remove the key: ${errorText(e)}`); }
    load();
  };

  return (
    <Fold id="widget" title="Desktop widget" right={info ? <OnOff on={info.enabled} /> : err && <span className="chip off">couldn't check</span>}>
      <p className="hint">
        Shows this dashboard on a KDE Plasma desktop without a browser. The key can only read live numbers, never change anything.{' '}
        <a href="https://github.com/rem029/pc-dashboard/tree/main/packaging/plasma" target="_blank" rel="noreferrer">How to install the widget</a>
      </p>
      {info?.enabled && <div className="field">Key made <span>{info.created ? dateTime(info.created) : '?'} · last used {info.lastUsed ? dateTime(info.lastUsed) : 'not since restart'}</span></div>}
      <p className="hint">Dashboard address</p>
      <FixBox command={url} />
      <div className="row">
        <button className="primary small" onClick={create}>{info?.enabled ? 'New key' : 'Turn on (make key)'}</button>
        {info?.enabled && <button className="small danger" onClick={remove}>Remove</button>}
      </div>
      <Err msg={err} />
      {key && (
        <div>
          <p className="hint"><b>Your key.</b> Paste it in the desktop widget settings. It is shown only now.</p>
          <FixBox command={key} />
        </div>
      )}
    </Fold>
  );
}

// ---------- activity log (logins, settings, commands, terminal sessions) ----------
function Audit() {
  const open = useOpenFolds().includes('log');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<AuditRow[]>([]);
  const load = (filter: string) => api<AuditRow[]>(`/api/audit?limit=200&q=${encodeURIComponent(filter.trim())}`).then(setRows).catch(() => {});
  useEffect(() => { // fresh rows every time the card opens
    if (!open) return;
    const t = setTimeout(() => load(q), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, open]);
  return (
    <Fold id="log" title="Activity log">
      <div className="row">
        <input type="search" aria-label="Filter the activity log" placeholder="Filter: login, fans, terminal, settings…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="small" onClick={() => load(q)}>Refresh</button>
      </div>
      <div className="table-wrap" style={{ maxHeight: 420, overflow: 'auto' }}>
        <table className="audit">
          <thead><tr><th>When</th><th>Event</th><th className="hide-sm">Details</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.ts}-${i}`}>
                <td className="dim">{dateTime(r.ts, true)}</td>
                <td><span className="name">{r.event}</span><small>{r.who ?? ''}</small>{r.detail && <small className="sm-only">{r.detail}</small>}</td>
                <td className="hide-sm"><small>{r.detail ?? ''}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Fold>
  );
}
