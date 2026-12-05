// Processes tab: a small task manager. Refreshes every 2 s while visible.
// "By app" groups processes with the same name (e.g. all chrome processes) and sums CPU + memory.
const Procs = (() => {
  let timer = null;
  let data = null;
  let mode = localStorage.getItem('procMode') ?? 'group';
  let sort = { key: 'cpu', desc: true };
  const mb = (v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`);

  function open() {
    refresh();
    clearInterval(timer);
    timer = setInterval(() => { if ($('#tab-processes').hidden) clearInterval(timer); else refresh(); }, (coreCfg.processes?.refreshSec ?? 2) * 1000);
  }

  async function refresh() {
    if (!agentId) return;
    try { data = await cmd('processes.list'); render(); }
    catch (e) { $('#procInfo').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  }

  function rows() {
    const q = $('#procSearch').value.trim().toLowerCase();
    let list = withAppNames(data.processes);
    if ($('#procMine').checked) list = list.filter((p) => p.mine);
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) || p.prog.toLowerCase().includes(q) || p.cmd.toLowerCase().includes(q) || String(p.pid) === q);
    if (mode === 'group') list = groupProcs(list);
    if (list.length && !(sort.key in list[0])) sort = { key: 'cpu', desc: true };
    const k = sort.key, dir = sort.desc ? -1 : 1;
    return list.sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * dir);
  }

  function render() {
    for (const b of document.querySelectorAll('#procMode button')) b.classList.toggle('on', b.dataset.mode === mode);
    const list = rows();
    const totalCpu = data.processes.reduce((a, p) => a + p.cpu, 0);
    const totalMem = data.processes.reduce((a, p) => a + p.memMb, 0);
    $('#procInfo').textContent = `${data.processes.length} processes · ${totalCpu.toFixed(1)}% CPU · ${mb(totalMem)} memory in use. ` +
      `CPU % is a share of all ${data.ncpu} threads, like Windows Task Manager: one thread at full speed = ${(100 / data.ncpu).toFixed(1)}%.`;
    const th = (key, label, cls = '') => `<th data-sort="${key}" class="${cls} ${sort.key === key ? 'sorted' : ''}">${label}${sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}</th>`;
    $('#procTable').innerHTML = `<thead><tr>
        ${th('name', mode === 'group' ? 'App' : 'Process')}
        ${th('cpu', 'CPU', 'num')}${th('memMb', 'Memory', 'num')}
        ${mode === 'group' ? th('count', 'Count', 'num') : th('pid', 'PID', 'num')}
        ${th('user', 'User', 'hide-sm')}<th></th>
      </tr></thead><tbody>` +
      list.slice(0, 200).map((p) => `<tr>
        <td><span class="name">${esc(p.name)}</span><small title="${esc(p.cmd)}">${p.prog !== p.name ? `${esc(p.prog)} · ` : ''}${esc(p.cmd)}</small></td>
        <td class="num">${bar(p.cpu * 2, usageLevel(p.cpu))}${p.cpu.toFixed(1)}%${coresHint(p.cpu, data.ncpu)}</td>
        <td class="num">${mb(p.memMb)}</td>
        <td class="num">${mode === 'group' ? p.count : p.pid}</td>
        <td class="hide-sm dim">${esc(p.user)}</td>
        <td>${p.protected ? '<span class="badge" title="Part of the desktop or this app">System</span>' : p.mine ? `<button class="small danger" data-end="${mode === 'group' ? p.pids.join(',') : p.pid}" data-name="${esc(p.name)}">End</button>` : ''}</td>
      </tr>`).join('') + '</tbody>';
    for (const h of document.querySelectorAll('#procTable th[data-sort]')) {
      h.onclick = () => {
        const key = h.dataset.sort;
        sort = { key, desc: sort.key === key ? !sort.desc : key !== 'name' && key !== 'user' };
        render();
      };
    }
    for (const b of document.querySelectorAll('#procTable [data-end]')) b.onclick = () => end(b.dataset.end.split(',').map(Number), b.dataset.name);
  }

  async function end(pids, name) {
    if (!confirm(`End ${name}${pids.length > 1 ? ` (${pids.length} processes)` : ''}? Unsaved work in it is lost.`)) return;
    const errors = [];
    for (const pid of pids) { try { await cmd('processes.end', { pid }); } catch (e) { errors.push(e.message); } }
    if (errors.length) alert(errors.join('\n'));
    setTimeout(refresh, 500);
  }

  for (const b of document.querySelectorAll('#procMode button')) {
    b.onclick = () => { mode = b.dataset.mode; localStorage.setItem('procMode', mode); if (data) render(); };
  }
  $('#procSearch').oninput = () => data && render();
  $('#procMine').onchange = () => data && render();

  return { open };
})();
