// Alerts page: what is firing now, notifications (AlertsPush.tsx), email, the rules (add / edit / delete / on-off), recent alerts.
// Rules are saved as one list (PUT /api/alerts/rules). Quiet hours live in Settings (core section "alerts").
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { METRICS, metricUnit, type AlertLogRow, type AlertRule, type AlertsReply } from '../../../shared/alerts.ts';
import { api, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { dateTime } from '../format.ts';
import { ask } from '../dialog.tsx';
import { Card, Err } from '../ui.tsx';
import { PushCard } from './AlertsPush.tsx';

export function Alerts({ openSettings }: { openSettings: (card: string) => void }) {
  const { firing, logTick, agentId, coreCfg } = useApp();
  const [rules, setRules] = useState<AlertRule[] | null>(null);
  const [log, setLog] = useState<AlertLogRow[]>([]);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<AlertRule | null>(null);
  const [testMsg, setTestMsg] = useState('');
  const [mailMsg, setMailMsg] = useState<{ text: string; failed: boolean } | null>(null);
  const email = coreCfg.email;

  const load = useCallback(() => {
    api<AlertsReply>('/api/alerts').then((r) => { setRules(r.rules); setLog(r.log); }).catch((e) => setErr(errorText(e)));
  }, []);
  useEffect(load, [load, logTick]); // core wrote a log row

  const save = async (next: AlertRule[]) => {
    try { setRules(await api<AlertRule[]>('/api/alerts/rules', { method: 'PUT', body: next })); setErr(''); return true; }
    catch (e) { setErr(errorText(e)); return false; }
  };
  const remove = async (r: AlertRule) => {
    if (!(await ask({ title: `Delete "${r.name}"?`, ok: 'Delete rule', danger: true }))) return;
    save(rules!.filter((x) => x.id !== r.id));
  };
  const reset = async () => {
    if (!(await ask({ title: 'Reset to the starter rules?', body: 'Your own rules are deleted. The starter rules: CPU above 95 °C, GPU hotspot above 105 °C (30 s each), PC offline for 2 min.', ok: 'Reset rules', danger: true }))) return;
    try { setRules(await api<AlertRule[]>('/api/alerts/rules/reset', { method: 'POST' })); setEditing(null); }
    catch (e) { setErr(errorText(e)); }
  };
  const test = async () => {
    try { await api('/api/alerts/test', { method: 'POST', body: { agentId } }); setTestMsg('Sent: it should pop up in the corner, and as a notification on devices that have them on.'); }
    catch (e) { setTestMsg(errorText(e)); }
  };
  const testEmail = async () => {
    setMailMsg({ text: 'Sending…', failed: false });
    try { setMailMsg({ text: `Test email ${(await api<{ result: string }>('/api/alerts/test-email', { method: 'POST' })).result}.`, failed: false }); }
    catch (e) { setMailMsg({ text: errorText(e), failed: true }); }
  };
  const onSubmit = async (r: AlertRule) => {
    const exists = rules!.some((x) => x.id === r.id);
    if (await save(exists ? rules!.map((x) => (x.id === r.id ? r : x)) : [...rules!, r])) setEditing(null);
  };

  return (
    <section>
      <div className="cols" style={{ marginTop: 0 }}>
        <Card title="Firing now" right={<span className={`chip ${firing.length ? 'hot' : 'ok'}`}>{firing.length || 'none'}</span>}>
          {firing.length ? (
            <ul className="alert-list">
              {firing.map((f) => <li key={`${f.ruleId}|${f.agentId}`}><b>{f.title}</b><span>{f.text}</span><small className="hint">since {dateTime(f.since)}</small></li>)}
            </ul>
          ) : <p className="hint" style={{ marginTop: 0 }}>All normal.</p>}
          <div className="row">
            <button type="button" onClick={test}>Send test alert</button>
            <span className="hint" role="status">{testMsg}</span>
          </div>
          <p className="hint">Alerts pop up in pages that are open, and as notifications on devices that turned them on. Quiet hours: <button type="button" className="link" onClick={() => openSettings('alerts')}>Settings → Quiet hours</button>.</p>
        </Card>

        <PushCard />

        <Card title="Email" right={<span className={`chip ${email?.enabled ? 'ok' : 'off'}`}>{email?.enabled ? 'on' : 'off'}</span>}>
          <p className="hint" style={{ marginTop: 0 }}>
            {email?.enabled ? <>Alert emails go to <b>{String(email.to) || '(no address yet)'}</b> through {String(email.host) || '(no server yet)'}.</> : 'Alert emails are off.'}
            {' '}Max one email per alert every 10 min, 20 per hour. <button type="button" className="link" onClick={() => openSettings('email')}>Settings → Email (SMTP)</button>
          </p>
          <div className="row">
            <button type="button" onClick={testEmail} disabled={!email?.enabled}>Send test email</button>
          </div>
          {mailMsg && (mailMsg.failed ? <Err msg={mailMsg.text} /> : <p className="hint" role="status">{mailMsg.text}</p>)}
        </Card>

        <Card title="Rules" right={<button type="button" className="small primary" onClick={() => setEditing(newRule())}>+ Add rule</button>}>
          <Err msg={err} />
          {editing && !rules?.some((x) => x.id === editing.id) && <RuleForm rule={editing} onSave={onSubmit} onCancel={() => setEditing(null)} />}
          {rules?.length === 0 && <p className="hint">No rules: nothing is watched.</p>}
          <ul className="rules">
            {rules?.map((r) => editing?.id === r.id
              ? <li key={r.id}><RuleForm rule={editing} onSave={onSubmit} onCancel={() => setEditing(null)} /></li>
              : (
                <li key={r.id} className={r.enabled ? '' : 'dim'}>
                  <label className="row" style={{ margin: 0 }}>
                    <input type="checkbox" checked={r.enabled} aria-label={`${r.name} on`} onChange={(e) => save(rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} />
                    <b>{r.name}</b>
                  </label>
                  <RuleSummary r={r} />
                  <div className="row" style={{ margin: '6px 0 0' }}>
                    <button type="button" className="small" onClick={() => setEditing(r)}>Edit</button>
                    <button type="button" className="small" onClick={() => remove(r)}>Delete</button>
                  </div>
                </li>
              ))}
          </ul>
          <div className="row"><button type="button" className="small" onClick={reset}>Reset to starter rules</button></div>
        </Card>

        <Card title="Recent alerts">
          {log.length ? (
            <ul className="alert-list">
              {log.map((l, i) => (
                <li key={i} className={l.kind === 'resolved' ? 'dim' : ''}>
                  <b>{l.title}</b><span>{l.text}</span>
                  <small className="hint">{dateTime(l.ts, true)} · {channelsText(l.channels)}</small>
                </li>
              ))}
            </ul>
          ) : <p className="hint" style={{ marginTop: 0 }}>No alerts yet.</p>}
        </Card>
      </div>
    </section>
  );
}

const newRule = (): AlertRule => ({
  id: `r${Date.now().toString(36)}`, name: '', enabled: true, agent: '*', metric: 'cpu.temp', op: '>', value: 90, forSec: 30,
  channels: { browser: true, email: true }, ignoreQuiet: false,
});

function channelsText(json: string) {
  try { return Object.entries(JSON.parse(json) as Record<string, string>).map(([k, v]) => `${k}: ${v}`).join(' · '); }
  catch { return ''; }
}

// "CPU temperature above 95 °C for 30 s · every PC · browser + email · ignores quiet hours"
function RuleSummary({ r }: { r: AlertRule }) {
  const { fanLabel, driveLabel } = useApp();
  const name = metricLabel(r.metric, fanLabel, driveLabel);
  const what = r.metric === 'pc.offline' ? `PC not reporting for ${r.forSec} s` : `${name} ${r.op === '>' ? 'above' : 'below'} ${r.value}${metricUnit(r.metric) === '%' ? '' : ' '}${metricUnit(r.metric)} for ${r.forSec} s`;
  const ch = [r.channels.browser && 'browser', r.channels.email && 'email'].filter(Boolean).join(' + ') || 'log only';
  return <p className="hint" style={{ margin: '4px 0 0' }}>{what} · {r.agent === '*' ? 'every PC' : r.agent} · {ch}{r.ignoreQuiet ? ' · ignores quiet hours' : ''}</p>;
}

function metricLabel(metric: string, fanLabel: (id: string) => string, driveLabel: (id: string) => string) {
  if (metric.startsWith('fan:')) return `Fan: ${fanLabel(metric.slice(4))}`;
  if (metric.startsWith('nvme:')) return `Drive: ${driveLabel(metric.slice(5))}`;
  return METRICS.find((m) => m.id === metric)?.label ?? metric;
}

function RuleForm({ rule, onSave, onCancel }: { rule: AlertRule; onSave: (r: AlertRule) => void; onCancel: () => void }) {
  const { agents, sample, fanLabel, driveLabel, coreCfg } = useApp();
  const emailOn = !!coreCfg.email?.enabled;
  const [r, setR] = useState(rule);
  const set = (p: Partial<AlertRule>) => setR({ ...r, ...p });

  // Fans and drives come from the selected PC; a rule for another PC's fan keeps its id in the list.
  const metrics: [string, string][] = [
    ...METRICS.map((m): [string, string] => [m.id, m.label]),
    ...Object.keys(sample?.fans ?? {}).map((id): [string, string] => [`fan:${id}`, `Fan: ${fanLabel(id)} (rpm)`]),
    ...Object.keys(sample?.nvme ?? {}).map((id): [string, string] => [`nvme:${id}`, `Drive: ${driveLabel(id)} (°C)`]),
  ];
  if (!metrics.some(([id]) => id === r.metric)) metrics.push([r.metric, metricLabel(r.metric, fanLabel, driveLabel)]);
  const pcs = [...new Set(['*', ...agents.map((a) => a.id), r.agent])];
  const offline = r.metric === 'pc.offline';
  const isNew = !rule.name;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = r.name.trim() || metricLabel(r.metric, fanLabel, driveLabel);
    onSave({ ...r, name, ...(offline ? { op: '>', value: 0 } : {}) });
  };
  return (
    <form className="rule-form" onSubmit={submit}>
      <label className="field">Name <input type="text" maxLength={60} placeholder={metricLabel(r.metric, fanLabel, driveLabel)} value={r.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <label className="field">Watch <select value={r.metric} onChange={(e) => set({ metric: e.target.value })}>{metrics.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {!offline && (
        <div className="row">
          <select aria-label="Above or below" value={r.op} onChange={(e) => set({ op: e.target.value as AlertRule['op'] })}>
            <option value=">">above</option><option value="<">below</option>
          </select>
          <input type="number" aria-label="Threshold" style={{ width: '7em' }} step="any" required value={r.value} onChange={(e) => set({ value: Number(e.target.value) })} />
          <span>{metricUnit(r.metric)}</span>
        </div>
      )}
      {r.metric.startsWith('fan:') && r.op === '<' && <p className="hint">Fans that stop at idle (many GPUs) are below any threshold when the PC is idle.</p>}
      <label className="field">{offline ? 'Offline for (seconds)' : 'For at least (seconds)'}
        <input type="number" min={0} max={86400} step={1} required value={r.forSec} onChange={(e) => set({ forSec: Math.round(Number(e.target.value)) })} />
      </label>
      <label className="field">PC <select value={r.agent} onChange={(e) => set({ agent: e.target.value })}>{pcs.map((p) => <option key={p} value={p}>{p === '*' ? 'Every PC' : p}</option>)}</select></label>
      <label className="row" style={{ margin: '6px 0' }}><input type="checkbox" checked={r.channels.browser} onChange={(e) => set({ channels: { ...r.channels, browser: e.target.checked } })} /> Browser (open pages + notifications)</label>
      <label className="row" style={{ margin: '6px 0' }}><input type="checkbox" checked={r.channels.email} onChange={(e) => set({ channels: { ...r.channels, email: e.target.checked } })} /> Email {!emailOn && <small className="hint" style={{ margin: 0 }}>(email is off in Settings)</small>}</label>
      <label className="row" style={{ margin: '6px 0' }}><input type="checkbox" checked={r.ignoreQuiet} onChange={(e) => set({ ignoreQuiet: e.target.checked })} /> Ignore quiet hours (for critical rules)</label>
      <div className="row"><button className="primary">{isNew ? 'Add rule' : 'Save rule'}</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}
