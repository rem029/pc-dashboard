// Typed but not saved: a form says so with useUnsaved(), and everything that would throw it away asks okToLeave() first
// (App.tsx: tabs, browser back, PC picker, log out). Closing or reloading the browser tab shows the browser's own question.
import { useEffect } from 'react';
import { ask } from './dialog.tsx';

let lost = ''; // what would be lost, in plain words; '' = nothing

export function useUnsaved(text: string) {
  useEffect(() => {
    if (!text) return;
    lost = text;
    const warn = (e: BeforeUnloadEvent) => { if (lost) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => { lost = ''; removeEventListener('beforeunload', warn); };
  }, [text]);
}

export async function okToLeave(): Promise<boolean> {
  if (!lost) return true;
  const yes = await ask({ title: 'Leave without saving?', body: lost, ok: 'Leave', cancel: 'Stay', danger: true });
  if (yes) lost = '';
  return yes;
}
