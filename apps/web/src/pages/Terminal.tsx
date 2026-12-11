// Terminal page with session tabs. Each tab = its own xterm + its own shell on the agent, relayed by core
// over the page's WebSocket. Sessions live as long as that WebSocket (a reload or reconnect ends them).
// This page stays mounted when hidden, so shells keep running while you look at other pages.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { useApp, type TermMsg } from '../state.tsx';
import { ask } from '../dialog.tsx';

type Session = { ref: string; sid: string | null; term: XTerm; fit: FitAddon; el: HTMLDivElement; title: string; ended: boolean };

export function Terminal({ visible }: { visible: boolean }) {
  const { agentId, connected, send, onTerminal } = useApp();
  const sessions = useRef<Session[]>([]);
  const [active, setActive] = useState<Session | null>(null);
  const [, rerender] = useState(0);
  const [locked, setLocked] = useState(false);
  const [lockMsg, setLockMsg] = useState('');
  const [pw, setPw] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const counter = useRef(0);
  const activeRef = useRef<Session | null>(null);
  activeRef.current = active;
  const refresh = () => rerender((n) => n + 1);

  const resize = (s: Session) => { if (s.sid && !s.ended) send({ type: 'terminal.resize', sid: s.sid, cols: s.term.cols, rows: s.term.rows }); };

  function show(s: Session | null) {
    setActive(s);
    for (const x of sessions.current) x.el.style.visibility = x === s ? 'visible' : 'hidden';
    if (s) requestAnimationFrame(() => { s.fit.fit(); resize(s); s.term.focus(); });
  }

  function add() {
    if (!agentId || !connected) return;
    const num = ++counter.current;
    const ref = `t${num}`;
    const el = document.createElement('div');
    box.current!.append(el);
    const term = new XTerm({
      cursorBlink: true, fontSize: 14, fontFamily: '"JetBrains Mono", "Symbols Nerd Font Mono", "Noto Color Emoji", monospace',
      theme: { background: '#0e0f12', foreground: '#e8e6e1', cursor: '#a5e1ff', selectionBackground: '#a5e1ff55' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    const s: Session = { ref, sid: null, term, fit, el, title: `${num} · shell`, ended: false };
    sessions.current.push(s);
    term.onData((d) => { if (s.sid && !s.ended) send({ type: 'terminal.input', sid: s.sid, d }); });
    // "user@host:~/dir" -> "1 · ~/dir"
    term.onTitleChange((t) => { s.title = `${num} · ${t.replace(/^.*?:/, '').slice(0, 24) || 'shell'}`; refresh(); });
    show(s);
    send({ type: 'terminal.open', agentId, cols: term.cols, rows: term.rows, ref });
  }

  async function close(s: Session) {
    if (s.sid && !s.ended && !(await ask({ title: `Close ${s.title}?`, body: 'The shell ends, and anything still running in it stops.', ok: 'Close shell', danger: true }))) return;
    if (s.sid && !s.ended) send({ type: 'terminal.close', sid: s.sid });
    s.term.dispose(); s.el.remove();
    sessions.current = sessions.current.filter((x) => x !== s);
    show(activeRef.current === s ? sessions.current.at(-1) ?? null : activeRef.current);
  }

  // messages from core: shell output, exit, lock
  useEffect(() => onTerminal((m: TermMsg) => {
    if (m.type === 'terminal.locked') { setLocked(true); setLockMsg(''); return; }
    if (m.type === 'terminal.unlocked') { setLocked(false); setLockMsg(''); activeRef.current?.term.focus(); return; }
    if (m.type === 'terminal.lockError') { setLocked(true); setLockMsg(String(m.error)); return; }
    if (m.type === 'terminal.opened') {
      const s = sessions.current.find((x) => x.ref === m.ref);
      if (s) { s.sid = String(m.sid); resize(s); }
    } else if (m.type === 'terminal.error') {
      sessions.current.find((x) => x.ref === m.ref)?.term.write(`\r\n\x1b[31m${m.error}\x1b[0m\r\n`);
    } else {
      const s = sessions.current.find((x) => x.sid === m.sid);
      if (!s) return;
      if (m.type === 'terminal.data') s.term.write(String(m.d));
      if (m.type === 'terminal.exit') { s.ended = true; s.term.write('\r\n[session ended]\r\n'); refresh(); }
    }
  }), [onTerminal]);

  // A dropped connection ends every shell on the agent side.
  useEffect(() => {
    if (connected) return;
    for (const s of sessions.current) s.ended = true;
    refresh();
  }, [connected]);

  // First visit opens a shell; coming back re-fits the active one.
  useEffect(() => {
    if (!visible) return;
    if (!sessions.current.length && connected && agentId) add();
    else if (activeRef.current) show(activeRef.current);
  }, [visible, connected, agentId]);

  useEffect(() => {
    const onResize = () => { const s = activeRef.current; if (s && visible) { s.fit.fit(); resize(s); } };
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, [visible]);

  const unlock = (e: FormEvent) => { e.preventDefault(); send({ type: 'terminal.unlock', password: pw }); setPw(''); };

  return (
    <section hidden={!visible}>
      {locked && (
        <form className="card" onSubmit={unlock}>
          <div className="card-h"><h2>Terminal locked</h2></div>
          <p className="hint" style={{ marginTop: 0 }}>No typing for a while (Settings → Terminal access). Your shells are still running.</p>
          <label className="field">Password <input type="password" autoComplete="current-password" required autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <div className="row"><button className="primary">Unlock</button><span className="hint">{lockMsg}</span></div>
        </form>
      )}
      <div className="tabs">
        {sessions.current.map((s) => (
          <button key={s.ref} className={`t small ${s === active ? 'on' : ''}`} onClick={() => show(s)}>
            <span>{s.title}{s.ended && ' (ended)'}</span>
          </button>
        ))}
        {active && <button className="small" aria-label={`Close ${active.title}`} onClick={() => close(active)}>Close</button>}
        <button className="small primary" disabled={!agentId || !connected} onClick={add}>+ New</button>
        {(!agentId || !connected) && <span className="hint" style={{ margin: 0 }}>Not connected to the PC yet.</span>}
      </div>
      <div id="terms" ref={box} style={{ visibility: locked ? 'hidden' : undefined }}>
        {!sessions.current.length && <div className="empty">No session. Press + New.</div>}
      </div>
    </section>
  );
}
