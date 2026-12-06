#!/usr/bin/env python3
# Remote control helper (Linux, PoC): screen capture through the xdg-desktop-portal ScreenCast API ->
# PipeWire -> VA-API H.264 -> GStreamer webrtcbin. The agent starts one helper per remote session and
# talks to it with JSON lines:
#   stdin  (agent -> helper): {"type":"answer","sdp"} | {"type":"ice","candidate","sdpMLineIndex"} | {"type":"stop"}
# With --control the portal RemoteDesktop session is used instead (screen + mouse + keyboard): the browser sends
# input as JSON strings over the WebRTC data channel "input" (see Input below); without it the channel is not made.
#   stdout (helper -> agent): {"type":"offer","sdp"} | {"type":"ice",...} | {"type":"state","state"} | {"type":"error","error"}
#                             | {"type":"monitors","list":[{x,y,w,h}],"current"} (every screen the user shared, left to right)
#                             | {"type":"control","on"} (whether this session accepts input)
# Logs go to stderr. The helper exits when stdin closes, on "stop", or on any pipeline error.
# Needs: python3-gobject, GStreamer 1.22+ with pipewire, va, webrtc (+ libnice) plugins.
import argparse, base64, ctypes, json, os, shutil, signal, subprocess, sys, random, string, threading, time

import gi
gi.require_version('Gst', '1.0')
gi.require_version('GstWebRTC', '1.0')
gi.require_version('GstSdp', '1.0')
from gi.repository import Gio, GLib, Gst, GstWebRTC, GstSdp

PORTAL = 'org.freedesktop.portal.Desktop'
PORTAL_PATH = '/org/freedesktop/portal/desktop'
SCREENCAST = 'org.freedesktop.portal.ScreenCast'
REMOTEDESKTOP = 'org.freedesktop.portal.RemoteDesktop'


def log(*a):
    print('[remote-helper]', *a, file=sys.stderr, flush=True)


def out(msg):
    sys.stdout.write(json.dumps(msg) + '\n')
    sys.stdout.flush()


def fail(error):
    log('error:', error)
    out({'type': 'error', 'error': error})
    GLib.idle_add(loop.quit)


def token():
    return 'pcd_' + ''.join(random.choices(string.ascii_lowercase, k=10))


