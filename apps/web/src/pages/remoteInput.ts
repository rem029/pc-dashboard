// Remote control input: turns mouse, touch and keyboard events on the video into small JSON messages for
// the PC's helper (sent over the WebRTC data channel "input"; format documented in helper.py, class Input).
//
// Mouse (computer): the pointer follows the mouse, buttons and wheel as usual.
// Touch, "touchpad" mode: drag one finger = move the pointer, tap = click, tap then tap-and-hold-drag = drag
//   (a quick second tap = double click), two-finger tap = right click, two-finger drag = scroll.
// Touch, "direct" mode: the pointer goes where the finger is and follows it, tap = click there,
//   hold still = right click (the phone vibrates), tap then hold-and-drag = drag, two fingers as above.
export type TouchMode = 'touchpad' | 'direct';
type Send = (m: object) => void;

const TAP_MS = 250; // a touch shorter than this that barely moved = a tap
const MOVE_PX = 10; // more than this = a drag, not a tap
const SCROLL_PX = 30; // two-finger drag distance per scroll step
const SPEED = 1.6; // touchpad: pointer moves this much faster than the finger
const HOLD_MS = 550; // one finger held still this long = right click

// Where the picture really is inside the <video> (object-fit: contain adds bars).
function picture(v: HTMLVideoElement) {
  const r = v.getBoundingClientRect();
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  const k = Math.min(r.width / vw, r.height / vh);
  const w = vw * k, h = vh * k;
  return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, w, h };
}

// screenW = the PC screen's width in its own pixels (touchpad speed follows the zoom of the picture).
export function attachInput(el: HTMLElement, video: HTMLVideoElement, send: Send, opts: { mode: () => TouchMode; screenW: () => number }) {
  const abs = (e: { clientX: number; clientY: number }) => {
    const p = picture(video);
    send({ t: 'abs', x: (e.clientX - p.left) / p.w, y: (e.clientY - p.top) / p.h });
  };
  const click = (b: string) => { send({ t: 'btn', b, down: true }); send({ t: 'btn', b, down: false }); };

  // ---- touch state ----
  const touches = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0, at: 0 };
  let moved = false; // this gesture moved past MOVE_PX
  let fingers = 0; // most fingers seen in this gesture
  let holding = false; // left button held (drag)
  let lastTap = 0;
  let scrollAcc = { x: 0, y: 0 };
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let held = false; // this gesture became a right click (long press)
  const stopHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };

  function centre() {
    let x = 0, y = 0;
    touches.forEach((t) => { x += t.x; y += t.y; });
    return { x: x / touches.size, y: y / touches.size };
  }

  function down(e: PointerEvent) {
    if (e.pointerType === 'mouse') {
      abs(e);
      send({ t: 'btn', b: ['left', 'middle', 'right'][e.button] ?? 'left', down: true });
      el.setPointerCapture(e.pointerId);
      return;
    }
    e.preventDefault();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 1) { // a new gesture
      start = { x: e.clientX, y: e.clientY, at: performance.now() };
      moved = false;
      fingers = 1;
      scrollAcc = { x: 0, y: 0 };
      held = false;
      if (opts.mode() === 'direct') abs(e);
      if (start.at - lastTap < TAP_MS * 1.5) { holding = true; send({ t: 'btn', b: 'left', down: true }); } // tap, then hold = drag
      else if (opts.mode() === 'direct') holdTimer = setTimeout(() => { // still, no second finger: right click
        holdTimer = null;
        held = true;
        click('right');
        navigator.vibrate?.(30);
      }, HOLD_MS);
    } else {
      stopHold();
      fingers = Math.max(fingers, touches.size);
      if (holding) { holding = false; send({ t: 'btn', b: 'left', down: false }); }
    }
  }

  function move(e: PointerEvent) {
    if (e.pointerType === 'mouse') return abs(e);
    const prev = touches.get(e.pointerId);
    if (!prev) return;
    e.preventDefault();
    const c0 = centre();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_PX) { moved = true; stopHold(); }
    if (touches.size >= 2) { // scroll by the fingers' middle point
      const c1 = centre();
      scrollAcc.x += c0.x - c1.x;
      scrollAcc.y += c0.y - c1.y; // fingers up = content moves up = scroll down
      const v = Math.trunc(scrollAcc.y / SCROLL_PX), h = Math.trunc(scrollAcc.x / SCROLL_PX);
      if (v || h) { send({ t: 'wheel', v, h }); scrollAcc.y -= v * SCROLL_PX; scrollAcc.x -= h * SCROLL_PX; }
      return;
    }
    if (fingers > 1 || held) return; // one finger left after a two-finger gesture / after a right click: ignore
    if (opts.mode() === 'direct') {
      if (moved) abs(e); // the pointer follows the finger (button only down in a tap-then-drag)
    } else {
      const k = (opts.screenW() / picture(video).w || 1) * SPEED;
      send({ t: 'rel', dx: (e.clientX - prev.x) * k, dy: (e.clientY - prev.y) * k });
    }
  }

  function up(e: PointerEvent) {
    if (e.pointerType === 'mouse') {
      send({ t: 'btn', b: ['left', 'middle', 'right'][e.button] ?? 'left', down: false });
      return;
    }
    if (!touches.delete(e.pointerId)) return;
    e.preventDefault();
    if (touches.size > 0) return; // wait for the last finger
    stopHold();
    if (held) return; // already right-clicked
    const quick = performance.now() - start.at < TAP_MS * 2;
    if (holding) { holding = false; send({ t: 'btn', b: 'left', down: false }); lastTap = 0; return; }
    if (moved || !quick) return;
    if (fingers >= 2) click('right');
    else { click('left'); lastTap = performance.now(); }
  }

  function cancel(e: PointerEvent) {
    touches.delete(e.pointerId);
    stopHold();
    if (touches.size === 0 && holding) { holding = false; send({ t: 'btn', b: 'left', down: false }); }
  }

  let wheelAcc = 0;
  function wheel(e: WheelEvent) {
    e.preventDefault();
    wheelAcc += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; // lines -> pixels
    const v = Math.trunc(wheelAcc / 100); // one notch = ~100 px in most browsers
    if (v) { send({ t: 'wheel', v, h: 0 }); wheelAcc -= v * 100; }
  }

  const noMenu = (e: Event) => e.preventDefault();
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('contextmenu', noMenu);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', cancel);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('contextmenu', noMenu);
    send({ t: 'release' });
  };
}

