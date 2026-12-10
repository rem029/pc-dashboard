// Login page. First visit (no password yet): create one. After login, back to the page you came from.
import { createRoot } from 'react-dom/client';
import { useEffect, useState, type FormEvent } from 'react';
import '@fontsource/space-grotesk/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import './style.css';
import type { AuthState } from '../../shared/api.ts';

// Only our own paths (/stats, /fans, ...), never another site.
function nextPage() {
  const n = new URLSearchParams(location.search).get('next') ?? '';
  return /^\/[a-z]+$/.test(n) ? n : '/stats';
}

function Login() {
  const [setup, setSetup] = useState(false);
  const [minLen, setMinLen] = useState(3);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [dev, setDev] = useState(false);

  useEffect(() => {
    fetch('/api/auth').then((r) => r.json()).then((a: AuthState) => {
      if (a.loggedIn) return location.replace(nextPage());
      setSetup(a.setup);
      setMinLen(a.minPassword);
      setDev(a.dev);
      if (a.dev) document.title = `DEV · ${document.title}`;
    });
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr('');
    if (setup && pw.length < minLen) return setErr(`Use at least ${minLen} characters.`);
    if (setup && pw !== pw2) return setErr('The two passwords are different.');
    const r = await fetch(setup ? '/api/setup' : '/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }),
    });
    if (r.ok) return location.replace(nextPage());
    setErr((await r.json().catch(() => ({}))).error ?? 'Login failed');
  }

  return (
    <form id="login" onSubmit={submit}>
      <h1>PC <span>Dash</span>{dev && <span className="dev-badge">DEV :{location.port || 443}</span>}</h1>
      <div className="card">
        {setup && <p className="hint" style={{ margin: 0 }}>First visit: create the password for this dashboard. You can change it later in Settings.</p>}
        <label className="field"><b style={{ fontWeight: 600 }}>{setup ? 'New password' : 'Password'}</b>
          <input type="password" autoComplete={setup ? 'new-password' : 'current-password'} autoFocus required value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {setup && (
          <label className="field">Repeat password
            <input type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </label>
        )}
        <button className="primary">{setup ? 'Create password →' : 'Log in →'}</button>
        {err && <p className="err">{err}</p>}
      </div>
      <span className="dim">{/^[\d.:[\]]+$/.test(location.hostname) ? '' : `${location.hostname.split('.')[0]} · `}tailnet only</span>
    </form>
  );
}

createRoot(document.getElementById('root')!).render(<Login />);
