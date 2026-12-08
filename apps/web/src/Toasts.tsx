// Alert pop-ups in the corner of every page (rules with "Browser" on). Fired ones stay until closed,
// "back to normal" ones go away after 10 s. Tap the text = open the Alerts page.
// Notifications while the page is closed = Web Push (pages/AlertsPush.tsx, public/sw.js).
import { useEffect, useState } from 'react';
import { useApp, type LiveAlert } from './state.tsx';

type Toast = LiveAlert & { key: number };
const MAX = 4;
let nextKey = 1;

export function Toasts({ open }: { open: () => void }) {
  const { onAlert } = useApp();
  const [list, setList] = useState<Toast[]>([]);
  const close = (key: number) => setList((l) => l.filter((t) => t.key !== key));

  useEffect(() => onAlert((e) => {
    if (!e.toast) return;
    const t = { ...e, key: nextKey++ };
    setList((l) => [...l, t].slice(-MAX));
    if (e.kind === 'resolved') setTimeout(() => close(t.key), 10_000);
  }), [onAlert]);

  if (!list.length) return null;
  return (
    <div className="toasts" role="status" aria-live="assertive">
      {list.map((t) => (
        <div key={t.key} className={`toast ${t.kind === 'resolved' ? 'ok' : 'hot'}`}>
          <button type="button" className="toast-body" onClick={() => { close(t.key); open(); }}>
            <b>{t.title}</b>
            <span>{t.text}</span>
          </button>
          <button type="button" className="small" aria-label="Close" onClick={() => close(t.key)}>✕</button>
        </div>
      ))}
    </div>
  );
}