// ---- keyboard ----
// KeyboardEvent.key -> X keysym (what the portal wants). Letters and symbols: Latin-1 = the code point,
// other characters = 0x01000000 + code point.
const SPECIAL: Record<string, number> = {
  Enter: 0xff0d, Backspace: 0xff08, Tab: 0xff09, Escape: 0xff1b, Delete: 0xffff, Insert: 0xff63,
  Home: 0xff50, End: 0xff57, PageUp: 0xff55, PageDown: 0xff56,
  ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54,
  Shift: 0xffe1, Control: 0xffe3, Alt: 0xffe9, Meta: 0xffeb, CapsLock: 0xffe5,
  PrintScreen: 0xff61, ContextMenu: 0xff67, Pause: 0xff13,
};
for (let i = 1; i <= 12; i++) SPECIAL[`F${i}`] = 0xffbe + i - 1;

export function keysym(key: string): number | null {
  if (key in SPECIAL) return SPECIAL[key];
  if (key === '\n') return SPECIAL.Enter;
  const cp = key.codePointAt(0);
  if (cp === undefined || [...key].length !== 1) return null;
  return cp < 0x100 ? cp : 0x01000000 + cp;
}

// One message for press + release: a late packet over Wi-Fi can't leave the key down on the PC (it would repeat).
export function tapKey(send: Send, sym: number) {
  send({ t: 'tap', sym });
}

// Keys whose down/up are sent as they happen (held on purpose: Ctrl+click, Shift+arrows, ...).
// Every other key is sent as taps; holding it repeats in the browser (keydown repeats), not on the PC.
export const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph']);

export function sendText(send: Send, text: string) {
  for (const ch of text) {
    const sym = keysym(ch);
    if (sym !== null) tapKey(send, sym);
  }
}

// A real keyboard (computer, or a Bluetooth keyboard on a tablet): every key goes to the PC while the
// remote has the focus. Returns the cleanup.
export function attachKeyboard(target: HTMLElement, send: Send) {
  const held = new Set<number>();
  const key = (down: boolean) => (e: KeyboardEvent) => {
    if (e.isComposing || e.key === 'Unidentified' || e.key === 'Process') return; // phone keyboards: handled by the text box
    const sym = keysym(e.key);
    if (sym === null) return;
    e.preventDefault();
    if (!MODIFIER_KEYS.has(e.key)) { if (down) tapKey(send, sym); return; } // repeats arrive as more keydowns
    if (down) held.add(sym); else held.delete(sym);
    send({ t: 'key', sym, down });
  };
  const kd = key(true), ku = key(false);
  const blur = () => { held.forEach((sym) => send({ t: 'key', sym, down: false })); held.clear(); };
  target.addEventListener('keydown', kd);
  target.addEventListener('keyup', ku);
  target.addEventListener('blur', blur);
  return () => {
    target.removeEventListener('keydown', kd);
    target.removeEventListener('keyup', ku);
    target.removeEventListener('blur', blur);
    blur();
  };
}

// Phone keyboard: typed into a hidden text box. Phone keyboards compose and autocorrect whole words, so we
// compare the box before/after each change and send backspaces + new characters. The box always starts
// with two spaces so Backspace on an "empty" box still makes a change we can see.
const PAD = '  ';
export function attachPhoneKeyboard(box: HTMLTextAreaElement, send: Send) {
  let before = PAD;
  box.value = PAD;
  const onInput = () => {
    const now = box.value;
    let same = 0;
    while (same < before.length && same < now.length && before[same] === now[same]) same++;
    for (let i = same; i < before.length; i++) tapKey(send, SPECIAL.Backspace);
    sendText(send, now.slice(same));
    before = now;
    if (now.length < PAD.length || now.length > 60) reset(); // keep the padding, keep the box short
  };
  const reset = () => { box.value = PAD; before = PAD; };
  const onKey = (e: KeyboardEvent) => { // keys a phone keyboard reports properly (Enter, arrows, ...)
    if (e.key === 'Unidentified' || e.key === 'Process' || e.isComposing || e.key.length === 1) return;
    const sym = keysym(e.key);
    if (sym === null) return;
    e.preventDefault();
    tapKey(send, sym);
  };
  const onEnd = () => { if (box.value.length > 30) reset(); };
  box.addEventListener('input', onInput);
  box.addEventListener('keydown', onKey);
  box.addEventListener('compositionend', onEnd);
  box.addEventListener('blur', reset);
  return () => {
    box.removeEventListener('input', onInput);
    box.removeEventListener('keydown', onKey);
    box.removeEventListener('compositionend', onEnd);
    box.removeEventListener('blur', reset);
  };
}
