// Typed but not saved: a form says so with useUnsaved(), and everything that would throw it away asks okToLeave() first
// (App.tsx: tabs, browser back, PC picker, log out). Closing or reloading the browser tab shows the browser's own question.
import { createContext, useContext, useEffect, type Dispatch, type SetStateAction } from 'react';
import { ask } from './dialog.tsx';

const lost = new Set<string>(); // what would be lost, in plain words, one per form

// Set by a Settings card (Fold in ui.tsx) to know how many forms inside it have unsaved changes.
export const UnsavedCount = createContext<Dispatch<SetStateAction<number>> | null>(null);

export function useUnsaved(text: string) {
  const count = useContext(UnsavedCount);
  useEffect(() => {
    if (!text) return;
    lost.add(text);
    count?.((n) => n + 1);
    const warn = (e: BeforeUnloadEvent) => { if (lost.size) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => { lost.delete(text); count?.((n) => n - 1); removeEventListener('beforeunload', warn); };
  }, [text, count]);
}

export async function okToLeave(): Promise<boolean> {
  if (!lost.size) return true;
  const yes = await ask({ title: 'Leave without saving?', body: [...lost].join(' '), ok: 'Leave', cancel: 'Stay', danger: true });
  if (yes) lost.clear();
  return yes;
}
