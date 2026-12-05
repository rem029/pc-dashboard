// Our own confirm dialog (replaces window.confirm): `if (!(await ask({ title, ok }))) return;`
// Built on <dialog>.showModal(): focus stays inside, Esc cancels, the page behind keeps updating.
// Dangerous choices focus Cancel first, so a stray Enter never reboots or kills anything.
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';

export type Ask = {
  title: string;
  body?: ReactNode;      // what will happen, in plain words
  ok: string;            // the verb on the button: "Reboot bazzite-desktop", "End steam"
  danger?: boolean;      // red button, Cancel focused
  cancel?: string;
};

type Open = { opts: Ask; resolve: (yes: boolean) => void };
let open: Open | null = null;
const subs = new Set<() => void>();
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const changed = () => { for (const fn of subs) fn(); };

export function ask(opts: Ask): Promise<boolean> {
  open?.resolve(false); // only one at a time: a new question cancels the old one
  return new Promise((resolve) => { open = { opts, resolve }; changed(); });
}
function answer(yes: boolean) {
  const o = open;
  open = null;
  changed();
  o?.resolve(yes);
}

// Mount once (main.tsx).
export function Dialogs() {
  const cur = useSyncExternalStore(subscribe, () => open);
  const ref = useRef<HTMLDialogElement>(null);
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const okBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (cur && !d.open) d.showModal();
    if (!cur && d.open) d.close();
    if (cur) (cur.opts.danger ? cancelBtn : okBtn).current?.focus();
  }, [cur]);

  const o = cur?.opts;
  return (
    <dialog ref={ref} className="ask" aria-labelledby="ask-title"
      onCancel={(e) => { e.preventDefault(); answer(false); }}
      onClick={(e) => { if (e.target === ref.current) answer(false); }}>
      {o && (
        <div className="ask-box">
          <h2 id="ask-title">{o.title}</h2>
          {o.body && <div className="ask-body">{o.body}</div>}
          <div className="ask-btns">
            <button ref={cancelBtn} type="button" onClick={() => answer(false)}>{o.cancel ?? 'Cancel'}</button>
            <button ref={okBtn} type="button" className={o.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>{o.ok}</button>
          </div>
        </div>
      )}
    </dialog>
  );
}
