#!/usr/bin/env python3
# Remote control helper (Linux, PoC): screen capture through the xdg-desktop-portal ScreenCast API ->
# PipeWire -> VA-API H.264 -> GStreamer webrtcbin. The agent starts one helper per remote session and
# talks to it with JSON lines:
#   stdin  (agent -> helper): {"type":"answer","sdp"} | {"type":"ice","candidate","sdpMLineIndex"} | {"type":"stop"}
#   stdout (helper -> agent): {"type":"offer","sdp"} | {"type":"ice",...} | {"type":"state","state"} | {"type":"error","error"}
#                             | {"type":"monitors","list":[{x,y,w,h}],"current"} (every screen the user shared, left to right)
# Logs go to stderr. The helper exits when stdin closes, on "stop", or on any pipeline error.
# Needs: python3-gobject, GStreamer 1.22+ with pipewire, va, webrtc (+ libnice) plugins.
import argparse, json, os, sys, random, string

import gi
gi.require_version('Gst', '1.0')
gi.require_version('GstWebRTC', '1.0')
gi.require_version('GstSdp', '1.0')
from gi.repository import Gio, GLib, Gst, GstWebRTC, GstSdp

PORTAL = 'org.freedesktop.portal.Desktop'
PORTAL_PATH = '/org/freedesktop/portal/desktop'
SCREENCAST = 'org.freedesktop.portal.ScreenCast'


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
    """ScreenCast: CreateSession -> SelectSources -> Start -> OpenPipeWireRemote. Each step answers through a
    Request object's Response signal; the user sees KDE's "share screen" dialog at SelectSources/Start unless a
    saved restore token is still valid."""

    def __init__(self, restore_file, monitor, reset, on_ready):
        self.monitor, self.reset = monitor, reset
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION)
        self.sender = self.bus.get_unique_name()[1:].replace('.', '_')
        self.restore_file = restore_file
        self.on_ready = on_ready
        self.session = None

    def call(self, method, signature, params, on_response):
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
            self.bus.call_sync(PORTAL, PORTAL_PATH, SCREENCAST, method, variant, None, Gio.DBusCallFlags.NONE, -1, None)
        except GLib.Error as e:
            self.bus.signal_unsubscribe(sub)
            fail(f'{method}: {e.message}')

    def start(self):
        self.call('CreateSession', '(a{sv})', [{'session_handle_token': GLib.Variant('s', token())}], self.created)

    def created(self, results):
        self.session = results['session_handle']
        log('session', self.session)
        opts = {
            'types': GLib.Variant('u', 1),          # monitors
            'multiple': GLib.Variant('b', True),   # user picks every screen once; we switch between them
            'cursor_mode': GLib.Variant('u', 2),    # cursor drawn into the video
            'persist_mode': GLib.Variant('u', 2),   # keep the permission until revoked
        }
        saved = None if self.reset else self.read_restore()
        if saved:
            opts['restore_token'] = GLib.Variant('s', saved)
        self.call('SelectSources', '(oa{sv})', [self.session, opts], self.selected)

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

    def close(self):
        if self.session:
            try:
                self.bus.call_sync(PORTAL, self.session, 'org.freedesktop.portal.Session', 'Close', None, None,
                                   Gio.DBusCallFlags.NONE, -1, None)
            except GLib.Error:
                pass


# ---- WebRTC pipeline ------------------------------------------------------------------------------------
class Stream:
    def __init__(self, fps, kbps, scale):
        self.fps, self.kbps, self.scale = fps, kbps, scale
        self.pipe = None
        self.webrtc = None

    def start(self, fd, node_id, size):
        # Smaller picture for slow networks: the GPU scales it (vapostproc). Encoder wants even sizes.
        w, h = size
        scaled = ''
        if self.scale < 1 and w and h:
            scaled = f',width={max(2, round(w * self.scale / 2) * 2)},height={max(2, round(h * self.scale / 2) * 2)}'
        desc = (
            f'pipewiresrc fd={fd} path={node_id} do-timestamp=true keepalive-time=1000 always-copy=false ! '
            f'videorate ! video/x-raw,framerate={self.fps}/1 ! '  # portal sends frames only on change; keep a steady rate
            f'vapostproc ! video/x-raw(memory:VAMemory),format=NV12{scaled} ! '
            f'vah264enc rate-control=cbr bitrate={self.kbps} key-int-max={self.fps * 2} b-frames=0 ! '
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
        self.pipe.set_state(Gst.State.PLAYING)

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
    args = ap.parse_args()
    Gst.init(None)
    loop = GLib.MainLoop()
    stream = Stream(args.fps, args.kbps, min(1.0, max(0.25, args.scale)))
    portal = Portal(args.restore_file, args.monitor, args.reset, stream.start)
    GLib.io_add_watch(GLib.IOChannel.unix_new(0), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, on_stdin)
    out({'type': 'state', 'state': 'portal'})
    portal.start()
    try:
        loop.run()
    finally:
        stream.stop()
        portal.close()
        log('bye')
