// Key bar under the remote picture: keys a phone keyboard doesn't have.
// - Ctrl / Alt / Shift / Super are "sticky", like Shift on a phone keyboard. Tap once = held down on the PC
//   for the next key or click only (from this bar, the phone keyboard or the picture; Remote.tsx lets go).
//   Tap again = locked (🔒): stays down for any number of keys (Shift + arrows to select, Ctrl + scroll to
//   zoom). Tap a third time = off. Several can be on at once (Ctrl + Shift + →).
// - Other keys are sent as taps; holding one repeats the tap (like a real key) until the finger lets go.
// - Scroll ▲ / ▼: the mouse wheel where the pointer is; hold to keep scrolling.
// - Alt+Tab keeps Alt held for a moment: tap again to go further through the windows.
// - Buttons don't take the focus, so the phone keyboard stays open while using them.
import { useEffect, useRef, useState } from 'react';
import { keysym, sendText, tapKey } from './remoteInput.ts';
import { pasteOnPc } from './RemoteClipboard.tsx';

type Send = (m: object) => void;
const k = (name: string) => keysym(name) as number;
export const MODIFIERS: [string, number][] = [['Ctrl', k('Control')], ['Alt', k('Alt')], ['Shift', k('Shift')], ['Super', k('Meta')]];
export const MODIFIER_SYMS = new Set(MODIFIERS.map(([, s]) => s));
const MAIN: [string, string][] = [['Esc', 'Escape'], ['Tab', 'Tab'], ['⌫', 'Backspace'], ['Enter', 'Enter'], ['←', 'ArrowLeft'], ['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['→', 'ArrowRight']];
const MORE: [string, string][] = [
  ['Home', 'Home'], ['End', 'End'], ['PgUp', 'PageUp'], ['PgDn', 'PageDown'], ['Del', 'Delete'], ['Ins', 'Insert'], ['PrtSc', 'PrintScreen'],
  ...Array.from({ length: 12 }, (_, i): [string, string] => [`F${i + 1}`, `F${i + 1}`]),
];
const COMBOS: [string, string[]][] = [['Alt+F4', ['Alt', 'F4']], ['Ctrl+C', ['Control', 'c']], ['Ctrl+V', ['Control', 'v']], ['Ctrl+Z', ['Control', 'z']], ['Ctrl+A', ['Control', 'a']]];
const ALT_TAB_HOLD_MS = 1500;

// Keep the focus where it is (the phone keyboard's hidden box) when a bar button is pressed.
const keepFocus = (e: React.MouseEvent | React.PointerEvent) => e.preventDefault();

// A key: one tap on press; held longer = repeated taps (like a real key) until the finger lets go.
// Taps, not down/up: a release lost on Wi-Fi can't leave the key down on the PC.
const REPEAT_DELAY_MS = 450, REPEAT_EVERY_MS = 50;
const SCROLL_STEPS = 2; // wheel notches per Scroll press / repeat
const SCROLL_EVERY_MS = 90;
function Key({ label, act, every = REPEAT_EVERY_MS }: { label: string; act: () => void; every?: number }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) { clearTimeout(timer.current); clearInterval(timer.current); timer.current = null; } };
  useEffect(() => stop, []);
  function press(e: React.PointerEvent) {
    keepFocus(e);
    stop();
    act();
    timer.current = setTimeout(() => { timer.current = setInterval(act, every); }, REPEAT_DELAY_MS);
  }
  return (
    <button className="small" onMouseDown={keepFocus} onPointerDown={press}
      onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}>{label}</button>
  );
}

function Btn({ label, on, active }: { label: string; on: () => void; active?: boolean }) {
  return <button className={`small ${active ? 'primary' : ''}`} onMouseDown={keepFocus} onPointerDown={keepFocus} onClick={on} aria-pressed={active}>{label}</button>;
}

type Props = { send: Send; sticky: number[]; locked: number[]; toggleSticky: (sym: number) => void };
export function RemoteKeys({ send, sticky, locked, toggleSticky }: Props) {
  const [more, setMore] = useState(false);
  const [text, setText] = useState('');
  const altTab = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Let go of Alt if the page closes during an Alt+Tab.
  useEffect(() => () => { if (altTab.current) { clearTimeout(altTab.current); send({ t: 'key', sym: k('Alt'), down: false }); } }, []);

  function combo(keys: string[]) {
    send({ t: 'combo', syms: keys.map(k) }); // one message: pressed and released together on the PC
  }

  function altTabTap() {
    if (altTab.current) clearTimeout(altTab.current);
    else send({ t: 'key', sym: k('Alt'), down: true });
    tapKey(send, k('Tab'));
    altTab.current = setTimeout(() => { altTab.current = null; send({ t: 'key', sym: k('Alt'), down: false }); }, ALT_TAB_HOLD_MS);
  }

  function click(b: string) {
    send({ t: 'btn', b, down: true });
    send({ t: 'btn', b, down: false });
  }

  // Paste = through the PC clipboard, in one go (best for long text). Type = key by key (works where
  // pasting is blocked, e.g. some login screens and games).
  function fromTextBox(paste: boolean) {
    if (paste) pasteOnPc(send, text);
    else sendText(send, text);
    setText('');
  }

  return (
    <div className="remote-keybar">
      <div className="keyrow">
        <Key label="Scroll ▲" every={SCROLL_EVERY_MS} act={() => send({ t: 'wheel', v: -SCROLL_STEPS, h: 0 })} />
        <Key label="Scroll ▼" every={SCROLL_EVERY_MS} act={() => send({ t: 'wheel', v: SCROLL_STEPS, h: 0 })} />
        <span className="sep" />
        {MODIFIERS.map(([label, sym]) => (
          <Btn key={label} label={locked.includes(sym) ? `${label} 🔒` : label} active={sticky.includes(sym) || locked.includes(sym)} on={() => toggleSticky(sym)} />
        ))}
        <span className="sep" />
        {MAIN.map(([label, name]) => <Key key={name} label={label} act={() => tapKey(send, k(name))} />)}
        <span className="sep" />
        <Btn label="Alt+Tab" on={altTabTap} />
        {COMBOS.map(([label, keys]) => <Btn key={label} label={label} on={() => combo(keys)} />)}
        <span className="sep" />
        <Btn label="Right click" on={() => click('right')} />
        <Btn label="Middle click" on={() => click('middle')} />
        <Btn label={more ? 'Less' : 'More keys'} active={more} on={() => setMore(!more)} />
      </div>
      {more && <div className="keyrow">{MORE.map(([label, name]) => <Key key={name} label={label} act={() => tapKey(send, k(name))} />)}</div>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); fromTextBox(true); }}>
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to type on the PC (paste works)"
          aria-label="Text to type on the PC" autoCapitalize="off" autoComplete="off" spellCheck={false} />
        <button className="small" type="submit" disabled={!text}>Paste on PC</button>
        <button className="small" type="button" disabled={!text} onClick={() => fromTextBox(false)}>Type</button>
      </form>
    </div>
  );
}
