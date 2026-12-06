// Clipboard row of the remote page (text only). The PC's helper sends what the PC copies ({t:'clip'});
// browsers only let a page touch the device clipboard inside a tap, so both directions are buttons:
// - "Copy to this device": the PC's last copied text -> this device's clipboard.
// - "Paste from this device": this device's clipboard -> the PC's clipboard, then Ctrl+V on the PC.
import { useState } from 'react';
import { Err } from '../ui.tsx';
import { keysym } from './remoteInput.ts';

type Send = (m: object) => void;
export type PcClip = { text?: string; cut?: boolean; secret?: boolean; missing?: { reason: string; fix: string } } | null;

const keepFocus = (e: React.MouseEvent | React.PointerEvent) => e.preventDefault(); // phone keyboard stays open

// Ctrl+V on the PC (a terminal needs Ctrl+Shift+V: use the key bar for that).
export function pasteOnPc(send: Send, text: string) {
  send({ t: 'clip-set', text });
  const ctrl = keysym('Control') as number, v = keysym('v') as number;
  send({ t: 'key', sym: ctrl, down: true });
  send({ t: 'key', sym: v, down: true });
  send({ t: 'key', sym: v, down: false });
  send({ t: 'key', sym: ctrl, down: false });
}

// Fallback for browsers without navigator.clipboard.writeText (or when it is refused).
function copyOld(text: string) {
  const box = document.createElement('textarea');
  box.value = text;
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  return ok;
}

export function RemoteClipboard({ send, pc }: { send: Send; pc: PcClip }) {
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  function flash(msg: string) {
    setError('');
    setDone(msg);
    setTimeout(() => setDone(''), 2000);
  }

  async function copyHere() {
    const text = pc?.text ?? '';
    try {
      await navigator.clipboard.writeText(text);
      flash('Copied ✓');
    } catch {
      if (copyOld(text)) flash('Copied ✓');
      else setError('This browser did not allow copying. Press and hold the text above to copy it by hand.');
    }
  }

  async function pasteThere() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return setError('The clipboard of this device is empty (or holds no text).');
      pasteOnPc(send, text);
      flash('Pasted ✓');
    } catch {
      setError('This browser did not allow reading the clipboard (allow it when asked, or paste into the text box below and press Paste on PC).');
    }
  }

  if (pc?.missing) return <Err msg={pc.missing.reason} fix={pc.missing.fix} />;
  const preview = pc?.secret ? 'A password (from a password manager): not shared.' : pc?.text ? pc.text : 'Nothing copied on the PC yet.';
  return (
    <div className="remote-clip">
      <div className="row">
        <span className="muted">PC clipboard:</span>
        <span className={`clip-text ${pc?.text ? '' : 'muted'}`} title={pc?.text}>{preview}</span>
      </div>
      {pc?.cut && <p className="muted">Long text: only the first 60,000 characters came over.</p>}
      <div className="row">
        <button className="small" onMouseDown={keepFocus} onPointerDown={keepFocus} onClick={copyHere} disabled={!pc?.text}>Copy to this device</button>
        <button className="small" onMouseDown={keepFocus} onPointerDown={keepFocus} onClick={pasteThere}>Paste from this device</button>
        {done && <span className="chip ok">{done}</span>}
      </div>
      <Err msg={error} />
    </div>
  );
}
