// Fans tab, CoolerControl-style: fan list with a profile picker each, profile list, profile editor
// (Fixed / Graph with draggable points / Mix). The agent owns the real config; we edit a draft copy
// and send the whole config with fans.setConfig on Save.
const Fans = (() => {
  const T_MIN = 20, T_MAX = 110; // graph x axis, °C
  let state = null;   // last fans.state from the agent
  let editId = null;  // profile being edited (null = editor closed)
  let draft = null;   // edited copy of that profile
  let selPoint = -1;  // selected graph point
  let timer = null;
  let showEmpty = false; // headers at 0 rpm that this app doesn't drive are hidden unless asked
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const pct = (v) => (v == null ? '–' : `${Math.round(v)}%`);

  async function open() {
    await refresh();
    clearInterval(timer);
    timer = setInterval(() => { if ($('#tab-fans').hidden) clearInterval(timer); else refresh(); }, 2000);
  }

  async function refresh() {
    try { state = await cmd('fans.state'); }
    catch (e) { $('#fanWarn').hidden = false; $('#fanWarn').textContent = e.message; return; }
    renderWarn(); renderFans(); renderProfiles();
    if (editId) drawCurve(); // live temp marker
  }

  async function save(config) {
    try { state = await cmd('fans.setConfig', { config }); return true; }
    catch (e) { alert(e.message); return false; }
    finally { renderWarn(); renderFans(); renderProfiles(); }
  }

  function renderWarn() {
    const w = $('#fanWarn');
    if (!state.available.ok) { w.hidden = false; w.innerHTML = `Fan control unavailable: ${esc(state.available.reason)}${fixBox(state.available.fix)}`; }
    else if (state.readOnly) { w.hidden = false; w.textContent = 'Test mode (AGENT_FANS_READONLY): nothing is written to the fans.'; }
    else w.hidden = true;
  }

  // ---------- fans ----------
  function renderFans() {
    // Don't redraw under the user's hand (dragging the manual slider, open dropdown).
    const a = document.activeElement;
    if (a && $('#fanList').contains(a) && a.matches('input, select')) return;
    const cal = state.calibrating;
    const opts = (cur) => `<option value="">Not managed (BIOS)</option>` +
      `<option value="manual" ${cur === 'manual' ? 'selected' : ''}>Manual (slider)</option>` +
      Object.entries(state.config.profiles).map(([id, p]) => `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    // Stop while a calibration/test runs on this fan, else Calibrate (allowed fans) and/or Test control.
    const jobButtons = (f) => {
      if (cal?.fan === f.id) return `<button class="small danger" data-calstop>Stop</button>`;
      const busy = cal ? 'disabled' : '';
      return (f.controllable && f.canCalibrate ? `<button class="small" data-cal="${f.id}" ${busy}>Calibrate</button>` : '') +
        (f.allowSwitch && f.writable && !f.controllable ? `<button class="small" data-test="${f.id}" ${busy}>Test control</button>` : '');
    };
    const isEmpty = (f) => f.id !== 'gpu' && !f.rpm && !f.controllable && !f.profile;
    const empty = state.fans.filter(isEmpty);
    $('#fanList').innerHTML = state.fans.filter((f) => showEmpty || !isEmpty(f)).map((f) => `
      <div class="item">
        <div class="name">${esc(fanLabel(f.id))}<small>${f.rpm ?? '–'} rpm · ${esc(f.header)}</small></div>
        ${f.duty != null ? `<div class="bar"><i style="width:${f.duty}%"></i></div><div class="num">${pct(f.duty)}</div>` : ''}
        ${f.controllable ? `<select data-fan="${f.id}">${opts(f.profile)}</select>` : `<span class="badge">read only</span>`}
        ${f.id === 'gpu' ? '' : jobButtons(f)}
        <div class="fan-more">${f.id === 'gpu' ? `<span>${esc(f.reason)}</span>` : fanDetails(f)}</div>
      </div>`).join('') +
      (empty.length ? `<button class="small" id="fanEmpty">${showEmpty ? 'Hide' : 'Show'} ${empty.length} empty header${empty.length > 1 ? 's' : ''} (0 rpm)</button>` : '');
    if ($('#fanEmpty')) $('#fanEmpty').onclick = () => { showEmpty = !showEmpty; renderFans(); };

    for (const s of document.querySelectorAll('#fanList select')) {
      s.onchange = async () => {
        const pid = s.value || null, fan = s.dataset.fan;
        const what = pid === 'manual' ? 'manual speed' : `"${state.config.profiles[pid]?.name}"`;
        if (pid && !confirm(`Let this app drive ${fanLabel(fan)} with ${what}?`)) { s.blur(); renderFans(); return; }
        const config = structuredClone(state.config);
        config.assign[fan] = pid;
        if (pid === 'manual') (config.fans[fan] ??= {}).manual ??= state.fans.find((f) => f.id === fan)?.duty ?? 50;
        s.blur();
        await save(config);
      };
    }
    for (const r of document.querySelectorAll('#fanList [data-manual]')) {
      r.oninput = () => { r.nextElementSibling.textContent = `${r.value}%`; };
      r.onchange = async () => {
        const config = structuredClone(state.config);
        (config.fans[r.dataset.manual] ??= {}).manual = Number(r.value);
        r.blur();
        await save(config);
      };
    }
    for (const c of document.querySelectorAll('#fanList [data-scale]')) {
      c.onchange = async () => {
        const config = structuredClone(state.config);
        (config.fans[c.dataset.scale] ??= {}).scale = c.checked;
        c.blur();
        await save(config);
      };
    }
    for (const b of document.querySelectorAll('#fanList [data-cal]')) {
      b.onclick = async () => {
        const fan = b.dataset.cal;
        if (!confirm(`Calibrate ${fanLabel(fan)}?\n\nThe fan runs at 100%, slows down step by step until it stops, then speeds up until it starts again. About 2 minutes, and you will hear it.\nIt stops by itself if the CPU or GPU gets too hot.`)) return;
        try { state = await cmd('fans.calibrate', { fan }); } catch (e) { alert(e.message); }
        renderFans();
      };
    }
    for (const b of document.querySelectorAll('#fanList [data-test]')) {
      b.onclick = async () => {
        const fan = b.dataset.test;
        if (!confirm(`Test if ${fanLabel(fan)} can be controlled?\n\nIt runs at 100%, then 50% for a few seconds, then goes back to how it was. About 15 seconds.`)) return;
        try { state = await cmd('fans.test', { fan }); } catch (e) { alert(e.message); }
        renderFans();
      };
    }
    for (const c of document.querySelectorAll('#fanList [data-pump]')) {
      c.onchange = async () => {
        const config = structuredClone(state.config);
        (config.fans[c.dataset.pump] ??= {}).pump = c.checked;
        c.blur();
        await save(config);
      };
    }
    for (const c of document.querySelectorAll('#fanList [data-allow]')) {
      c.onchange = async () => {
        const fan = c.dataset.allow;
        if (c.checked && !confirm(`Allow this app to control ${fanLabel(fan)}?\nIt will never go below ${state.fans.find((f) => f.id === fan)?.floor}%. Nothing changes until you pick a profile for it.`)) { c.checked = false; c.blur(); return; }
        const config = structuredClone(state.config);
        (config.allow ??= {})[fan] = c.checked;
        if (!c.checked) config.assign[fan] = null; // not allowed -> back to BIOS
        c.blur();
        await save(config);
      };
    }
    for (const b of document.querySelectorAll('#fanList [data-calstop]')) {
      b.onclick = async () => { state = await cmd('fans.calibrateStop'); renderFans(); };
    }
  }

  // A command the user has to run themselves (sudo), with a Copy button.
  function fixBox(command) {
    if (!command) return '';
    return `<span class="fix"><code>${esc(command)}</code><button class="small" onclick="navigator.clipboard.writeText(this.previousElementSibling.textContent)">Copy</button></span>`;
  }

  // The line under a controllable fan: calibration status/result, manual slider, "spinning range" option.
  function fanDetails(f) {
    const cal = state.calibrating, c = f.calibration, opt = state.config.fans?.[f.id] ?? {};
    const parts = [];
    if (cal?.fan === f.id) parts.push(`<b>${cal.kind === 'test' ? 'Testing control…' : 'Calibrating…'}</b> ${esc(cal.step)} · ${cal.rpm ?? '–'} rpm`);
    else if (state.calError?.fan === f.id) parts.push(`<b>Stopped:</b> ${esc(state.calError.message)}`);
    if (f.allowSwitch) {
      const t = f.test;
      if (!f.writable) parts.push(`<b>Needs a one-time sudo command</b> (gives your user write access, then reload this page):${fixBox(f.fix)}`);
      else parts.push(!t ? 'Not tested yet' : t.note ? `Test passed (${esc(t.note)})` : `Test ${t.ok ? 'passed' : '<b>failed</b>'}: ${t.rpmFull} rpm at 100%, ${t.rpmHalf} rpm at 50%`);
      parts.push(`<label><input type="checkbox" data-allow="${f.id}" ${f.controllable ? 'checked' : ''} ${t?.ok || f.controllable ? '' : 'disabled'}> Allow control</label>`);
      parts.push(`<label><input type="checkbox" data-pump="${f.id}" ${f.pump ? 'checked' : ''}> Pump (never below ${state.pumpFloor}%, no calibration)</label>`);
    }
    const showCal = f.canCalibrate && f.controllable; // pumps and not-allowed fans have no calibration line
    if (showCal && c) {
      parts.push(`${c.stopPct === 0 ? 'Never stops (spins even at 0%)' : `Starts at ${c.startPct}% · stops below ${c.stopPct}%`} · max ${c.maxRpm} rpm · lowest speed used ${f.floor}%`);
      parts.push(`<label><input type="checkbox" data-scale="${f.id}" ${opt.scale ? 'checked' : ''}> Map 0–100% onto the spinning range</label>`);
    } else if (showCal && cal?.fan !== f.id) {
      parts.push(`Not calibrated · lowest speed used ${f.floor}%`);
    }
    if (f.profile === 'manual') {
      const v = opt.manual ?? 50;
      parts.push(`<span class="manual">Manual <input type="range" min="0" max="100" step="1" value="${v}" data-manual="${f.id}"><b>${v}%</b></span>`);
    }
    return parts.map((p) => `<span>${p}</span>`).join('');
  }

  // ---------- profile list ----------
  const typeLabel = { fixed: 'Fixed', graph: 'Graph', mix: 'Mix' };
  function describe(p) {
    if (p.type === 'fixed') return `Fixed ${p.duty}%`;
    if (p.type === 'graph') return `Graph · ${state.sources[p.source]} (${state.temps[p.source] == null ? '–' : Math.round(state.temps[p.source])}°C)`;
    return `Mix (${p.mix}) · ${p.members.map((m) => state.config.profiles[m]?.name ?? m).join(', ')}`;
  }
  function renderProfiles() {
    $('#profList').innerHTML = Object.entries(state.config.profiles).map(([id, p]) => `
      <div class="item ${id === editId ? 'sel' : ''}" data-id="${id}" style="cursor:pointer">
        <div class="name">${esc(p.name)}<small>${esc(describe(p))}${p.fn === 'smooth' ? ' · smooth' : ''}</small></div>
        <div class="bar"><i style="width:${state.outputs[id] ?? 0}%"></i></div><div class="num">${pct(state.outputs[id])}</div>
      </div>`).join('');
    for (const el of document.querySelectorAll('#profList .item')) el.onclick = () => edit(el.dataset.id);
  }

  // ---------- editor ----------
  function edit(id) {
    editId = id;
    draft = structuredClone(state.config.profiles[id]);
    selPoint = -1;
    renderEditor(); renderProfiles();
    $('#profEditor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  $('#profNew').onclick = () => {
    if (!state) return;
    const id = `p${Date.now().toString(36)}`;
    state.config.profiles[id] = { name: 'New profile', type: 'graph', source: 'cpu', points: [[40, 30], [70, 60], [85, 100]], fn: 'standard' };
    edit(id); // not saved until Save
  };

  // Convert a profile to another type, keeping what makes sense.
  function setType(t) {
    const base = { name: draft.name, fn: draft.fn };
    if (t === 'fixed') draft = { ...base, type: 'fixed', duty: draft.duty ?? 50 };
    if (t === 'graph') draft = { ...base, type: 'graph', source: draft.source ?? 'cpu', points: draft.points ?? [[40, 30], [70, 60], [85, 100]] };
    if (t === 'mix') draft = { ...base, type: 'mix', mix: draft.mix ?? 'max', members: draft.members ?? [] };
    selPoint = -1;
    renderEditor();
  }

  function renderEditor() {
    const box = $('#profEditor');
    box.hidden = !editId;
    if (!editId) return;
    const seg = (name, cur, items) => `<span class="seg">${items.map(([v, l]) => `<button data-${name}="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</span>`;
    let body = '';
    if (draft.type === 'fixed') {
      body = `<label class="field">Speed: <b id="fixedVal">${draft.duty}%</b><input id="fixed" type="range" min="0" max="100" value="${draft.duty}"></label>`;
    } else if (draft.type === 'graph') {
      body = `
        <label class="field">Temperature source
          <select id="source">${Object.entries(state.sources).map(([k, l]) => `<option value="${k}" ${k === draft.source ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <canvas id="curve"></canvas>
        <div class="row">
          <button id="ptAdd" class="small">+ Point</button>
          <button id="ptDel" class="small">− Point</button>
          <span id="ptEdit" class="dim">Drag points. Tap a point to select it.</span>
        </div>`;
    } else {
      const candidates = Object.entries(state.config.profiles).filter(([id, p]) => id !== editId && p.type !== 'mix');
      body = `
        <div class="field">Mix function ${seg('mix', draft.mix, [['max', 'Max'], ['avg', 'Average']])}</div>
        <div class="field">Profiles to mix
          ${candidates.map(([id, p]) => `<label><input type="checkbox" data-member="${id}" ${draft.members.includes(id) ? 'checked' : ''}> ${esc(p.name)} <span class="dim">(${pct(state.outputs[id])})</span></label>`).join('') || '<span>Make a Fixed or Graph profile first.</span>'}
        </div>`;
    }
    box.innerHTML = `
      <label class="field">Name <input id="pName" value="${esc(draft.name)}" maxlength="40"></label>
      <div class="field">Type ${seg('type', draft.type, [['fixed', 'Fixed'], ['graph', 'Graph'], ['mix', 'Mix']])}</div>
      <div class="field">Function ${seg('fn', draft.fn, [['standard', 'Standard'], ['smooth', 'Smooth']])}
        <span>${draft.fn === 'smooth' ? 'Speeds up fast, slows down gently (no fan pumping).' : 'Follows the profile directly.'}</span></div>
      ${body}
      <div class="row">
        <button id="pSave" class="primary">Save</button><button id="pCancel">Cancel</button>
        <button id="pDel" class="danger" style="margin-left:auto">Delete</button>
      </div>`;

    $('#pName').oninput = (e) => { draft.name = e.target.value; };
    for (const b of box.querySelectorAll('[data-type]')) b.onclick = () => setType(b.dataset.type);
    for (const b of box.querySelectorAll('[data-fn]')) b.onclick = () => { draft.fn = b.dataset.fn; renderEditor(); };
    for (const b of box.querySelectorAll('[data-mix]')) b.onclick = () => { draft.mix = b.dataset.mix; renderEditor(); };
    for (const c of box.querySelectorAll('[data-member]')) c.onchange = () => {
      draft.members = c.checked ? [...draft.members, c.dataset.member] : draft.members.filter((m) => m !== c.dataset.member);
    };
    if (draft.type === 'fixed') $('#fixed').oninput = (e) => { draft.duty = Number(e.target.value); $('#fixedVal').textContent = `${draft.duty}%`; };
    if (draft.type === 'graph') setupCurve();

    $('#pCancel').onclick = close;
    $('#pSave').onclick = async () => {
      const config = structuredClone(state.config);
      config.profiles[editId] = draft;
      if (await save(config)) close();
    };
    $('#pDel').onclick = async () => {
      const usedBy = [
        ...state.fans.filter((f) => f.profile === editId).map((f) => fanLabel(f.id)),
        ...Object.values(state.config.profiles).filter((p) => p.type === 'mix' && p.members.includes(editId)).map((p) => p.name),
      ];
      if (usedBy.length) return alert(`Still used by: ${usedBy.join(', ')}`);
      if (!confirm(`Delete "${draft.name}"?`)) return;
      const config = structuredClone(state.config);
      delete config.profiles[editId];
      if (await save(config)) close();
    };
  }

  function close() {
    // a new, never-saved profile disappears again
    editId = null; draft = null;
    refresh();
    $('#profEditor').hidden = true;
  }

  // ---------- graph editor (canvas, mouse + touch via pointer events) ----------
  const PAD = { l: 34, r: 10, t: 10, b: 24 };
  function geom() {
    const cv = $('#curve');
    const w = cv.clientWidth, h = cv.clientHeight;
    return {
      cv, w, h,
      x: (t) => PAD.l + ((t - T_MIN) / (T_MAX - T_MIN)) * (w - PAD.l - PAD.r),
      y: (d) => PAD.t + (1 - d / 100) * (h - PAD.t - PAD.b),
      t: (px) => T_MIN + ((px - PAD.l) / (w - PAD.l - PAD.r)) * (T_MAX - T_MIN),
      d: (py) => (1 - (py - PAD.t) / (h - PAD.t - PAD.b)) * 100,
    };
  }

  function setupCurve() {
    const cv = $('#curve');
    let dragging = -1;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.onpointerdown = (e) => {
      const g = geom(), [px, py] = pos(e);
      const hit = draft.points.findIndex(([t, d]) => Math.hypot(g.x(t) - px, g.y(d) - py) < 18);
      selPoint = hit; dragging = hit;
      if (hit >= 0) cv.setPointerCapture(e.pointerId);
      drawCurve(); showPoint();
    };
    cv.onpointermove = (e) => {
      if (dragging < 0) return;
      const g = geom(), [px, py] = pos(e);
      const pts = draft.points;
      // keep points in order: a point can't pass its neighbours
      const lo = dragging > 0 ? pts[dragging - 1][0] + 1 : T_MIN;
      const hi = dragging < pts.length - 1 ? pts[dragging + 1][0] - 1 : T_MAX;
      pts[dragging] = [Math.round(Math.min(hi, Math.max(lo, g.t(px)))), Math.round(Math.min(100, Math.max(0, g.d(py))))];
      drawCurve(); showPoint();
    };
    cv.onpointerup = cv.onpointercancel = () => { dragging = -1; };
    $('#ptAdd').onclick = () => {
      const pts = draft.points;
      if (pts.length >= 12) return;
      // add between the selected point and the next one (or the widest gap)
      let i = selPoint;
      if (i < 0 || i >= pts.length - 1) {
        i = 0;
        for (let j = 1; j < pts.length - 1; j++) if (pts[j + 1][0] - pts[j][0] > pts[i + 1][0] - pts[i][0]) i = j;
      }
      const [a, b] = [pts[i], pts[i + 1]];
      if (!b || b[0] - a[0] < 2) return;
      pts.splice(i + 1, 0, [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)]);
      selPoint = i + 1; drawCurve(); showPoint();
    };
    $('#ptDel').onclick = () => {
      if (selPoint < 0 || draft.points.length <= 2) return;
      draft.points.splice(selPoint, 1); selPoint = -1; drawCurve(); showPoint();
    };
    $('#source').onchange = (e) => { draft.source = e.target.value; drawCurve(); };
    new ResizeObserver(drawCurve).observe(cv);
    drawCurve();
  }

  function showPoint() {
    const p = draft.points[selPoint];
    $('#ptEdit').textContent = p ? `Point ${selPoint + 1}: ${p[0]}°C → ${p[1]}%` : 'Drag points. Tap a point to select it.';
  }

  function drawCurve() {
    const cv = $('#curve');
    if (!cv || !draft || draft.type !== 'graph') return;
    const g = geom(), dpr = devicePixelRatio;
    cv.width = g.w * dpr; cv.height = g.h * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    const css = getComputedStyle(document.documentElement);
    const line = css.getPropertyValue('--muted'), dim = css.getPropertyValue('--muted'), accent = css.getPropertyValue('--sky');
    ctx.font = '11px system-ui'; ctx.fillStyle = dim; ctx.strokeStyle = line; ctx.lineWidth = 1;
    for (let d = 0; d <= 100; d += 20) {
      ctx.beginPath(); ctx.moveTo(PAD.l, g.y(d)); ctx.lineTo(g.w - PAD.r, g.y(d)); ctx.stroke();
      ctx.fillText(`${d}%`, 2, g.y(d) + 4);
    }
    for (let t = 30; t <= T_MAX; t += 10) {
      ctx.beginPath(); ctx.moveTo(g.x(t), PAD.t); ctx.lineTo(g.x(t), g.h - PAD.b); ctx.stroke();
      ctx.fillText(`${t}°`, g.x(t) - 9, g.h - 8);
    }
    // the curve, flat before the first and after the last point (that's how the agent reads it)
    const pts = draft.points;
    ctx.strokeStyle = accent; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(g.x(T_MIN), g.y(pts[0][1]));
    for (const [t, d] of pts) ctx.lineTo(g.x(t), g.y(d));
    ctx.lineTo(g.x(T_MAX), g.y(pts.at(-1)[1]));
    ctx.stroke();
    pts.forEach(([t, d], i) => {
      ctx.beginPath(); ctx.arc(g.x(t), g.y(d), i === selPoint ? 8 : 6, 0, 7);
      ctx.fillStyle = i === selPoint ? accent : css.getPropertyValue('--card');
      ctx.fill(); ctx.strokeStyle = accent; ctx.stroke();
    });
    // live temperature + where the curve puts it
    const temp = state?.temps?.[draft.source];
    if (temp != null) {
      const tx = Math.min(T_MAX, Math.max(T_MIN, temp));
      const duty = interp(pts, temp);
      ctx.strokeStyle = '#ff7b72'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(g.x(tx), PAD.t); ctx.lineTo(g.x(tx), g.h - PAD.b); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#ff7b72';
      ctx.beginPath(); ctx.arc(g.x(tx), g.y(duty), 4, 0, 7); ctx.fill();
      ctx.fillText(`${Math.round(temp)}°C → ${Math.round(duty)}%`, Math.min(g.x(tx) + 6, g.w - 90), PAD.t + 12);
    }
  }

  function interp(pts, t) {
    if (t <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) {
      const [t0, d0] = pts[i - 1], [t1, d1] = pts[i];
      return d0 + ((d1 - d0) * (t - t0)) / (t1 - t0);
    }
    return pts.at(-1)[1];
  }

  return { open };
})();
