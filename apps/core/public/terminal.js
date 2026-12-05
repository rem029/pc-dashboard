// Terminal tab with session tabs. Each tab = its own xterm + its own shell on the agent.
// Sessions live as long as this page's WebSocket (a reload or reconnect ends them).
const Term = (() => {
  const sessions = []; // { ref, sid, term, fit, el, title, ended }
  let active = null;
  let counter = 0;

  function open() {
    if (!sessions.length) add();
    else show(active);
  }

  function add() {
    if (!agentId || ws?.readyState !== WebSocket.OPEN) return alert('Not connected to the PC yet.');
    const ref = `t${++counter}`;
    const el = document.createElement('div');
    $('#terms').append(el);
    $('#terms .empty')?.remove();
    const term = new Terminal({
      cursorBlink: true, fontSize: 14, fontFamily: '"JetBrains Mono", "Symbols Nerd Font Mono", "Noto Color Emoji", monospace',
      theme: { background: '#0e0f12', foreground: '#e8e6e1', cursor: '#a5e1ff', selectionBackground: '#a5e1ff55' },
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(el);
    const num = counter;
    const s = { ref, sid: null, term, fit, el, title: `${num} · shell`, ended: false };
    sessions.push(s);
    term.onData((d) => s.sid && !s.ended && ws.send(JSON.stringify({ type: 'terminal.input', sid: s.sid, d })));
    term.onTitleChange((t) => { s.title = `${num} · ${t.replace(/^.*?:/, '').slice(0, 24) || 'shell'}`; renderTabs(); }); // "user@host:~/dir" -> "1 · ~/dir"
    show(s);
    ws.send(JSON.stringify({ type: 'terminal.open', agentId, cols: term.cols, rows: term.rows, ref }));
  }

  function show(s) {
    if (!s) return;
    active = s;
    for (const x of sessions) x.el.style.visibility = x === s ? 'visible' : 'hidden';
    renderTabs();
    requestAnimationFrame(() => { s.fit.fit(); resize(s); s.term.focus(); });
  }

  function resize(s) {
    if (s.sid && !s.ended) ws.send(JSON.stringify({ type: 'terminal.resize', sid: s.sid, cols: s.term.cols, rows: s.term.rows }));
  }

  function close(s) {
    if (s.sid && !s.ended) ws.send(JSON.stringify({ type: 'terminal.close', sid: s.sid }));
    s.term.dispose(); s.el.remove();
    sessions.splice(sessions.indexOf(s), 1);
    if (active === s) active = sessions.at(-1) ?? null;
    if (active) show(active);
    else { $('#terms').innerHTML = '<div class="empty">No session. Press + New.</div>'; renderTabs(); }
  }

  function renderTabs() {
    const box = $('#termTabs');
    box.innerHTML = '';
    for (const s of sessions) {
      const b = document.createElement('button');
      b.className = `t small ${s === active ? 'on' : ''}`;
      b.innerHTML = `<span>${esc(s.title)}${s.ended ? ' (ended)' : ''}</span><span class="x" title="Close">×</span>`;
      b.onclick = (e) => (e.target.classList.contains('x') ? close(s) : show(s));
      box.append(b);
    }
    const plus = document.createElement('button');
    plus.className = 'small primary';
    plus.textContent = '+ New';
    plus.onclick = add;
    box.append(plus);
  }

  // ---------- lock (core locks the terminal after Settings → Terminal → minutes without typing) ----------
  function setLocked(on, msg = '') {
    $('#termLock').hidden = !on;
    $('#terms').style.visibility = on ? 'hidden' : '';
    $('#termLockMsg').textContent = msg;
    if (on && !$('#tab-terminal').hidden) $('#termLockPw').focus();
    if (!on) active?.term.focus();
  }
  $('#termLock').onsubmit = (e) => {
    e.preventDefault();
    ws.send(JSON.stringify({ type: 'terminal.unlock', password: $('#termLockPw').value }));
    $('#termLockPw').value = '';
  };

  function onMessage(m) {
    if (m.type === 'terminal.locked') return setLocked(true);
    if (m.type === 'terminal.unlocked') return setLocked(false);
    if (m.type === 'terminal.lockError') return setLocked(true, m.error);
    if (m.type === 'terminal.opened') {
      const s = sessions.find((x) => x.ref === m.ref);
      if (s) { s.sid = m.sid; resize(s); }
    } else if (m.type === 'terminal.error') {
      const s = sessions.find((x) => x.ref === m.ref);
      s?.term.write(`\r\n\x1b[31m${m.error}\x1b[0m\r\n`);
    } else {
      const s = sessions.find((x) => x.sid === m.sid);
      if (!s) return;
      if (m.type === 'terminal.data') s.term.write(m.d);
      if (m.type === 'terminal.exit') { s.ended = true; s.term.write('\r\n[session ended]\r\n'); renderTabs(); }
    }
  }

  addEventListener('resize', () => { if (active && !$('#tab-terminal').hidden) { active.fit.fit(); resize(active); } });
  // A dropped connection ends every shell on the agent side.
  setInterval(() => {
    if (ws?.readyState !== WebSocket.OPEN && sessions.some((s) => !s.ended)) {
      for (const s of sessions) s.ended = true;
      renderTabs();
    }
  }, 1000);

  return { open, onMessage };
})();
