// Actions page: quick buttons the agent offers (volume, lock, sleep, ...). Hidden ones: Settings → Actions.
// The agent says which ones need a confirm and, for destructive ones, what is lost (warn).
import { useEffect, useState } from 'react';
import type { ActionInfo } from '../../../shared/commands.ts';
import { cmd, errorText } from '../api.ts';
import { useApp } from '../state.tsx';
import { ask } from '../dialog.tsx';
import { Err } from '../ui.tsx';

export function Actions() {
  const { agentId, hiddenActions } = useApp();
  const [list, setList] = useState<ActionInfo[]>([]);
  const [listErr, setListErr] = useState('');
  const [out, setOut] = useState<{ text: string; failed: boolean } | null>(null);

  useEffect(() => {
    if (!agentId) return;
    cmd(agentId, 'actions.list').then((l) => { setList(l); setListErr(''); }).catch((e) => setListErr(errorText(e)));
  }, [agentId]);

  async function run(a: ActionInfo) {
    if (a.confirm && !(await ask({
      title: `${a.label}: ${agentId}`,
      body: a.warn ?? undefined,
      ok: a.label,
      danger: !!a.warn,
    }))) return;
    setOut({ text: `${a.label}…`, failed: false });
    try { setOut({ text: `${a.label}: ${(await cmd(agentId, 'actions.run', { name: a.name })) || 'done'}`, failed: false }); }
    catch (e) { setOut({ text: `${a.label} failed: ${errorText(e)}`, failed: true }); }
  }

  return (
    <section>
      <Err msg={listErr} />
      <div className="grid">
        {list.filter((a) => !hiddenActions.includes(a.name)).map((a) => (
          <button key={a.name} className={a.warn ? 'danger' : ''} onClick={() => run(a)}>{a.label}</button>
        ))}
      </div>
      <p className={`result ${out?.failed ? 'err' : ''}`} role="status" aria-live="polite">{out?.text}</p>
    </section>
  );
}