# ---- portal ---------------------------------------------------------------------------------------------
class Portal:
    """ScreenCast: CreateSession -> SelectSources -> Start -> OpenPipeWireRemote.
    RemoteDesktop (control): CreateSession -> SelectDevices -> SelectSources (ScreenCast) -> Start -> OpenPipeWireRemote.
    Each step answers through a Request object's Response signal; the user sees KDE's dialog at Start unless a
    saved restore token is still valid. Remote desktop has its own token (the permission includes input)."""

    def __init__(self, restore_file, monitor, reset, control, on_ready):
        self.monitor, self.reset, self.control = monitor, reset, control
        self.main_iface = REMOTEDESKTOP if control else SCREENCAST
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION)
        self.sender = self.bus.get_unique_name()[1:].replace('.', '_')
        self.restore_file = restore_file
        self.on_ready = on_ready
        self.session = None

    def call(self, method, signature, params, on_response, iface=None):
        t = token()
        req_path = f'{PORTAL_PATH}/request/{self.sender}/{t}'
        sub = None

        def got(_bus, _sender, _path, _iface, _signal, args):
            self.bus.signal_unsubscribe(sub)
            code, results = args.unpack()
            if code != 0:
                return fail(f'{method}: cancelled or denied in the share dialog (code {code})')
            on_response(results)

        sub = self.bus.signal_subscribe(PORTAL, 'org.freedesktop.portal.Request', 'Response', req_path, None,
                                        Gio.DBusSignalFlags.NO_MATCH_RULE, got)
        params[-1]['handle_token'] = GLib.Variant('s', t)
        variant = GLib.Variant(signature, tuple(params))
        try:
            self.bus.call_sync(PORTAL, PORTAL_PATH, iface or self.main_iface, method, variant, None, Gio.DBusCallFlags.NONE, -1, None)
        except GLib.Error as e:
            self.bus.signal_unsubscribe(sub)
            fail(f'{method}: {e.message}')

    def start(self):
        self.call('CreateSession', '(a{sv})', [{'session_handle_token': GLib.Variant('s', token())}], self.created)

    def created(self, results):
        self.session = results['session_handle']
        log('session', self.session, 'control' if self.control else 'view only')
        keep = {'persist_mode': GLib.Variant('u', 2)}  # keep the permission until revoked
        saved = None if self.reset else self.read_restore()
        if saved:
            keep['restore_token'] = GLib.Variant('s', saved)
        if self.control:  # remote desktop: the permission (and its token) lives on SelectDevices
            devices = {'types': GLib.Variant('u', 1 | 2), **keep}  # keyboard + pointer
            self.call('SelectDevices', '(oa{sv})', [self.session, devices], lambda _r: self.select_sources({}))
        else:
            self.select_sources(keep)

    def select_sources(self, extra):
        opts = {
            'types': GLib.Variant('u', 1),          # monitors
            'multiple': GLib.Variant('b', True),   # user picks every screen once; we switch between them
            'cursor_mode': GLib.Variant('u', 2),    # cursor drawn into the video
            **extra,
        }
        self.call('SelectSources', '(oa{sv})', [self.session, opts], self.selected, SCREENCAST)

    def selected(self, _results):
        self.call('Start', '(osa{sv})', [self.session, '', {}], self.started)

    def started(self, results):
        streams = results.get('streams') or []
        if not streams:
            return fail('portal returned no screen')
        if results.get('restore_token'):
            self.write_restore(results['restore_token'])
        # Order screens left to right, then top to bottom (KDE gives position + size per monitor).
        streams = sorted(streams, key=lambda s: tuple(s[1].get('position', (0, 0))))
        cur = self.monitor if 0 <= self.monitor < len(streams) else 0
        out({'type': 'monitors', 'current': cur, 'list': [
            {'x': p.get('position', (0, 0))[0], 'y': p.get('position', (0, 0))[1], 'w': p.get('size', (0, 0))[0], 'h': p.get('size', (0, 0))[1]}
            for _n, p in streams]})
        node_id, props = streams[cur]
        log('stream node', node_id, props.get('size'), f'screen {cur + 1}/{len(streams)}')
        fds = self.bus.call_with_unix_fd_list_sync(
            PORTAL, PORTAL_PATH, SCREENCAST, 'OpenPipeWireRemote',
            GLib.Variant('(oa{sv})', (self.session, {})), GLib.VariantType('(h)'),
            Gio.DBusCallFlags.NONE, -1, None, None)
        result, fd_list = fds
        fd = fd_list.get(result.unpack()[0])
        if self.control and not (results.get('devices', 0) & 3):
            log('warning: the dialog gave no keyboard/mouse access, view only')
        self.on_ready(fd, node_id, props.get('size') or (0, 0))

    def read_restore(self):
        try:
            with open(self.restore_file) as f:
                return f.read().strip() or None
        except OSError:
            return None

    def write_restore(self, value):
        os.makedirs(os.path.dirname(self.restore_file), exist_ok=True)
        with open(self.restore_file, 'w') as f:
            f.write(value)
        os.chmod(self.restore_file, 0o600)

    def notify(self, method, signature, *args):
        """Send one input event (RemoteDesktop.Notify*). Async: calls on one connection stay in order."""
        if not self.session:
            return
        self.bus.call(PORTAL, PORTAL_PATH, REMOTEDESKTOP, method, GLib.Variant(signature, (self.session, {}, *args)),
                      None, Gio.DBusCallFlags.NONE, -1, None, self.notified, (method, time.monotonic()))

    # How long KDE takes to accept input events: summed here, logged every 5 s by Input.report (debug lag).
    timing = {'n': 0, 'sum': 0.0, 'max': 0.0}

    def notified(self, bus, res, data):
        method, t0 = data
        ms = (time.monotonic() - t0) * 1000
        t = self.timing
        t['n'] += 1
        t['sum'] += ms
        t['max'] = max(t['max'], ms)
        try:
            bus.call_finish(res)
        except GLib.Error as e:
            log(f'{method} failed: {e.message}')

    def close(self):
        if self.session:
            try:
                self.bus.call_sync(PORTAL, self.session, 'org.freedesktop.portal.Session', 'Close', None, None,
                                   Gio.DBusCallFlags.NONE, -1, None)
            except GLib.Error:
                pass


