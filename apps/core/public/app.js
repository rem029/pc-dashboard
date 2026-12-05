// Web UI: plain JS, no build (React comes in phase 5). Shared helpers + Stats + Actions live here;
// fans.js, processes.js and terminal.js hold the other tabs.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let agentId = '';
let ws = null;
let leaving = false;
let live = [];          // last 60 live samples of the selected agent
let histData = null;     // samples from /api/history when a range > 1 min is picked
let lastSample = null;
let coreCfg = { processes: { refreshSec: 2 }, terminal: { enabled: true } }; // core service settings (Settings tab)
let agentsInfo = [];     // online agents: id, os, modules, labels (default fan/drive names)
let hiddenActions = [];

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { goLogin(); throw new Error('login first'); }
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
}
const cmd = (type, payload = {}) =>
  api(`/api/agents/${encodeURIComponent(agentId)}/command`, { method: 'POST', body: JSON.stringify({ type, payload }) }).then((j) => j.result);

function goLogin() { leaving = true; ws?.close(); location.replace(`/login?next=${location.pathname}`); }
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); goLogin(); };

// ---------- theme: auto (follows the device) / dark / light ----------
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('theme', t);
  $('#theme').textContent = { '': 'Auto', dark: 'Dark', light: 'Light' }[t];
  if (lastSample) drawCharts(histData ?? live);
}
$('#theme').onclick = () => applyTheme({ '': 'dark', dark: 'light', light: '' }[document.documentElement.dataset.theme ?? '']);
applyTheme(localStorage.getItem('theme') ?? '');

// ---------- tabs ----------
function showTab(name) {
  for (const x of document.querySelectorAll('nav button')) x.classList.toggle('on', x.dataset.tab === name);
  for (const s of document.querySelectorAll('main section')) s.hidden = s.id !== `tab-${name}`;
  if (name === 'stats') drawCharts(histData ?? live);
  if (name === 'fans') Fans.open();
  if (name === 'processes') Procs.open();
  if (name === 'terminal') Term.open();
  if (name === 'actions') loadActions();
  if (name === 'settings') Settings.open();
}
// Each tab has its own URL (/stats, /fans, ...). go() changes the URL, showTab() shows the section.
const TABS = ['stats', 'processes', 'fans', 'terminal', 'actions', 'settings'];
function tabFromUrl() { const t = location.pathname.slice(1); return TABS.includes(t) ? t : 'stats'; }
function go(name) {
  if (location.pathname !== `/${name}`) history.pushState(null, '', `/${name}`);
  document.title = `${name[0].toUpperCase()}${name.slice(1)} · PC Dashboard`;
  showTab(name);
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => go(b.dataset.tab);
for (const b of document.querySelectorAll('[data-goto]')) b.onclick = () => go(b.dataset.goto);
window.addEventListener('popstate', () => showTab(tabFromUrl())); // back / forward buttons
// Open the page from the URL once every tab script (fans.js, ...) has loaded.
window.addEventListener('DOMContentLoaded', () => go(tabFromUrl()));

// ---------- live connection ----------
function setStatus(cls, text) { const s = $('#status'); s.className = `chip ${cls}`; s.innerHTML = `<span class="dot"></span>${text}`; }
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => setStatus('ok', 'live');
  ws.onclose = () => {
    setStatus('hot', 'offline');
    if (!leaving) setTimeout(connect, 2000);
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'agents') setAgents(m.agents);
    else if (m.type === 'sample' && m.agentId === agentId) onSample(m.sample);
    else if (m.type?.startsWith('terminal.')) Term.onMessage(m);
  };
}
function setAgents(list) {
  agentsInfo = list;
  setTimeout(applyCapabilities); // after agentId is picked below
  const sel = $('#agent');
  sel.innerHTML = list.map((a) => `<option value="${esc(a.id)}">${esc(a.id)}</option>`).join('') || '<option value="">no PC online</option>';
  if (!list.length) setStatus('warm', 'PC offline');
  if (list.some((a) => a.id === agentId)) sel.value = agentId;
  else { agentId = sel.value; live = []; loadHistory(); }
}
$('#agent').onchange = () => { agentId = $('#agent').value; live = []; loadHistory(); applyCapabilities(); };

