// Remote page: asks the agent for a WebRTC video of its screen (+ mouse/keyboard when the PC allows control,
// sent over the data channel the agent opens; see remoteInput.ts). Core relays the
// signaling over the page's WebSocket (remote.start / remote.signal / remote.stop); the video itself
// comes straight from the PC. The agent makes the offer; this page answers.
import { useEffect, useRef, useState } from 'react';
import { useApp, type TermMsg } from '../state.tsx';
import { Card, Err, Seg } from '../ui.tsx';
import { attachInput, attachKeyboard, attachPhoneKeyboard, type TouchMode } from './remoteInput.ts';
import { MODIFIER_SYMS, RemoteKeys } from './RemoteKeys.tsx';
import { RemoteClipboard, type PcClip } from './RemoteClipboard.tsx';
import { REMOTE_PRESETS, isRemoteQuality, type RemoteQuality } from '../../../shared/protocol.ts';

type Phase = 'idle' | 'starting' | 'connecting' | 'live' | 'ended';
type Screen = { x: number; y: number; w: number; h: number };
const SCREEN_KEY = 'remote.monitor'; // device-only: last screen picked here
// Quality is chosen per screen and kept on this device (each phone/tablet has its own network).
const qualityKey = (agentId: string, screen: number) => `remote.quality.${agentId}.${screen}`;
function savedQuality(agentId: string, screen: number): RemoteQuality {
  const v = localStorage.getItem(qualityKey(agentId, screen));
  return isRemoteQuality(v) ? v : 'normal';
}
const QUALITY_OPTIONS: [RemoteQuality, string][] = [['high', 'High'], ['normal', 'Normal'], ['low', 'Low'], ['saver', 'Data saver']];
const QUALITY_TEXT: Record<RemoteQuality, string> = {
  high: `Sharpest and smoothest: ${REMOTE_PRESETS.high.fps} fps, ${REMOTE_PRESETS.high.kbps / 1000} Mbit/s. For fast Wi-Fi.`,
  normal: 'The frame rate and bitrate set in Settings → Remote (30 fps, 8 Mbit/s unless changed).',
  low: `For weak Wi-Fi or mobile data: ¾ size, ${REMOTE_PRESETS.low.fps} fps, ${REMOTE_PRESETS.low.kbps / 1000} Mbit/s.`,
  saver: `For a bad connection: half size, ${REMOTE_PRESETS.saver.fps} fps, ${REMOTE_PRESETS.saver.kbps / 1000} Mbit/s. Text gets blurry.`,
};
const MODE_KEY = 'remote.touchMode'; // device-only
const PHASE_TEXT: Record<Phase, string> = {
  idle: 'Not connected', starting: 'Starting…', connecting: 'Connecting…', live: 'Live', ended: 'Ended',
};