# ---- input (control only) -------------------------------------------------------------------------------
SCROLL_PX = 15  # pixels per scroll step (one mouse wheel notch)
BUTTONS = {'left': 0x110, 'right': 0x111, 'middle': 0x112}  # Linux evdev BTN_LEFT / BTN_RIGHT / BTN_MIDDLE


class Input:
    """Data channel messages from the browser -> portal input events. Messages (JSON):
    {"t":"abs","x","y"}       pointer to a spot, x/y = 0..1 of the shown screen
    {"t":"rel","dx","dy"}     move the pointer by screen pixels (touchpad mode)
    {"t":"btn","b":"left|right|middle","down"}
    {"t":"wheel","v","h"}     scroll steps (v > 0 = down, h > 0 = right)
    {"t":"key","sym","down"}  X keysym (e.g. 0xff1b Escape); only for keys held on purpose (modifiers)
    {"t":"tap","sym"}         press + release in one message: a lost/late packet can't leave the key down
                              (a key held down on the PC repeats; the browser repeats held keys with taps)
    {"t":"combo","syms"}      press all in order, release in reverse (Ctrl+V, Alt+F4, ...)
    {"t":"release"}           let go of every held key and button
    Held keys/buttons are tracked so they are let go when the session ends (no stuck Ctrl)."""

    def __init__(self, portal):
        self.portal = portal
        self.clipboard = None  # set by Stream when the data channel exists
        self.node = None
        self.size = (0, 0)
        self.keys, self.buttons = set(), set()
        self.count = 0  # messages from the browser since the last report
        self.types = {}  # ... by type (abs, tap, wheel, ...)
        self.gaps = []  # ms between a key press and its release, as the browser sent them
        self.down_at = {}
        GLib.timeout_add_seconds(5, self.report)

    def report(self):
        t = self.portal.timing
        if self.count:
            gap = f', key held {round(sum(self.gaps) / len(self.gaps))} ms avg / {round(max(self.gaps))} max' if self.gaps else ''
            kinds = ' '.join(f'{k}={n}' for k, n in sorted(self.types.items()))
            log(f'input: {self.count} msgs in 5 s ({kinds}), KDE answered in {round(t["sum"] / max(1, t["n"]))} ms avg / {round(t["max"])} max{gap}')
        self.count = 0
        self.types = {}
        self.gaps = []
        t.update(n=0, sum=0.0, max=0.0)
        return True

    def centre(self):
        """Pointer to the middle of the shown screen (session start / screen switch): easy to find."""
        if self.node is not None and self.size[0]:
            self.portal.notify('NotifyPointerMotionAbsolute', '(oa{sv}udd)', self.node, self.size[0] / 2, self.size[1] / 2)

    def on_message(self, _channel, text):
        self.count += 1
        try:
            m = json.loads(text)
            t = m.get('t')
            self.types[t] = self.types.get(t, 0) + 1
            if t == 'abs' and self.node is not None and self.size[0]:
                x = min(1.0, max(0.0, float(m['x']))) * (self.size[0] - 1)
                y = min(1.0, max(0.0, float(m['y']))) * (self.size[1] - 1)
                self.portal.notify('NotifyPointerMotionAbsolute', '(oa{sv}udd)', self.node, x, y)
            elif t == 'rel':
                self.portal.notify('NotifyPointerMotion', '(oa{sv}dd)', float(m['dx']), float(m['dy']))
            elif t == 'btn' and m.get('b') in BUTTONS:
                self.button(BUTTONS[m['b']], bool(m.get('down')))
            elif t == 'wheel':
                # Smooth axis in pixels (15 = one wheel notch). KDE's NotifyPointerAxisDiscrete scrolled ~1 px per
                # step (looked like no scrolling at all).
                v = max(-20, min(20, int(m.get('v') or 0)))
                h = max(-20, min(20, int(m.get('h') or 0)))
                if v or h:
                    self.portal.notify('NotifyPointerAxis', '(oa{sv}dd)', float(h * SCROLL_PX), float(v * SCROLL_PX))
            elif t == 'key':
                self.key(int(m['sym']), bool(m.get('down')))
            elif t == 'tap':
                self.key(int(m['sym']), True)
                self.key(int(m['sym']), False)
            elif t == 'combo':
                syms = [int(x) for x in m['syms']][:6]
                for sym in syms:
                    self.key(sym, True)
                for sym in reversed(syms):
                    self.key(sym, False)
            elif t == 'release':
                self.release()
            elif t == 'clip-set' and self.clipboard:
                self.clipboard.set(str(m.get('text') or ''))
        except (ValueError, KeyError, TypeError) as e:
            log('bad input message', text[:100], e)

    def button(self, code, down):
        (self.buttons.add if down else self.buttons.discard)(code)
        self.portal.notify('NotifyPointerButton', '(oa{sv}iu)', code, 1 if down else 0)

    def key(self, sym, down):
        now = time.monotonic()
        if down:
            self.down_at[sym] = now
        elif sym in self.down_at:
            self.gaps.append((now - self.down_at.pop(sym)) * 1000)
        (self.keys.add if down else self.keys.discard)(sym)
        self.portal.notify('NotifyKeyboardKeysym', '(oa{sv}iu)', sym, 1 if down else 0)

    def release(self):
        for sym in list(self.keys):
            self.key(sym, False)
        for code in list(self.buttons):
            self.button(code, False)


