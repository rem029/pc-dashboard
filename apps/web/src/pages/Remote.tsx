// Remote page (PoC, view only): asks the agent for a WebRTC video of its screen. Core relays the
// signaling over the page's WebSocket (remote.start / remote.signal / remote.stop); the video itself
// comes straight from the PC. The agent makes the offer; this page answers.
import { useEffect, useRef, useState } from 'react';
import { useApp, type TermMsg } from '../state.tsx';
import { Card, Err } from '../ui.tsx';

type Phase = 'idle' | 'starting' | 'connecting' | 'live' | 'ended';
type Screen = { x: number; y: number; w: number; h: number };
const SCREEN_KEY = 'remote.monitor'; // device-only: last screen picked here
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
  const heard = useRef(false); // any answer from the PC for the session being started
  const dead = useRef(new Set<string>()); // sessions we stopped: ignore their late messages
  const video = useRef<HTMLVideoElement>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const rid = useRef<string | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve()); // handle signaling strictly in order

  function close(next: Phase) {
    pc.current?.close();
    pc.current = null;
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
    if (!send({ type: 'remote.start', agentId, monitor, reset })) return setError('Not connected to the dashboard');
    setPhase('starting');
  }

  // Switching screens = a new session on the other screen (about a second; no dialog thanks to the saved permission).
  function pick(i: number) {
    localStorage.setItem(SCREEN_KEY, String(i));
    setScreen(i);
    stop();
    start(i);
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
    p.ontrack = (e) => { if (video.current) video.current.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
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
    }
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
  useEffect(() => () => stop(), [agentId]);

  // No answer at all (old core/agent, agent offline): don't hang on "Starting…" forever.
  useEffect(() => {
    if (phase !== 'starting') return;
    const t = setTimeout(() => { if (!heard.current) { setError('No answer from the PC. Is its agent running and up to date?'); stop(); } }, 20000);
    return () => clearTimeout(t);
  }, [phase]);

  // Resolution + fps, every 2 s while live (PoC: to judge quality on the phone).
  useEffect(() => {
    if (phase !== 'live') return;
    let lastBytes = 0, lastTs = 0;
    const t = setInterval(async () => {
      const r = await pc.current?.getStats();
      r?.forEach((s) => {
        if (s.type !== 'inbound-rtp' || s.kind !== 'video') return;
        const kbps = lastTs ? Math.round(((s.bytesReceived - lastBytes) * 8) / (s.timestamp - lastTs)) : 0;
        lastBytes = s.bytesReceived; lastTs = s.timestamp;
        setStats(`${s.frameWidth ?? '?'}×${s.frameHeight ?? '?'} · ${Math.round(s.framesPerSecond ?? 0)} fps · ${kbps} kbit/s`);
      });
    }, 2000);
    return () => clearInterval(t);
  }, [phase]);

  const busy = phase === 'starting' || phase === 'connecting' || phase === 'live';
  return (
    <Card
      title={<>Remote <span className={`chip ${phase === 'live' ? 'ok' : busy ? 'warm' : ''}`}><span className="dot" />{PHASE_TEXT[phase]}</span></>}
      right={busy
        ? <><button className="small" onClick={() => video.current?.requestFullscreen()} disabled={phase !== 'live'}>Full screen</button> <button className="small danger" onClick={stop}>Stop</button></>
        : <button className="small" onClick={() => start()} disabled={!connected || !agentId}>Start viewing</button>}
    >
      <p className="muted">View only (proof of concept): you see the PC's screen, you can't click or type yet.</p>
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
      {screens.length === 1 && <p className="muted">Only one picture is shared (one screen, or "Full workspace"). To switch between screens, press Choose screens again and select every screen in the dialog on the PC.</p>}
      <div id="remote-view">
        <video ref={video} autoPlay muted playsInline />
        {!busy && <div className="empty">{phase === 'ended' ? 'The session ended.' : 'Press Start viewing.'}</div>}
      </div>
      {stats && <p className="muted mono">{stats}</p>}
      <p><button className="small" onClick={chooseAgain} disabled={!connected || !agentId}>Choose screens again</button> <span className="muted">Opens the share dialog on the PC (someone has to click it there).</span></p>
    </Card>
  );
}