export function Remote() {
  const { agentId, connected, send, onRemote } = useApp();
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [stats, setStats] = useState('');
  const [screens, setScreens] = useState<Screen[]>([]);
  const [screen, setScreen] = useState(() => Number(localStorage.getItem(SCREEN_KEY)) || 0);
  const [quality, setQuality] = useState<RemoteQuality>(() => savedQuality(agentId, screen));
  const [control, setControl] = useState(false); // this session accepts input (PC setting)
  const [channelOpen, setChannelOpen] = useState(false);
  const [mode, setMode] = useState<TouchMode>(() => (localStorage.getItem(MODE_KEY) === 'touchpad' ? 'touchpad' : 'direct'));
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const view = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null); // goes full screen: picture + key bar
  const [pcClip, setPcClip] = useState<PcClip>(null); // what the PC copied last (sent by its helper)
  // Modifiers held down from the key bar: sticky = for the next key/click only, locked = until tapped off.
  const [sticky, setSticky] = useState<number[]>([]);
  const stickyRef = useRef<number[]>([]);
  const [locked, setLocked] = useState<number[]>([]);
  const lockedRef = useRef<number[]>([]);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const channel = useRef<RTCDataChannel | null>(null);
  const agentRef = useRef(agentId); // the signal handler below is set up once: read the current PC from here
  agentRef.current = agentId;
  const heard = useRef(false); // any answer from the PC for the session being started
  const dead = useRef(new Set<string>()); // sessions we stopped: ignore their late messages
  const video = useRef<HTMLVideoElement>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const rid = useRef<string | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve()); // handle signaling strictly in order

  // Everything input goes through here. Sticky modifiers (key bar) are let go after the next key or click.
  const tx = useRef((m: object) => {
    const c = channel.current;
    if (c?.readyState !== 'open') return;
    c.send(JSON.stringify(m));
    const e = m as { t: string; sym?: number; down?: boolean };
    const done = e.t === 'tap' || e.t === 'combo' || (e.t === 'key' && !e.down && !MODIFIER_SYMS.has(e.sym ?? 0)) || (e.t === 'btn' && !e.down);
    if (done && stickyRef.current.length) {
      stickyRef.current.forEach((sym) => c.send(JSON.stringify({ t: 'key', sym, down: false })));
      setStickyList([]);
    }
  }).current;
  function setStickyList(list: number[]) { stickyRef.current = list; setSticky(list); }
  function setLockedList(list: number[]) { lockedRef.current = list; setLocked(list); }
  // off -> sticky (key down) -> locked -> off (key up)
  function toggleSticky(sym: number) {
    if (lockedRef.current.includes(sym)) {
      setLockedList(lockedRef.current.filter((x) => x !== sym));
      tx({ t: 'key', sym, down: false });
    } else if (stickyRef.current.includes(sym)) {
      setStickyList(stickyRef.current.filter((x) => x !== sym));
      setLockedList([...lockedRef.current, sym]);
    } else {
      setStickyList([...stickyRef.current, sym]);
      tx({ t: 'key', sym, down: true });
    }
  }

  function close(next: Phase) {
    pc.current?.close();
    pc.current = null;
    channel.current = null;
    setChannelOpen(false);
    setControl(false);
    setStickyList([]); // the helper lets go of held keys when the session ends
    setLockedList([]);
    setPcClip(null);
    if (video.current) video.current.srcObject = null;
    setPhase(next);
    setStats('');
  }

  function stop() {
    if (rid.current) { send({ type: 'remote.stop', rid: rid.current }); dead.current.add(rid.current); }
    rid.current = null;
    close('idle');
  }

  function start(monitor = screen, reset = false) {
    setError('');
    setNote('');
    heard.current = false;
    if (!send({ type: 'remote.start', agentId, monitor, reset, quality: savedQuality(agentId, monitor) })) return setError('Not connected to the dashboard');
    setPhase('starting');
  }

  // Switching screens = a new session on the other screen (about a second; no dialog thanks to the saved permission).
  function pick(i: number) {
    localStorage.setItem(SCREEN_KEY, String(i));
    setScreen(i);
    setQuality(savedQuality(agentId, i));
    stop();
    start(i);
  }

  // A new quality restarts the stream (about a second): frame rate and size can't change on the fly.
  function pickQuality(q: RemoteQuality) {
    localStorage.setItem(qualityKey(agentId, screen), q);
    setQuality(q);
    if (phase === 'idle' || phase === 'ended') return;
    stop();
    start(screen);
  }

  function chooseAgain() {
    stop();
    setScreens([]);
    start(0, true);
  }

  function peer(id: string) {
    const p = new RTCPeerConnection({ iceServers: [] }); // tailnet: host candidates are enough
    p.onicecandidate = (e) => {
      if (e.candidate) send({ type: 'remote.signal', rid: id, msg: { type: 'ice', candidate: e.candidate.candidate, sdpMLineIndex: e.candidate.sdpMLineIndex ?? 0 } });
    };
    p.ondatachannel = (e) => { // only made by the PC when control is allowed
      const c = e.channel;
      channel.current = c;
      c.onopen = () => setChannelOpen(true);
      c.onclose = () => { if (channel.current === c) { channel.current = null; setChannelOpen(false); } };
      c.onmessage = (ev) => { // from the PC: clipboard news (RemoteClipboard.tsx)
        try {
          const m = JSON.parse(String(ev.data));
          if (m.t === 'clip') setPcClip({ text: m.text, cut: m.cut, secret: m.secret });
          if (m.t === 'clip-missing') setPcClip({ missing: { reason: m.reason, fix: m.fix } });
        } catch { /* not JSON: ignore */ }
      };
    };
    p.ontrack = (e) => {
      // Show frames as soon as they arrive (Chrome otherwise keeps a small buffer against network jitter).
      const r = e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number };
      if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0;
      if ('playoutDelayHint' in r) r.playoutDelayHint = 0;
      if (video.current) video.current.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
    p.onconnectionstatechange = () => {
      if (p.connectionState === 'connected') setPhase('live');
      if (p.connectionState === 'failed') setError('The video connection failed (no route between this device and the PC?)');
    };
    return p;
  }

  async function onSignal(m: TermMsg) {
    if (m.type === 'remote.error') { setError(String(m.error)); close('idle'); return; }
    if (dead.current.has(String(m.rid))) return; // a session we already stopped
    heard.current = true;
    if (m.type === 'remote.started') { rid.current = String(m.rid); return; }
    if (rid.current !== null && m.rid !== rid.current) return; // an older session
    if (m.type === 'remote.exit') { rid.current = null; close('ended'); return; }
    if (m.type !== 'remote.signal') return;
    rid.current = String(m.rid); // the offer can arrive before remote.started
    const s = m.msg as { type: string; sdp?: string; candidate?: string; sdpMLineIndex?: number; state?: string; error?: string };
    if (s.type === 'state' && s.state === 'portal') setNote('If a share dialog opens on the PC: select every screen (not "Full workspace"), then Share. Asked only once.');
    else if (s.type === 'monitors') {
      const m2 = s as unknown as { list: Screen[]; current: number };
      setScreens(m2.list);
      setScreen(m2.current);
      setQuality(savedQuality(agentRef.current, m2.current));
    }
    else if (s.type === 'control') setControl((s as unknown as { on: boolean }).on);
    else if (s.type === 'error') setError(`PC: ${s.error}`);
    else if (s.type === 'offer') {
      setNote('');
      setPhase('connecting');
      pc.current?.close();
      const p = (pc.current = peer(rid.current));
      await p.setRemoteDescription({ type: 'offer', sdp: s.sdp });
      const answer = await p.createAnswer();
      await p.setLocalDescription(answer);
      send({ type: 'remote.signal', rid: rid.current, msg: { type: 'answer', sdp: answer.sdp } });
    } else if (s.type === 'ice' && pc.current) {
      await pc.current.addIceCandidate({ candidate: s.candidate, sdpMLineIndex: s.sdpMLineIndex ?? 0 });
    }
  }

  useEffect(() => onRemote((m) => {
    chain.current = chain.current.then(() => onSignal(m)).catch((e) => setError(`Signaling: ${e.message}`));
  }), [onRemote]);

  // End the session when leaving the page or switching PC.
  useEffect(() => {
    setQuality(savedQuality(agentId, screen));
    return () => stop();
  }, [agentId]);

  // No answer at all (old core/agent, agent offline): don't hang on "Starting…" forever.
  useEffect(() => {
    if (phase !== 'starting') return;
    const t = setTimeout(() => { if (!heard.current) { setError('No answer from the PC. Is its agent running and up to date?'); stop(); } }, 20000);
    return () => clearTimeout(t);
  }, [phase]);

  // Resolution, fps, bitrate and the delay added on this device (waiting in the jitter buffer + decoding),
  // every 2 s while live: to judge quality and lag on the phone.
  useEffect(() => {
    if (phase !== 'live') return;
    let lastBytes = 0, lastTs = 0;
    let last = { wait: 0, waited: 0, dec: 0, decoded: 0 };
    const t = setInterval(async () => {
      const r = await pc.current?.getStats();
      r?.forEach((s) => {
        if (s.type !== 'inbound-rtp' || s.kind !== 'video') return;
        const kbps = lastTs ? Math.round(((s.bytesReceived - lastBytes) * 8) / (s.timestamp - lastTs)) : 0;
        lastBytes = s.bytesReceived; lastTs = s.timestamp;
        const now = { wait: s.jitterBufferDelay ?? 0, waited: s.jitterBufferEmittedCount ?? 0, dec: s.totalDecodeTime ?? 0, decoded: s.framesDecoded ?? 0 };
        const ms = (a: number, b: number, n: number) => (n > 0 ? Math.round(((a - b) / n) * 1000) : 0);
        const buffer = ms(now.wait, last.wait, now.waited - last.waited), decode = ms(now.dec, last.dec, now.decoded - last.decoded);
        last = now;
        setStats(`${s.frameWidth ?? '?'}×${s.frameHeight ?? '?'} · ${Math.round(s.framesPerSecond ?? 0)} fps · ${kbps} kbit/s · buffer ${buffer} ms · decode ${decode} ms`);
      });
    }, 2000);
    return () => clearInterval(t);
  }, [phase]);

  // Input: only while live and the PC opened the input channel.
  const canControl = phase === 'live' && control && channelOpen;
  const screenW = useRef(0); // the PC screen's width (touchpad speed)
  screenW.current = screens[screen]?.w || video.current?.videoWidth || 1920;
  useEffect(() => {
    if (!canControl || !view.current || !video.current || !textBox.current) return;
    const offs = [
      attachInput(view.current, video.current, tx, { mode: () => modeRef.current, screenW: () => screenW.current }),
      attachKeyboard(view.current, tx),
      attachPhoneKeyboard(textBox.current, tx),
    ];
    return () => offs.forEach((off) => off());
  }, [canControl]);

  function pickMode(m: TouchMode) {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  }

  // Phone: focusing the hidden box opens the on-screen keyboard (must happen inside the tap).
  function showKeyboard() {
    textBox.current?.focus();
  }

  const busy = phase === 'starting' || phase === 'connecting' || phase === 'live';
  return (
    <Card
      title={<>Remote <span className={`chip ${phase === 'live' ? 'ok' : busy ? 'warm' : ''}`}><span className="dot" />{PHASE_TEXT[phase]}</span></>}
      right={busy
        ? <><button className="small" onClick={() => wrap.current?.requestFullscreen()} disabled={phase !== 'live'}>Full screen</button> <button className="small danger" onClick={stop}>Stop</button></>
        : <button className="small" onClick={() => start()} disabled={!connected || !agentId}>Start viewing</button>}
    >
      {phase === 'live' && !control && <p className="muted">View only: this PC doesn't allow control. Turn on "Allow remote control" in Settings → Remote control, then start again.</p>}
      {note && <p className="muted">{note}</p>}
      <Err msg={error} />
      {screens.length > 1 && (
        <div className="row">
          {screens.map((sc, i) => (
            <button key={i} className={`small ${i === screen ? 'primary' : ''}`} onClick={() => pick(i)} disabled={i === screen && busy}>
              Screen {i + 1} · {sc.w}×{sc.h}{sc.h > sc.w ? ' (portrait)' : ''}
            </button>
          ))}
        </div>
      )}
      <div className="row">
        <span className="muted">Quality{screens.length > 1 ? ` (screen ${screen + 1})` : ''}:</span>
        <Seg value={quality} options={QUALITY_OPTIONS} onChange={pickQuality} />
      </div>
      <p className="muted">{QUALITY_TEXT[quality]} Saved for this screen on this device.</p>
      {screens.length === 1 && <p className="muted">Only one picture is shared (one screen, or "Full workspace"). To switch between screens, press Choose screens again and select every screen in the dialog on the PC.</p>}
      {canControl && (
        <div className="row">
          <span className="muted">Touch:</span>
          <Seg value={mode} options={[['direct', 'Direct'], ['touchpad', 'Touchpad']]} onChange={pickMode} />
          <button className="small" onClick={showKeyboard}>Keyboard</button>
        </div>
      )}
      {canControl && <p className="muted">{mode === 'touchpad'
        ? 'Touchpad: drag to move the pointer, tap = click, tap then hold and drag = drag, two-finger tap = right click, two-finger drag = scroll.'
        : 'Direct: the pointer goes where your finger is, tap = click, hold = right click, tap then hold and drag = drag (select, move windows), two-finger drag = scroll.'} With a mouse or keyboard: click the picture, then use them as usual.</p>}
      <div id="remote-wrap" ref={wrap}>
      <div id="remote-view" ref={view} tabIndex={canControl ? 0 : -1} className={canControl ? 'control' : ''}>
        <video ref={video} autoPlay muted playsInline />
        <textarea ref={textBox} className="remote-keys" aria-label="Type on the PC" autoCapitalize="off" autoComplete="off" spellCheck={false} />
        {!busy && <div className="empty">{phase === 'ended' ? 'The session ended.' : 'Press Start viewing.'}</div>}
      </div>
      {canControl && <RemoteKeys send={tx} sticky={sticky} locked={locked} toggleSticky={toggleSticky} />}
      </div>
      {canControl && <RemoteClipboard send={tx} pc={pcClip} />}
      {stats && <p className="muted mono">{stats}</p>}
      <p><button className="small" onClick={chooseAgain} disabled={!connected || !agentId}>Choose screens again</button> <span className="muted">Opens the share dialog on the PC (someone has to click it there).</span></p>
    </Card>
  );
}