# ---- Clipboard (text) ------------------------------------------------------------------------------------
CLIP_MAX = 60000  # characters; the data channel takes messages up to ~64 KB
# Run for every clipboard change by wl-paste --watch (content on stdin): one line per change.
# Password managers mark secrets (KeePassXC: x-kde-passwordManagerHint) -> never sent.
CLIP_WATCH = ('wl-paste --list-types | grep -q x-kde-passwordManagerHint && { echo S; exit; }; '
              'printf T; base64 -w0; echo')


def die_with_parent():
    ctypes.CDLL(None).prctl(1, signal.SIGTERM)  # PR_SET_PDEATHSIG: the watcher stops if the helper dies


class Clipboard:
    """Text clipboard of the PC <-> the browser, over the input data channel (only with --control).
    helper -> browser: {"t":"clip","text","cut"} (PC copied text; cut = longer than CLIP_MAX, cut short)
                       {"t":"clip","secret":true} (a password manager copied something: not sent)
                       {"t":"clip-missing","reason","fix"} (no wl-clipboard: the page shows the fix)
    browser -> helper: {"t":"clip-set","text"} (put text on the PC clipboard; see Input)
    Uses wl-clipboard (wl-copy / wl-paste), which works in the background on KDE and wlroots desktops."""

    def __init__(self, send):
        self.send = send  # send(dict) over the data channel, when open
        self.last = None  # last message about the PC clipboard (sent again when the channel opens)
        self.proc = None
        self.ok = bool(shutil.which('wl-paste') and shutil.which('wl-copy'))

    def start(self):
        if not self.ok:
            return
        self.proc = subprocess.Popen(['wl-paste', '--no-newline', '--type', 'text', '--watch', 'sh', '-c', CLIP_WATCH],
                                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
                                     preexec_fn=die_with_parent)
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for raw in self.proc.stdout:
            line = raw.decode().strip()
            if line == 'S':
                msg = {'t': 'clip', 'secret': True}
            elif line.startswith('T'):
                text = base64.b64decode(line[1:]).decode('utf-8', 'replace')
                msg = {'t': 'clip', 'text': text[:CLIP_MAX], 'cut': len(text) > CLIP_MAX}
            else:
                continue
            GLib.idle_add(self.changed, msg)

    def changed(self, msg):
        self.last = msg
        self.send(msg)
        return False

    def opened(self):
        """Data channel open: tell the browser what the PC clipboard holds (or why it can't)."""
        if not self.ok:
            self.send({'t': 'clip-missing', 'reason': 'Clipboard sharing needs wl-clipboard (wl-copy / wl-paste) on the PC.',
                       'fix': 'sudo dnf install wl-clipboard  # Debian/Ubuntu: sudo apt install wl-clipboard; Bazzite has it'})
        elif self.last:
            self.send(self.last)
        return False  # GLib.idle_add: run once

    def set(self, text):
        if not self.ok:
            return
        # wl-copy stays in the background to serve the text (output to /dev/null, else run() waits for it).
        try:
            subprocess.run(['wl-copy', '--type', 'text/plain;charset=utf-8'], input=text.encode(), timeout=5,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except subprocess.TimeoutExpired:
            log('wl-copy took too long')

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()


# ---- WebRTC pipeline ------------------------------------------------------------------------------------
class Stream:
    def __init__(self, fps, kbps, scale, input_):
        self.fps, self.kbps, self.scale = fps, kbps, scale
        self.input = input_  # None = view only
        self.channel = None
        self.clipboard = None
        self.pipe = None
        self.webrtc = None

    def start(self, fd, node_id, size):
        # Smaller picture for slow networks: the GPU scales it (vapostproc). Encoder wants even sizes.
        w, h = size
        if self.input:
            self.input.node, self.input.size = node_id, (w, h)
            self.input.centre()
        scaled = ''
        if self.scale < 1 and w and h:
            scaled = f',width={max(2, round(w * self.scale / 2) * 2)},height={max(2, round(h * self.scale / 2) * 2)}'
        desc = (
            # Low delay: the portal sends a frame only when the screen changes, and videorate holds each frame
            # until the next one arrives. Repeating the last frame every frame interval (keepalive) keeps that
            # wait under one frame (it was up to 1 s). The leaky queue drops old frames instead of piling them up.
            f'pipewiresrc fd={fd} path={node_id} do-timestamp=true keepalive-time={max(10, 1000 // self.fps)} always-copy=false ! '
            f'videorate ! video/x-raw,framerate={self.fps}/1 ! '
            'queue max-size-buffers=1 max-size-bytes=0 max-size-time=0 leaky=downstream ! '
            f'vapostproc ! video/x-raw(memory:VAMemory),format=NV12{scaled} ! '
            f'vah264enc rate-control=cbr bitrate={self.kbps} key-int-max={self.fps * 2} b-frames=0 target-usage=7 ! '  # 7 = fastest
            'video/x-h264,profile=main ! h264parse ! '
            'rtph264pay config-interval=-1 aggregate-mode=zero-latency ! '
            'application/x-rtp,media=video,encoding-name=H264,payload=96,clock-rate=90000 ! '
            'webrtcbin name=w bundle-policy=max-bundle latency=0'
        )
        log('pipeline:', desc)
        self.pipe = Gst.parse_launch(desc)
        self.webrtc = self.pipe.get_by_name('w')
        self.webrtc.connect('on-negotiation-needed', self.negotiate)
        self.webrtc.connect('on-ice-candidate', lambda _w, idx, cand: out({'type': 'ice', 'candidate': cand, 'sdpMLineIndex': idx}))
        self.webrtc.connect('notify::connection-state', lambda w, _p: out({'type': 'state', 'state': w.get_property('connection-state').value_nick}))
        bus = self.pipe.get_bus()
        bus.add_signal_watch()
        bus.connect('message::error', lambda _b, m: fail(f'pipeline: {m.parse_error()[0].message}'))
        if self.input:  # the data channel must exist before the offer is made
            self.pipe.set_state(Gst.State.READY)
            self.channel = self.webrtc.emit('create-data-channel', 'input', None)
            self.channel.connect('on-message-string', self.input.on_message)
            self.channel.connect('on-close', lambda _c: self.input.release())
            self.clipboard = Clipboard(self.send_channel)
            self.input.clipboard = self.clipboard
            self.channel.connect('on-open', lambda _c: GLib.idle_add(self.clipboard.opened))
            self.clipboard.start()
        out({'type': 'control', 'on': bool(self.input)})
        self.pipe.set_state(Gst.State.PLAYING)

    def send_channel(self, msg):
        if self.channel and self.channel.get_property('ready-state') == GstWebRTC.WebRTCDataChannelState.OPEN:
            self.channel.emit('send-string', json.dumps(msg))

    def negotiate(self, w):
        def made(promise, _):
            promise.wait()
            reply = promise.get_reply()  # keep the reply alive: offer points into it (else segfault)
            offer = reply.get_value('offer')
            w.emit('set-local-description', offer, Gst.Promise.new())
            out({'type': 'offer', 'sdp': offer.sdp.as_text()})
        w.emit('create-offer', None, Gst.Promise.new_with_change_func(made, None))

    def answer(self, sdp_text):
        ok, sdp = GstSdp.SDPMessage.new_from_text(sdp_text)
        answer = GstWebRTC.WebRTCSessionDescription.new(GstWebRTC.WebRTCSDPType.ANSWER, sdp)
        self.webrtc.emit('set-remote-description', answer, Gst.Promise.new())

    def ice(self, cand, idx):
        if cand:
            self.webrtc.emit('add-ice-candidate', idx, cand)

    def stop(self):
        if self.clipboard:
            self.clipboard.stop()
        if self.pipe:
            self.pipe.set_state(Gst.State.NULL)


# ---- main -----------------------------------------------------------------------------------------------
def on_stdin(_src, cond):
    line = sys.stdin.readline()
    if not line:
        log('stdin closed')
        loop.quit()
        return False
    try:
        m = json.loads(line)
    except ValueError:
        log('bad line', line[:100])
        return True
    if m.get('type') == 'answer':
        stream.answer(m['sdp'])
    elif m.get('type') == 'ice':
        stream.ice(m.get('candidate'), int(m.get('sdpMLineIndex') or 0))
    elif m.get('type') == 'stop':
        loop.quit()
        return False
    return True


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--restore-file', default=os.path.expanduser('~/.config/pc-dashboard/remote-restore-token'))
    ap.add_argument('--fps', type=int, default=30)
    ap.add_argument('--kbps', type=int, default=8000)
    ap.add_argument('--scale', type=float, default=1.0, help='share of the screen width/height to send (0.5 = half)')
    ap.add_argument('--monitor', type=int, default=0, help='index in the shared screens, left to right')
    ap.add_argument('--reset', action='store_true', help='ignore the saved permission: show the share dialog again')
    ap.add_argument('--control', action='store_true', help='remote desktop: also accept mouse + keyboard from the viewer')
    args = ap.parse_args()
    Gst.init(None)
    loop = GLib.MainLoop()
    restore_file = args.restore_file + ('-control' if args.control else '')  # different permission = own token
    portal = Portal(restore_file, args.monitor, args.reset, args.control, None)
    inp = Input(portal) if args.control else None
    stream = Stream(args.fps, args.kbps, min(1.0, max(0.25, args.scale)), inp)
    portal.on_ready = stream.start
    GLib.io_add_watch(GLib.IOChannel.unix_new(0), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, on_stdin)
    out({'type': 'state', 'state': 'portal'})
    portal.start()
    try:
        loop.run()
    finally:
        if inp:
            inp.release()
        stream.stop()
        portal.close()
        log('bye')
