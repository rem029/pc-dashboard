// Alerts page card: Web Push notifications on this device (also when the page is closed) + every device that has them.
// The service worker is apps/web/public/sw.js (registered in main.tsx); core sends with apps/core/src/push.ts.
import { useCallback, useEffect, useState } from 'react';
import type { PushReply, PushSub } from '../../../shared/alerts.ts';
import { api, errorText } from '../api.ts';
import { dateTime } from '../format.ts';
import { ask } from '../dialog.tsx';
import { Card, Err } from '../ui.tsx';

// Why this browser can't get push notifications, or null when it can.
function unsupported(): string | null {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installed = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  if (!isSecureContext) return 'Notifications need the https:// address of the dashboard (the tailnet one), not http://.';
  if (ios && !installed) return 'On iPhone and iPad: tap Share → Add to Home Screen, then open the dashboard from the new icon and turn notifications on there (iOS 16.4 or newer).';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'This browser has no push notifications. Chrome, Edge, Firefox and Safari have them.';
  return null;
}

// "Android · Chrome": a starting name for the device list (the user can change it).
function guessName() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${os} · ${browser}` : os;
}

const keyBytes = (b64u: string) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

async function registration() {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js');
}

export function PushCard() {
  const why = unsupported();
  const [data, setData] = useState<PushReply | null>(null);
  const [mine, setMine] = useState<string | null>(null);     // this browser's push endpoint
  const [name, setName] = useState(guessName);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState<Record<number, string>>({});  // per device: last test result
  const blocked = !why && Notification.permission === 'denied';

  const load = useCallback(async () => {
    try {
      setData(await api<PushReply>('/api/push'));
      if (!why) setMine((await (await registration()).pushManager.getSubscription())?.endpoint ?? null);
    } catch (e) { setErr(errorText(e)); }
  }, [why]);
  useEffect(() => { load(); }, [load]);

  const me = data?.subs.find((s) => s.endpoint === mine) ?? null;

  const turnOn = async () => {
    setBusy(true); setErr('');
    try {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. Tap Turn on again and pick Allow.');
      const reg = await registration();
      await navigator.serviceWorker.ready;
      const key = keyBytes(data!.publicKey);
      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; } // dashboard keys changed
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await api<PushSub>('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON(), label: name } });
      await load();
    } catch (e) { setErr(errorText(e)); }
    setBusy(false);
  };

  const remove = async (s: PushSub) => {
    const self = s.endpoint === mine;
    if (!(await ask({ title: `Stop notifications on "${s.label}"?`, body: self ? undefined : 'That device can turn them on again from its own Alerts page.', ok: 'Stop notifications', danger: true }))) return;
    try {
      await api(`/api/push/subs/${s.id}`, { method: 'DELETE' });
      if (self) await (await (await registration()).pushManager.getSubscription())?.unsubscribe();
      await load();
    } catch (e) { setErr(errorText(e)); }
  };

  const test = async (s: PushSub) => {
    setMsg((m) => ({ ...m, [s.id]: 'Sending…' }));
    try {
      const { result } = await api<{ result: string }>(`/api/push/subs/${s.id}/test`, { method: 'POST' });
      setMsg((m) => ({ ...m, [s.id]: result === 'sent' ? 'Sent: it should show up as a notification.' : result }));
      if (result !== 'sent') load();
    } catch (e) { setMsg((m) => ({ ...m, [s.id]: errorText(e) })); }
  };

  return (
    <Card title="Notifications" right={<span className={`chip ${me ? 'ok' : 'off'}`}>{me ? 'on here' : 'off here'}</span>}>
      {why ? <p className="hint" style={{ marginTop: 0 }}>{why}</p>
        : blocked ? <Err msg="Notifications are blocked for this site. Allow them in the browser's site settings (the icon left of the address → Notifications), then reload the page." />
        : me ? <p className="hint" style={{ marginTop: 0 }}>This device ({me.label}) gets alerts as notifications, also when the page is closed.</p>
        : (
          <>
            <p className="hint" style={{ marginTop: 0 }}>Get alerts as notifications on this device, also when the page is closed.</p>
            <div className="row">
              <input type="text" aria-label="Name for this device" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} style={{ flex: '1 1 10em' }} />
              <button type="button" className="primary" onClick={turnOn} disabled={busy || !data}>{busy ? 'Turning on…' : 'Turn on here'}</button>
            </div>
          </>
        )}
      <Err msg={err} />

      {!!data?.subs.length && (
        <ul className="rules" style={{ marginTop: 12 }}>
          {data.subs.map((s) => (
            <li key={s.id}>
              <b>{s.label}</b>{s.endpoint === mine && <span className="chip ok" style={{ marginLeft: 8 }}>this device</span>}
              <p className="hint" style={{ margin: '4px 0 0' }}>
                Added {dateTime(s.created)}{s.lastTs ? ` · last: ${s.lastResult} (${dateTime(s.lastTs)})` : ''}
              </p>
              <div className="row" style={{ margin: '6px 0 0' }}>
                <button type="button" className="small" onClick={() => test(s)}>Test</button>
                <button type="button" className="small" onClick={() => remove(s)}>Remove</button>
                {msg[s.id] && <span className="hint" role="status">{msg[s.id]}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        Rules with "Browser" on send these, except in quiet hours. They go through the browser maker's push service
        (Google for Chrome, Microsoft for Edge, Mozilla for Firefox, Apple for Safari), end-to-end encrypted.
      </p>
    </Card>
  );
}
