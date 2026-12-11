// Small building blocks shared by the pages. Plain components, no styling logic beyond class names.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { setFoldOpen, useOpenFolds } from './prefs.ts';
import { UnsavedCount } from './unsaved.tsx';
import { LEVEL_TEXT, level, n0, type Limits } from './format.ts';

export function Bar({ pct, cls = '' }: { pct: number | null | undefined; cls?: string }) {
  return <div className="bar"><i className={cls} style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} /></div>;
}

export function TempChip({ v, lim, name }: { v: number | null | undefined; lim: Limits; name?: string }) {
  const l = level(v, lim);
  return <span className={`chip ${l}`}>{name ? `${name} ` : ''}{n0(v)}°C · {LEVEL_TEXT[l]}</span>;
}

export function Kv({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="kv">{rows.map(([k, v]) => [<dt key={`${k}-k`}>{k}</dt>, <dd key={`${k}-v`}>{v}</dd>])}</dl>;
}

// Segmented buttons (one of a few choices).
export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <span className="seg">
      {options.map(([v, label]) => (
        <button key={v} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>{label}</button>
      ))}
    </span>
  );
}

// A command the user has to run themselves (sudo), with a Copy button.
// Copy needs HTTPS (or localhost); without it the text is selected so Ctrl+C works.
export function FixBox({ command, pre = false }: { command: string | null | undefined; pre?: boolean }) {
  const [copied, setCopied] = useState<'' | 'ok' | 'select'>('');
  const code = useRef<HTMLElement>(null);
  if (!command) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(command); setCopied('ok'); }
    catch {
      const r = document.createRange();
      r.selectNodeContents(code.current!);
      getSelection()?.removeAllRanges(); getSelection()?.addRange(r);
      setCopied('select');
    }
    setTimeout(() => setCopied(''), 2000);
  };
  return (
    <span className="fix">
      <code ref={code} style={pre ? { whiteSpace: 'pre' } : undefined}>{command}</code>
      <button type="button" className="small" onClick={copy} aria-live="polite">{copied === 'ok' ? 'Copied ✓' : copied === 'select' ? 'Press Ctrl+C' : 'Copy'}</button>
    </span>
  );
}

// An error shown where it happened (instead of a pop-up), with the fix command when there is one.
export function Err({ msg, fix }: { msg: string | null | undefined; fix?: string | null }) {
  if (!msg) return null;
  return <p className="err" role="alert">{msg}<FixBox command={fix} /></p>;
}

export function Card({ title, right, children, className = '', style }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`card ${className}`} style={style}>
      {title != null && <div className="card-h"><h2>{title}</h2>{right}</div>}
      {children}
    </div>
  );
}

// A full-width card that opens and closes (Settings). Closed by default; what is open is remembered on this device.
// The content stays mounted while closed, so nothing typed is lost; a form inside that calls useUnsaved() puts a
// "not saved" chip in the header. A link to #<id> opens the card and goes there, once.
export function Fold({ id, title, right, children }: { id: string; title: ReactNode; right?: ReactNode; children: ReactNode }) {
  const open = useOpenFolds().includes(id);
  const [unsaved, setUnsaved] = useState(0); // forms inside with unsaved changes
  const head = useRef<HTMLElement>(null);
  useEffect(() => {
    const jump = () => {
      if (location.hash !== `#${id}`) return;
      history.replaceState(null, '', location.pathname); // a reload must not open it again
      setFoldOpen(id, true);
      head.current?.scrollIntoView({ block: 'center' });
      head.current?.focus();
    };
    jump();
    addEventListener('hashchange', jump);
    return () => removeEventListener('hashchange', jump);
  }, [id]);
  return (
    <details className="card fold" id={id} open={open} onToggle={(e) => {
      if (e.target === e.currentTarget && e.currentTarget.open !== open) setFoldOpen(id, e.currentTarget.open); // not a <details> inside this one
    }}>
      <summary ref={head}>
        <h3>{title}</h3>
        {(unsaved > 0 || right) && <span className="fold-right">{unsaved > 0 && <span className="chip warm">not saved</span>}{right}</span>}
      </summary>
      <div className="fold-body"><UnsavedCount.Provider value={setUnsaved}>{children}</UnsavedCount.Provider></div>
    </details>
  );
}
