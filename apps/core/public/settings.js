// Settings tab. Rule: every service has a section here.
//   "this device"  = saved in the browser (theme, chart layout)
//   "all devices"  = core services, saved in core's SQLite
//   "PC: <name>"   = an agent's module settings (stored by core, pushed to that PC)
// Service cards are built from the schemas in GET /api/settings: a new service only has to declare its schema.
const Settings = (() => {
  async function open() {
    renderDevice();
    try {
      const all = await api('/api/settings');
      const cards = [
        ...all.core.map((c) => card(c.section, c.values, 'all devices', `/api/settings/core/${c.section.id}`)),
        ...all.agents.flatMap((a) => a.sections.map((c) =>
          card(c.section, c.values, `PC: ${a.agentId}`, `/api/settings/agent/${encodeURIComponent(a.agentId)}/${c.section.id}`))),
      ];
      $('#setServices').replaceChildren(...cards);
      await renderActions();
      await renderPcs();
      await renderAudit();
    } catch (e) { $('#setServices').textContent = e.message; }
  }

  // ---------- one service section ----------
  function input(f, v) {
    const id = `set-${f.key}-${Math.random().toString(36).slice(2, 7)}`;
    const help = f.help ? `<small class="hint">${esc(f.help)}</small>` : '';
    if (f.type === 'bool') return `<label class="row" style="margin:0"><input name="${f.key}" type="checkbox" ${v ? 'checked' : ''}> ${esc(f.label)}</label>${help}`;
    let el;
    if (f.type === 'int') el = `<input id="${id}" name="${f.key}" type="number" min="${f.min}" max="${f.max}" step="1" value="${v}">`;
    else if (f.type === 'enum') el = `<select id="${id}" name="${f.key}">${f.options.map((o) => `<option value="${esc(o.value)}" ${o.value === v ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    else el = `<input id="${id}" name="${f.key}" type="text" maxlength="${f.maxLength}" value="${esc(v)}">`;
    return `<label class="field" for="${id}">${esc(f.label)}${f.unit ? ` (${esc(f.unit)})` : ''} ${el}</label>${help}`;
  }

  function card(section, values, badge, url) {
    const form = document.createElement('form');
    form.className = 'card';
    form.innerHTML = `<div class="card-h"><h2>${esc(section.title)}</h2><span class="badge">${esc(badge)}</span></div>
      ${section.help ? `<p class="hint" style="margin-top:0">${esc(section.help)}</p>` : ''}
      ${section.fields.map((f) => input(f, values[f.key])).join('')}
      <div class="row"><button class="primary">Save</button><span class="hint msg"></span></div>`;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const next = {};
      for (const f of section.fields) {
        const el = form.elements[f.key];
        next[f.key] = f.type === 'bool' ? el.checked : f.type === 'int' ? Number(el.value) : el.value;
      }
      const msg = form.querySelector('.msg');
      try {
        await api(url, { method: 'PUT', body: JSON.stringify(next) });
        msg.textContent = 'Saved.';
        loadCoreSettings();
      } catch (err) { msg.textContent = err.message; }
    };
    return form;
  }

  // ---------- this device ----------
  function renderDevice() {
    const theme = document.documentElement.dataset.theme ?? '';
    const view = localStorage.getItem('statsView') ?? 'list';
    for (const b of document.querySelectorAll('#setTheme button')) {
      b.classList.toggle('on', b.dataset.v === theme);
      b.onclick = (e) => { e.preventDefault(); applyTheme(b.dataset.v); renderDevice(); };
    }
    for (const b of document.querySelectorAll('#setView button')) {
      b.classList.toggle('on', b.dataset.v === view);
      b.onclick = (e) => { e.preventDefault(); setView(b.dataset.v); renderDevice(); };
    }
  }

  // ---------- account ----------
  $('#setAccount').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('#accountMsg');
    if ($('#pwNew').value !== $('#pwNew2').value) { msg.textContent = 'The two new passwords are different.'; return; }
    try {
      await api('/api/password', { method: 'POST', body: JSON.stringify({ current: $('#pwCur').value, next: $('#pwNew').value }) });
      e.target.reset();
      msg.textContent = 'Password changed. Other devices are logged out.';
    } catch (err) { msg.textContent = err.message; }
  };
  $('#logoutAll').onclick = async () => {
    if (!confirm('Log out every device, including this one?')) return;
    await api('/api/sessions/logout-all', { method: 'POST' });
    goLogin();
  };

  // ---------- actions: which buttons are shown ----------
  async function renderActions() {
    if (!agentId) return;
    const list = await cmd('actions.list');
    const box = $('#setActions');
    box.innerHTML = list.map((a) => `<label><input type="checkbox" data-action="${a.name}" ${hiddenActions.includes(a.name) ? '' : 'checked'}> ${esc(a.label)}</label>`).join('');
    for (const c of box.querySelectorAll('[data-action]')) {
      c.onchange = async () => {
        hiddenActions = [...box.querySelectorAll('[data-action]')].filter((x) => !x.checked).map((x) => x.dataset.action);
        await api('/api/settings/ui.actions', { method: 'PUT', body: JSON.stringify({ hidden: hiddenActions }) });
      };
    }
  }

  // ---------- PCs (registered agents, one token each) ----------
  async function renderPcs() {
    const pcs = await api('/api/pcs');
    const ago = (ts) => (ts ? new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
    $('#pcList').innerHTML = pcs.map((p) => `<div class="item">
        <div class="name">${esc(p.name)}<small>${esc(p.id)} · last seen ${ago(p.last_seen)}</small></div>
        <span class="chip ${p.online ? 'ok' : 'off'}">${p.online ? 'Online' : 'Offline'}</span>
        <button class="small danger" data-pc="${esc(p.id)}">Remove</button></div>`).join('') ||
      `<p class="hint">No PCs added yet. ${agentsInfo.length ? `Connected now with the start-up token: ${esc(agentsInfo.map((a) => a.id).join(', '))}.` : ''}</p>`;
    for (const b of document.querySelectorAll('#pcList [data-pc]')) {
      b.onclick = async () => {
        if (!confirm(`Remove ${b.dataset.pc}? Its token stops working and it disconnects now.`)) return;
        try { await api(`/api/pcs/${b.dataset.pc}`, { method: 'DELETE' }); } catch (e) { alert(e.message); }
        renderPcs();
      };
    }
  }
  $('#pcAdd').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/pcs', { method: 'POST', body: JSON.stringify({ name: $('#pcName').value }) });
      $('#pcName').value = '';
      $('#pcNew').hidden = false;
      $('#pcNew').innerHTML = `<p class="hint"><b>Added ${esc(r.id)}.</b> Put these lines in the agent's env file on that PC
        (here: <code>~/.config/pc-dashboard/dev.env</code>), then restart the agent. The token is shown only now.</p>
        <span class="fix"><code style="white-space:pre">${esc(r.env)}</code><button class="small" type="button">Copy</button></span>`;
      const box = $('#pcNew .fix');
      box.querySelector('button').onclick = () => navigator.clipboard.writeText(box.querySelector('code').textContent);
      renderPcs();
    } catch (err) { alert(err.message); }
  };

  // ---------- activity log (audit_log in core: logins, settings, commands, terminal sessions) ----------
  async function renderAudit() {
    const rows = await api(`/api/audit?limit=200&q=${encodeURIComponent($('#auditQ').value.trim())}`);
    const when = (ts) => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('#auditTable').innerHTML = `<thead><tr><th>When</th><th>Event</th><th class="hide-sm">Details</th></tr></thead><tbody>` +
      rows.map((r) => `<tr><td class="dim">${when(r.ts)}</td><td><span class="name">${esc(r.event)}</span><small>${esc(r.who ?? '')}</small></td>` +
        `<td class="hide-sm"><small>${esc(r.detail ?? '')}</small></td></tr>`).join('') + '</tbody>';
  }
  let auditTimer = null;
  $('#auditQ').oninput = () => { clearTimeout(auditTimer); auditTimer = setTimeout(renderAudit, 300); };
  $('#auditRefresh').onclick = () => renderAudit();

  return { open };
})();
