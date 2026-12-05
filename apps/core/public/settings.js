// Settings tab. Rule: every service has a section here.
//   "this device" = saved in the browser (theme, chart layout)
//   "all devices" = saved in core's SQLite (app = core services, ui.* = display choices)
const Settings = (() => {
  async function open() {
    renderDevice();
    try {
      appCfg = await api('/api/settings/app');
      const f = $('#setApp');
      for (const el of f.elements) {
        if (!el.name) continue;
        if (el.type === 'checkbox') el.checked = !!appCfg[el.name];
        else el.value = appCfg[el.name];
      }
      await renderActions();
    } catch (e) { $('#appMsg').textContent = e.message; }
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

  // ---------- services (core) ----------
  $('#setApp').onsubmit = async (e) => {
    e.preventDefault();
    const next = {};
    for (const el of e.target.elements) {
      if (!el.name) continue;
      next[el.name] = el.type === 'checkbox' ? el.checked : Number(el.value);
    }
    try {
      appCfg = await api('/api/settings/app', { method: 'PUT', body: JSON.stringify(next) });
      $('#appMsg').textContent = 'Saved.';
    } catch (err) { $('#appMsg').textContent = err.message; }
  };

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

  return { open };
})();