// A tab whose agent module can't run on this PC gets a dimmed nav button and a notice with the reason
// (+ the command that fixes it, if any). The agent says what it can do in its hello (modules[].available).
function applyCapabilities() {
  const mods = agentsInfo.find((a) => a.id === agentId)?.modules ?? [];
  for (const tab of ['processes', 'fans', 'terminal', 'actions']) {
    const m = mods.find((x) => x.id === tab);
    const off = m && !m.available.ok;
    $(`nav [data-tab="${tab}"]`).classList.toggle('off', !!off);
    const sec = $(`#tab-${tab}`);
    let note = sec.querySelector(':scope > .cap-off');
    if (!off) { note?.remove(); continue; }
    if (!note) { note = document.createElement('p'); note.className = 'warn cap-off'; sec.prepend(note); }
    note.innerHTML = `${esc(m.title)} isn't available on ${esc(agentId)}: ${esc(m.available.reason)}` +
      (m.available.fix ? ` <code>${esc(m.available.fix)}</code>` : '');
  }
}

// ---------- formatting + status levels ----------
const n0 = (v) => (v == null || Number.isNaN(v) ? '–' : Math.round(v));
const n1 = (v) => (v == null || Number.isNaN(v) ? '–' : (Math.round(v * 10) / 10).toFixed(1));
const ghz = (mhz) => (mhz ? (mhz / 1000).toFixed(2) : '–');
// [warm from, hot from] in °C
const LIMITS = { cpu: [70, 85], gpuJunction: [85, 100], gpuEdge: [75, 90], nvme: [60, 70] };
function level(v, [warm, hot]) { return v == null ? 'off' : v >= hot ? 'hot' : v >= warm ? 'warm' : 'cool'; }
const LEVEL_TEXT = { cool: 'Cool', warm: 'Warm', hot: 'Hot', off: 'No data' };
const tempChip = (v, lim) => `<span class="chip ${level(v, lim)}">${n0(v)}°C · ${LEVEL_TEXT[level(v, lim)]}</span>`;
const usageLevel = (p) => (p >= 90 ? 'hot' : p >= 70 ? 'warm' : '');
const bar = (pct, cls = '') => `<div class="bar"><i class="${cls}" style="width:${Math.max(0, Math.min(100, pct ?? 0))}%"></i></div>`;
const kv = (rows) => `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

// ---------- settings: which fans to show + their names (stored in core) ----------
// Names: the user's name (ui.fans / ui.drives in core) or the default the agent found (chip header, drive model).
let fanSettings = { shown: null, labels: {} }; // shown null = every fan that spins + GPU
let driveLabels = {};
const agentLabels = () => agentsInfo.find((a) => a.id === agentId)?.labels ?? { fans: {}, nvme: {} };
const fanHeader = (id) => (id === 'gpu' ? 'Graphics card' : agentLabels().fans[id] ?? id);
const fanLabel = (id) => fanSettings.labels[id] || (id === 'gpu' ? 'GPU fans' : fanHeader(id));
const driveModel = (id) => agentLabels().nvme[id] ?? id;
const driveLabel = (id) => driveLabels[id] || driveModel(id);
const fanMax = {}; // highest rpm seen per fan this session (for the bar)
function loadCoreSettings() {
  return api('/api/settings').then((all) => { for (const c of all.core) coreCfg[c.section.id] = c.values; }).catch(() => {});
}
loadCoreSettings();
api('/api/settings/ui.drives').then((d) => { driveLabels = d?.labels ?? {}; }).catch(() => {});
api('/api/settings/ui.actions').then((a) => { hiddenActions = a?.hidden ?? []; }).catch(() => {});
api('/api/settings/ui.fans').then((s) => { if (s) fanSettings = { shown: s.shown ?? null, labels: s.labels ?? {} }; if (lastSample) renderFans(lastSample); }).catch(() => {});

function shownFans(s) {
  const ids = Object.keys(s.fans ?? {});
  return fanSettings.shown ? ids.filter((id) => fanSettings.shown.includes(id)) : ids.filter((id) => id === 'gpu' || s.fans[id] > 0);
}

function renderFans(s) {
  const fans = s.fans ?? {}, managed = s.fanCtl ?? {};
  $('#fanCards').innerHTML = shownFans(s).map((id) => {
    const rpm = fans[id];
    fanMax[id] = Math.max(fanMax[id] ?? 0, rpm ?? 0, 1500);
    const state = rpm > 0
      ? (managed[id] != null ? `<span class="chip cool">App · ${managed[id]}%</span>` : `<span class="chip ok">Spinning</span>`)
      : `<span class="chip off">${id === 'gpu' ? 'Idle stop' : 'Stopped'}</span>`;
    const hint = rpm > 0 ? '' : id === 'gpu' ? 'Normal: the GPU fans stop when the card is cool.' : 'Nothing plugged in, or the fan is off.';
    return `<div class="item">
      <div class="name">${esc(fanLabel(id))}<small>${esc(fanHeader(id))}${hint ? ` · ${hint}` : ''}</small></div>
      ${bar(((rpm ?? 0) / fanMax[id]) * 100, 'lilac')}
      <span class="num">${n0(rpm)} <small class="dim">rpm</small></span>
      ${state}
    </div>`;
  }).join('') || '<p class="dim">No fans selected. Press Customize.</p>';
}

$('#fanCustom').onclick = () => {
  const box = $('#fanCustomBox');
  if (!box.hidden) { box.hidden = true; return; }
  const s = lastSample ?? { fans: {} };
  const shown = shownFans(s);
  box.innerHTML = `<p class="hint" style="margin:0">Tick the fans to show and give them a name. A fan at 0 rpm is usually an empty header.</p>` +
    Object.keys(s.fans).map((id) => `
      <label>
        <input type="checkbox" data-fan="${id}" ${shown.includes(id) ? 'checked' : ''}>
        <input type="text" data-label="${id}" value="${esc(fanLabel(id))}" maxlength="30">
        <span class="num">${n0(s.fans[id])} rpm</span>
      </label>`).join('') +
    `<div class="row"><button id="fanSave" class="primary small">Save</button><button id="fanReset" class="small">Reset</button></div>`;
  box.hidden = false;
  $('#fanSave').onclick = async () => {
    const next = {
      shown: [...box.querySelectorAll('[data-fan]')].filter((c) => c.checked).map((c) => c.dataset.fan),
      labels: Object.fromEntries([...box.querySelectorAll('[data-label]')].map((i) => [i.dataset.label, i.value.trim()]).filter(([, v]) => v)),
    };
    try { await api('/api/settings/ui.fans', { method: 'PUT', body: JSON.stringify(next) }); fanSettings = next; box.hidden = true; renderFans(s); }
    catch (e) { alert(e.message); }
  };
  $('#fanReset').onclick = async () => {
    await api('/api/settings/ui.fans', { method: 'PUT', body: JSON.stringify({ shown: null, labels: {} }) });
    fanSettings = { shown: null, labels: {} }; box.hidden = true; renderFans(s);
  };
};

// ---------- stats tiles ----------

function onSample(s) {
  lastSample = s;
  live.push(s);
  if (live.length > 60) live.shift();
  if ($('#tab-stats').hidden) return;
  const g = s.gpu ?? {}, m = s.mem ?? {}, nv = s.nvme ?? {};
  const memPct = m.totalGb ? (m.usedGb / m.totalGb) * 100 : 0;
  const vramPct = g.vramTotalGb ? (g.vramUsedGb / g.vramTotalGb) * 100 : 0;
  $('#tiles').innerHTML = [
    `<div class="card tile"><div class="top"><span class="k">Processor</span>${tempChip(s.cpu.temp, LIMITS.cpu)}</div>
      <div class="v">${n0(s.cpu.usage)}<small>% busy</small></div>${bar(s.cpu.usage, usageLevel(s.cpu.usage))}
      ${kv([['Temperature', `${n0(s.cpu.temp)} °C`], ['Fastest core', `${ghz(s.cpu.mhz)} GHz`], ['Power', `${n0(s.cpu.watts)} W`]])}</div>`,
    `<div class="card tile"><div class="top"><span class="k">Graphics</span>${tempChip(g.junction, LIMITS.gpuJunction)}</div>
      <div class="v">${n0(g.usage)}<small>% busy</small></div>${bar(g.usage, usageLevel(g.usage))}
      ${kv([['Hotspot', `${n0(g.junction)} °C`], ['Edge', `${n0(g.edge)} °C`], ['Clock', `${ghz(g.mhz)} GHz`], ['Power', `${n0(g.watts)} W`]])}</div>`,
    `<div class="card tile"><div class="top"><span class="k">Memory</span><span class="chip ${memPct >= 90 ? 'hot' : memPct >= 75 ? 'warm' : 'ok'}">${n0(memPct)}% used</span></div>
      <div class="v">${n1(m.usedGb)}<small>/ ${n0(m.totalGb)} GB</small></div>${bar(memPct, usageLevel(memPct))}
      ${kv([['Free', `${n1(m.totalGb - m.usedGb)} GB`], ['Video memory', `${n1(g.vramUsedGb)} / ${n0(g.vramTotalGb)} GB`]])}
      <div class="barline" style="margin-top:6px"><span>VRAM</span>${bar(vramPct, 'lilac')}<span class="num">${n0(vramPct)}%</span></div></div>`,
    `<div class="card tile"><div class="top"><span class="k">Power draw</span><span class="chip cool">CPU + GPU</span></div>
      <div class="v">${n0((s.cpu.watts ?? 0) + (g.watts ?? 0))}<small>W</small></div>
      <div class="barline"><span>CPU</span>${bar(((s.cpu.watts ?? 0) / 253) * 100)}<span class="num">${n0(s.cpu.watts)} W</span></div>
      <div class="barline"><span>GPU</span>${bar(((g.watts ?? 0) / 340) * 100, 'lilac')}<span class="num">${n0(g.watts)} W</span></div>
      <p class="hint">Chip power only, not the whole PC at the wall.</p></div>`,
    `<div class="card tile"><div class="top"><span class="k">Storage temps</span></div>
      <div class="list" style="margin-top:8px">${Object.entries(nv).map(([k, t]) =>
        `<div class="drive"><span>${esc(driveLabel(k))}<small>${driveLabels[k] ? esc(driveModel(k)) : ''}</small></span>${tempChip(t, LIMITS.nvme)}</div>`).join('')}</div></div>`,
  ].join('');
  renderFans(s);
  if ($('#range').value === '1') drawCharts(live);
}

// ---------- top processes (Stats card) ----------
// The agent gives each process an app name (ComfyUI instead of "python"). name = what we show, prog = program.
const withAppNames = (list) => list.map((p) => ({ ...p, prog: p.name, name: p.app || p.name }));
// "≈ 1 core": CPU % is a share of all threads, so a process maxing one thread shows only a few %.
function coresHint(cpu, ncpu) {
  const cores = (cpu * ncpu) / 100;
  return cores >= 0.5 ? `<small class="dim"> ≈ ${cores < 1.5 ? '1 core' : `${Math.round(cores)} cores`}</small>` : '';
}
// Group processes by app name: CPU and memory summed, count of processes.
function groupProcs(list) {
  const by = new Map();
  for (const p of list) {
    const g = by.get(p.name) ?? { name: p.name, prog: p.prog ?? p.name, cmd: p.cmd, user: p.user, cpu: 0, memMb: 0, count: 0, pids: [], mine: true, protected: false };
    g.cpu += p.cpu; g.memMb += p.memMb; g.count++; g.pids.push(p.pid); g.mine &&= p.mine; g.protected ||= p.protected;
    by.set(p.name, g);
  }
  return [...by.values()].map((g) => ({ ...g, cpu: Math.round(g.cpu * 10) / 10 }));
}
async function refreshTopProcs() {
  if ($('#tab-stats').hidden || !agentId) return;
  try {
    const r = await cmd('processes.list');
    const top = groupProcs(withAppNames(r.processes)).sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb).slice(0, 6);
    $('#topProcs').innerHTML = top.map((p) => `<div class="item">
      <div class="name">${esc(p.name)}<small>${p.count > 1 ? `${p.count} processes · ` : ''}${p.memMb >= 1024 ? `${n1(p.memMb / 1024)} GB` : `${p.memMb} MB`} memory</small></div>
      ${bar(p.cpu, usageLevel(p.cpu))}<span class="num">${n1(p.cpu)}%${coresHint(p.cpu, r.ncpu)}</span></div>`).join('');
  } catch (e) { $('#topProcs').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
setInterval(refreshTopProcs, 3000);

// ---------- charts ----------
const CHARTS = [
  { k: 'CPU busy', unit: '%', get: (s) => s.cpu.usage, max: 100, color: '--sky' },
  { k: 'GPU busy', unit: '%', get: (s) => s.gpu?.usage, max: 100, color: '--lilac' },
  { k: 'CPU temperature', unit: '°C', get: (s) => s.cpu.temp, max: 100, color: '--yellow' },
  { k: 'GPU hotspot', unit: '°C', get: (s) => s.gpu?.junction, max: 110, color: '--red' },
  { k: 'Power (CPU + GPU)', unit: 'W', get: (s) => (s.cpu.watts ?? 0) + (s.gpu?.watts ?? 0), max: null, color: '--blue' },
  { k: 'Memory used', unit: 'GB', get: (s) => s.mem?.usedGb, max: null, color: '--green' },
];
const RANGE_TEXT = { 1: '1 min ago', 15: '15 min ago', 60: '1 h ago', 360: '6 h ago', 1440: '24 h ago' };

function drawCharts(samples) {
  const box = $('#charts');
  if (box.offsetParent === null) return; // hidden
  if (!box.children.length) {
    box.innerHTML = CHARTS.map((c) => `<div class="card chart"><div class="card-h"><h2>${c.k}</h2><span class="cur"></span></div>
      <canvas></canvas><div class="foot"><span class="from"></span><span class="stats"></span><span>now</span></div></div>`).join('');
  }
  const css = getComputedStyle(document.documentElement);
  CHARTS.forEach((c, i) => {
    const el = box.children[i], cv = el.querySelector('canvas');
    const vals = samples.map(c.get).map((v) => (v == null ? null : Number(v)));
    const real = vals.filter((v) => v != null);
    const last = real.at(-1);
    el.querySelector('.cur').textContent = last == null ? '–' : `${n1(last)} ${c.unit}`;
    el.querySelector('.from').textContent = RANGE_TEXT[$('#range').value];
    el.querySelector('.stats').textContent = real.length
      ? `min ${n0(Math.min(...real))} · avg ${n0(real.reduce((a, b) => a + b, 0) / real.length)} · max ${n0(Math.max(...real))} ${c.unit}` : '';
    const dpr = devicePixelRatio, w = cv.clientWidth, h = cv.clientHeight;
    cv.width = w * dpr; cv.height = h * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    const max = c.max ?? Math.max(1, ...real) * 1.2;
    // grid + y labels
    ctx.strokeStyle = css.getPropertyValue('--card2'); ctx.lineWidth = 1;
    ctx.fillStyle = css.getPropertyValue('--muted'); ctx.font = '10px "JetBrains Mono", monospace';
    for (const f of [0.5, 1]) {
      const y = h - f * (h - 4);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      ctx.fillText(`${Math.round(max * f)}${c.unit}`, 2, y + 11);
    }
    if (!real.length) return;
    const color = css.getPropertyValue(c.color);
    const pts = vals.map((v, j) => (v == null ? null : [(j / Math.max(1, vals.length - 1)) * w, h - (v / max) * (h - 4)]));
    // filled area + thick line
    ctx.beginPath();
    let started = false;
    for (const p of pts) { if (!p) continue; started ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); started = true; }
    ctx.lineWidth = 2.5; ctx.strokeStyle = color; ctx.lineJoin = 'round'; ctx.stroke();
    const firstX = pts.find(Boolean)[0], lastX = pts.findLast(Boolean)[0];
    ctx.lineTo(lastX, h); ctx.lineTo(firstX, h); ctx.closePath();
    ctx.globalAlpha = 0.18; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
  });
}
async function loadHistory() {
  const minutes = Number($('#range').value);
  if (minutes === 1 || !agentId) { histData = null; drawCharts(live); return; }
  histData = await api(`/api/history?agent=${encodeURIComponent(agentId)}&minutes=${minutes}`);
  drawCharts(histData);
}
$('#range').onchange = loadHistory;
setInterval(() => { if ($('#range').value !== '1' && !$('#tab-stats').hidden) loadHistory(); }, 30_000);

// chart layout: list (one per row) or grid, remembered per device
function setView(v) {
  localStorage.setItem('statsView', v);
  $('#charts').className = v === 'grid' ? 'grid' : '';
  for (const b of document.querySelectorAll('#view button')) b.classList.toggle('on', b.dataset.view === v);
  drawCharts(histData ?? live);
}
for (const b of document.querySelectorAll('#view button')) b.onclick = () => setView(b.dataset.view);
addEventListener('resize', () => drawCharts(histData ?? live));

// ---------- actions ----------
async function loadActions() {
  if (!agentId) return;
  const list = await cmd('actions.list');
  $('#actions').innerHTML = '';
  for (const a of list.filter((x) => !hiddenActions.includes(x.name))) {
    const b = document.createElement('button');
    b.textContent = a.label;
    if (a.confirm) b.className = 'danger';
    b.onclick = async () => {
      if (a.confirm && !confirm(`${a.label}?`)) return;
      $('#actionOut').textContent = '…';
      try { $('#actionOut').textContent = `${a.label}: ${(await cmd('actions.run', { name: a.name })) || 'done'}`; }
      catch (e) { $('#actionOut').textContent = `${a.label} failed: ${e.message}`; }
    };
    $('#actions').append(b);
  }
}

// ---------- start (the server only serves this page when logged in) ----------
setView(localStorage.getItem('statsView') ?? 'list');
connect();
setTimeout(refreshTopProcs, 1500);
