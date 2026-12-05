// Processes page: a small task manager. Refreshes every N s (Settings → Processes) while open.
// "By app" groups processes with the same app name (e.g. all chrome processes) and sums CPU + memory.
import { useEffect, useState } from 'react';
import type { ProcessList } from '../../../shared/commands.ts';
import { cmd, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { mb, usageLevel } from '../format.ts';
import { Bar, Seg } from '../ui.tsx';
import { ask } from '../dialog.tsx';
import { coresHint, groupProcs, withAppNames, type Group, type Row } from './procs.ts';

type Mode = 'group' | 'flat';
type SortKey = 'name' | 'cpu' | 'memMb' | 'count' | 'pid' | 'user';

export function Processes() {
  const { agentId, coreCfg } = useApp();
  const [data, setData] = useState<ProcessList | null>(null);
  const [err, setErr] = useState('');
  const [mode, setModeState] = useState<Mode>((localStorage.getItem('procMode') as Mode) ?? 'group');
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [endErr, setEndErr] = useState<Record<string, string>>({}); // row key -> why End failed
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'cpu', desc: true });
  const refreshSec = Number(coreCfg.processes?.refreshSec ?? 2);

  const refresh = async () => {
    if (!agentId) return;
    try { setData(await cmd(agentId, 'processes.list')); setErr(''); } catch (e) { setErr(errorText(e)); }
  };
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, refreshSec * 1000);
    return () => clearInterval(t);
  }, [agentId, refreshSec]);

  const setMode = (m: Mode) => { localStorage.setItem('procMode', m); setModeState(m); };

  async function end(key: string, pids: number[], name: string) {
    const many = pids.length > 1 ? ` (${pids.length} processes)` : '';
    if (!(await ask({ title: `End ${name}${many}?`, body: 'Unsaved work in it is lost.', ok: `End ${name}`, danger: true }))) return;
    const errors: string[] = [];
    for (const pid of pids) { try { await cmd(agentId, 'processes.end', { pid }); } catch (e) { errors.push(errorText(e)); } }
    setEndErr((m) => { const n = { ...m }; if (errors.length) n[key] = [...new Set(errors)].join(' · '); else delete n[key]; return n; });
    setTimeout(refresh, 500);
  }

  // filter, group, sort
  let rows: (Row | Group)[] = [];
  if (data) {
    const needle = q.trim().toLowerCase();
    let list = withAppNames(data.processes);
    if (mine) list = list.filter((p) => p.mine);
    if (needle) list = list.filter((p) => p.name.toLowerCase().includes(needle) || p.prog.toLowerCase().includes(needle) || p.cmd.toLowerCase().includes(needle) || String(p.pid) === needle);
    rows = mode === 'group' ? groupProcs(list) : list;
    const key = (mode === 'group' && sort.key === 'pid') || (mode === 'flat' && sort.key === 'count') ? 'cpu' : sort.key;
    const dir = sort.desc ? -1 : 1;
    rows.sort((a, b) => {
      const x = (a as Record<string, unknown>)[key], y = (b as Record<string, unknown>)[key];
      return (typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)) * dir;
    });
  }

  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`${cls} ${sort.key === key ? 'sorted' : ''}`} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}
      onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key !== 'name' && key !== 'user' })}>
      {label}{sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
    </th>
  );

  return (
    <section>
      <div className="row">
        <input type="search" placeholder="Search name or command" style={{ flex: 1, minWidth: 180 }} value={q} onChange={(e) => setQ(e.target.value)} />
        <Seg value={mode} options={[['group', 'By app'], ['flat', 'Every process']]} onChange={setMode} />
        <label className="row" style={{ margin: 0 }}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Mine only</label>
      </div>
      <p className="dim">
        {err ? <span className="err">{err}</span> : data && <>
          {data.processes.length} processes · {data.processes.reduce((a, p) => a + p.cpu, 0).toFixed(1)}% CPU · {mb(data.processes.reduce((a, p) => a + p.memMb, 0))} memory in use.
          {' '}CPU % is a share of all {data.ncpu} threads, like Windows Task Manager: one thread at full speed = {(100 / data.ncpu).toFixed(1)}%.
        </>}
      </p>
      <div className="card table-wrap">
        <table className="procs">
          <thead><tr>
            {th('name', mode === 'group' ? 'App' : 'Process')}
            {th('cpu', 'CPU', 'num')}{th('memMb', 'Memory', 'num')}
            {mode === 'group' ? th('count', 'Count', 'num') : th('pid', 'PID', 'num')}
            {th('user', 'User', 'hide-sm')}<th />
          </tr></thead>
          <tbody>
            {data && rows.slice(0, 200).map((p) => {
              const g = 'count' in p ? p : null;
              const pids = g ? g.pids : [(p as Row).pid];
              const key = g ? g.name : String((p as Row).pid);
              return (
                <tr key={key}>
                  <td className="p-name"><span className="name">{p.name}</span><small title={p.cmd}>{p.prog !== p.name && `${p.prog} · `}{p.cmd}</small>
                    {endErr[key] && <span className="err">Couldn't end it: {endErr[key]}</span>}</td>
                  <td className="num p-cpu"><Bar pct={p.cpu * 2} cls={usageLevel(p.cpu)} />{p.cpu.toFixed(1)}%{coresHint(p.cpu, data.ncpu)}</td>
                  <td className="num p-mem">{mb(p.memMb)}</td>
                  <td className="num p-id"><span className="sm-only dim">{g ? '×' : 'PID '}</span>{g ? g.count : (p as Row).pid}</td>
                  <td className="hide-sm dim">{p.user}</td>
                  <td className="p-end">{p.protected ? <span className="badge" title="Part of the desktop or this app">System</span>
                    : p.mine ? <button className="small danger" onClick={() => end(key, pids, p.name)}>End</button> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
