// What a sandboxed game asks to open (its resource packs folder, a link, a
// screenshot) seen in front of it, on Linux. The part of the sandbox that is
// outside it opens those with xdg-open (sandbox.js linuxScript), from no window
// at all: desktops keep whatever opens so behind the one in use ("focus
// stealing prevention"), so the folder came up behind the game.
//
// Each desktop has its own way to say "this one, the person asked for it"; the
// helper below knows them. What it can't do, it leaves as xdg-open does it: it
// always opens what it was given, once.
const FRONT_HELPER = 'havihub-front.py';

const FRONT_PY = String.raw`# Havi Hub: opens a folder, a picture or a web page (already checked by the
# sandbox's wrapper) and leaves it in front of the game that asked for it.
# Written by Havi Hub; changes made here are lost.
#   python3 -I -S havihub-front.py folder|file|link <what>
#   python3 -I -S havihub-front.py dialog <program> <arguments...>
# The second runs the desktop's own "save as" (sandbox.js DIALOG_SH), says what
# it says and ends as it does.
# Only Python's standard library, and the desktop's own programs. It looks for a
# few seconds, and only while the window that was in front (the game) still is:
# someone who went to another window is left alone.
import json, os, shutil, socket, struct, subprocess, sys, tempfile, time

KIND, WHAT = sys.argv[1], sys.argv[2]
NAME = os.path.basename(WHAT.rstrip('/')).lower() if KIND == 'folder' else ''
LOOK_FOR = 5.0
# (windows that a program shows for a moment, or that nobody goes to)
BROWSERS = ('firefox', 'chrom', 'brave', 'vivaldi', 'opera', 'edge', 'librewolf', 'zen', 'waterfox', 'epiphany', 'falkon', 'konqueror')
FILES = ('nautilus', 'dolphin', 'nemo', 'thunar', 'caja', 'pcmanfm', 'files', 'krusader', 'doublecmd')

def run(*args, timeout=3):
    try:
        r = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout)
        return r.stdout.decode('utf-8', 'replace') if r.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None

opened = False
shown = None

def opens(extra=None):
    global opened, shown
    if opened:
        return
    opened = True
    env = dict(os.environ)
    env.update(extra or {})
    if KIND == 'dialog':
        try:
            shown = subprocess.Popen(sys.argv[2:], env=env, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError:
            pass
        return
    try:
        subprocess.Popen(['xdg-open', WHAT], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError:
        pass

def looking():
    # (a dialog that was answered needs no more looking)
    end = time.monotonic() + LOOK_FOR
    while time.monotonic() < end and not (shown and shown.poll() is not None):
        time.sleep(0.1)

def looks_right(w):
    # one that was there before: the folder's, or (a page opened in a tab) the browser's
    title, app = w.get('title', '').lower(), w.get('app', '').lower()
    if KIND == 'folder':
        return bool(NAME) and NAME in title and any(f in app for f in FILES)
    return KIND == 'link' and any(b in app for b in BROWSERS)

# ---------------------------------------------------------------- X11
class X11:
    # The X protocol itself: windows of the desktop's own list, and the same
    # request a taskbar makes when one is clicked (EWMH _NET_ACTIVE_WINDOW)
    def __init__(self):
        display = os.environ.get('DISPLAY', '')
        if not display.startswith((':', 'unix:')):
            raise OSError('not a display of this computer')
        number = display.split(':', 1)[1].split('.')[0]
        if not number.isdigit():
            raise OSError('no display')
        self.s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.s.settimeout(3)
        try:
            self.s.connect('/tmp/.X11-unix/X' + number)
        except OSError:
            self.s.connect('\0/tmp/.X11-unix/X' + number)
        name, key = self.cookie(number)
        pad = lambda b: b + b'\0' * (-len(b) % 4)
        self.s.sendall(struct.pack('<BxHHHHxx', 0x6c, 11, 0, len(name), len(key)) + pad(name) + pad(key))
        head = self.read(8)
        rest = self.read(struct.unpack_from('<H', head, 6)[0] * 4)
        if head[0] != 1:
            raise OSError('refused')
        self.base, self.vendor, self.formats = struct.unpack_from('<I', rest, 4)[0], struct.unpack_from('<H', rest, 16)[0], rest[21]
        self.root = struct.unpack_from('<I', rest, 32 + self.vendor + (-self.vendor % 4) + 8 * self.formats)[0]
        self.atoms = {}
        self.seq = 0

    def cookie(self, number):
        file = os.environ.get('XAUTHORITY') or os.path.join(os.path.expanduser('~'), '.Xauthority')
        try:
            with open(file, 'rb') as f:
                b = f.read(65536)
        except OSError:
            return b'', b''
        i, fallback = 0, (b'', b'')
        while i + 4 <= len(b):
            i += 2
            part = []
            for _ in range(4):
                if i + 2 > len(b):
                    return fallback
                n = struct.unpack_from('>H', b, i)[0]
                part.append(b[i + 2:i + 2 + n])
                i += 2 + n
            if part[2] == b'MIT-MAGIC-COOKIE-1':
                if part[1] == number.encode():
                    return part[2], part[3]
                if not part[1]:
                    fallback = (part[2], part[3])
        return fallback

    def read(self, n):
        b = b''
        while len(b) < n:
            c = self.s.recv(n - len(b))
            if not c:
                raise OSError('closed')
            b += c
        return b

    def send(self, op, data, body=b''):
        self.seq = (self.seq + 1) & 0xffff
        body += b'\0' * (-len(body) % 4)
        self.s.sendall(struct.pack('<BBH', op, data, 1 + len(body) // 4) + body)

    def reply(self, want=1):
        while True:
            b = self.read(32)
            if b[0] == 1:
                b += self.read(struct.unpack_from('<I', b, 4)[0] * 4)
            if b[0] == 0 and want == 1 and struct.unpack_from('<H', b, 2)[0] == self.seq:
                return None  # (a window that is gone)
            if b[0] & 0x7f == want:
                return b

    def atom(self, name):
        if name not in self.atoms:
            self.send(16, 0, struct.pack('<HH', len(name), 0) + name.encode())
            self.atoms[name] = struct.unpack_from('<I', self.reply(), 8)[0]
        return self.atoms[name]

    def prop(self, window, name):
        self.send(20, 0, struct.pack('<IIIII', window, self.atom(name), 0, 0, 4096))
        r = self.reply()
        if not r or not r[1]:
            return b''
        return r[32:32 + struct.unpack_from('<I', r, 16)[0] * (r[1] // 8)]

    def numbers(self, window, name):
        b = self.prop(window, name)
        return list(struct.unpack('<%dI' % (len(b) // 4), b[:len(b) // 4 * 4]))

    def active(self):
        return (self.numbers(self.root, '_NET_ACTIVE_WINDOW') or [0])[0]

    def windows(self):
        out = {}
        for w in self.numbers(self.root, '_NET_CLIENT_LIST'):
            kind = self.numbers(w, '_NET_WM_WINDOW_TYPE')
            state = self.numbers(w, '_NET_WM_STATE')
            if kind and self.atom('_NET_WM_WINDOW_TYPE_NORMAL') not in kind and self.atom('_NET_WM_WINDOW_TYPE_DIALOG') not in kind:
                continue
            title = (self.prop(w, '_NET_WM_NAME') or self.prop(w, 'WM_NAME')).decode('utf-8', 'replace')
            out[w] = {'title': title, 'app': self.prop(w, 'WM_CLASS').replace(b'\0', b' ').decode('latin-1'), 'calls': self.atom('_NET_WM_STATE_DEMANDS_ATTENTION') in state}
        return out

    def now(self):
        # the server's own time, as it stamps a change of a window of ours
        w = self.base + 1
        self.send(1, 0, struct.pack('<IIhhHHHHII', w, self.root, -9, -9, 1, 1, 0, 2, 0, 0x800) + struct.pack('<I', 0x400000))
        self.send(18, 0, struct.pack('<IIIB3xI', w, self.atom('WM_NAME'), self.atom('STRING'), 8, 0))
        return struct.unpack_from('<I', self.reply(28), 12)[0]

    def message(self, window, name, data):
        ev = struct.pack('<BBHII5I', 33, 32, 0, window, self.atom(name), *(list(data) + [0] * (5 - len(data))))
        self.send(25, 0, struct.pack('<II', self.root, 0x180000) + ev)

    def raise_(self, w):
        self.message(w, '_NET_ACTIVE_WINDOW', [2, self.time, 0])

    def token(self):
        # what opens is told when it was asked for, as a menu's launcher does
        self.time = self.now()
        return {'DESKTOP_STARTUP_ID': 'havihub-%d-0-%s_TIME%d' % (os.getpid(), socket.gethostname(), self.time)}

# ---------------------------------------------------------------- Wayland, by the desktop's own program
class Sway:
    def __init__(self):
        if not os.environ.get('SWAYSOCK') or self.tree() is None:
            raise OSError('not sway')

    def tree(self):
        return json.loads(run('swaymsg', '-r', '-t', 'get_tree') or 'null')

    def nodes(self):
        todo, out = [self.tree() or {}], []
        while todo:
            n = todo.pop()
            todo += n.get('nodes', []) + n.get('floating_nodes', [])
            if n.get('pid') and n.get('type') in ('con', 'floating_con'):
                out.append(n)
        return out

    def windows(self):
        return {n['id']: {'title': n.get('name') or '', 'app': str(n.get('app_id') or (n.get('window_properties') or {}).get('class') or ''), 'calls': bool(n.get('urgent'))} for n in self.nodes()}

    def active(self):
        return next((n['id'] for n in self.nodes() if n.get('focused')), 0)

    def raise_(self, w):
        # (behind a window in full screen, sway shows nothing: that one leaves it)
        run('swaymsg', '[con_id=%d] focus' % w)

    def token(self):
        return {}

class Hyprland:
    def __init__(self):
        if not os.environ.get('HYPRLAND_INSTANCE_SIGNATURE') or self.ask('clients') is None:
            raise OSError('not hyprland')

    def ask(self, what):
        try:
            return json.loads(run('hyprctl', '-j', what) or 'null')
        except ValueError:
            return None

    def windows(self):
        return {c['address']: {'title': c.get('title') or '', 'app': c.get('class') or '', 'calls': False} for c in self.ask('clients') or [] if c.get('address')}

    def active(self):
        return (self.ask('activewindow') or {}).get('address', '')

    def raise_(self, w):
        run('hyprctl', '--batch', 'dispatch focuswindow address:%s ; dispatch alterzorder top,address:%s' % (w, w))

    def token(self):
        return {}

class Niri:
    def __init__(self):
        if not os.environ.get('NIRI_SOCKET') or self.ask() is None:
            raise OSError('not niri')

    def ask(self):
        try:
            return json.loads(run('niri', 'msg', '--json', 'windows') or 'null')
        except ValueError:
            return None

    def windows(self):
        return {w['id']: {'title': w.get('title') or '', 'app': w.get('app_id') or '', 'calls': bool(w.get('is_urgent'))} for w in self.ask() or []}

    def active(self):
        return next((w['id'] for w in self.ask() or [] if w.get('is_focused')), 0)

    def raise_(self, w):
        run('niri', 'msg', 'action', 'focus-window', '--id', str(w))

    def token(self):
        return {}

# ---------------------------------------------------------------- KDE Plasma
# KWin runs a small script of ours for these seconds: the next window that comes
# (or one that calls for attention) while the game is in front is made the one in use
KWIN_JS = '''
var W = workspace, had = [], done = false;
function list() { return W.windowList ? W.windowList() : W.clientList(); }
function front() { return W.activeWindow !== undefined ? W.activeWindow : W.activeClient; }
var game = front();
function up(w) {
  if (done || !w || w === game || !w.normalWindow || w.skipTaskbar || front() !== game) return;
  done = true;
  if (w.minimized) w.minimized = false;
  if (W.activeWindow !== undefined) W.activeWindow = w; else W.activeClient = w;
}
function calls(w) {
  var s = w.demandsAttentionChanged;
  if (s) s.connect(function () { if (w.demandsAttention) up(w); });
}
list().forEach(calls);
(W.windowAdded || W.clientAdded).connect(function (w) { up(w); if (!done && w) calls(w); });
'''

def kwin():
    call = lambda *a: run('dbus-send', '--session', '--print-reply', '--dest=org.kde.KWin', *a)
    name = 'havihub-front-%d' % os.getpid()
    d = tempfile.mkdtemp(prefix='havihub-front.', dir=os.environ.get('XDG_RUNTIME_DIR') or None)
    try:
        file = os.path.join(d, 'front.js')
        with open(file, 'w') as f:
            f.write(KWIN_JS)
        said = call('/Scripting', 'org.kde.kwin.Scripting.loadScript', 'string:' + file, 'string:' + name)
        number = (said or '').split('int32')[-1].strip()
        if not said or not number.isdigit():
            return False
        # (Plasma 6 and 5 have it in different places)
        if call('/Scripting/Script' + number, 'org.kde.kwin.Script.run') is None and call('/' + number, 'org.kde.kwin.Script.run') is None:
            return False
        opens()
        looking()
        return True
    finally:
        call('/Scripting', 'org.kde.kwin.Scripting.unloadScript', 'string:' + name)
        shutil.rmtree(d, ignore_errors=True)

# ----------------------------------------------------------------
def watch(desk):
    was, before = desk.active(), desk.windows()
    opens(desk.token())
    start = time.monotonic()
    while time.monotonic() - start < LOOK_FOR:
        time.sleep(0.15)
        if shown and shown.poll() is not None:
            return
        now = desk.active()
        # (nothing, on Wayland: X11 sees no more than its own windows)
        if now != was and (now or os.environ.get('WAYLAND_DISPLAY')):
            return  # in front already, or the person went somewhere else
        there = desk.windows()
        new = [w for w in there if w not in before]
        if new:
            desk.raise_(new[-1])
        elif time.monotonic() - start > 0.8:
            # one that was there and had the time to come by itself: the one
            # that calls for attention, or the one that shows it
            old = [w for w in there if w != was]
            calls = [w for w in old if there[w]['calls'] and not before[w]['calls']]
            for w in (calls or [w for w in old if looks_right(there[w])])[:1]:
                desk.raise_(w)

def main():
    desktop = os.environ.get('XDG_CURRENT_DESKTOP', '').upper()
    wayland = bool(os.environ.get('WAYLAND_DISPLAY'))
    if 'KDE' in desktop and wayland:
        try:
            kwin()
        except OSError:
            pass
        return opens()
    for d in ([Hyprland, Sway, Niri] if wayland else []) + [X11]:
        try:
            desk = d()
        except (OSError, ValueError, struct.error, IndexError):
            continue
        try:
            watch(desk)
        except (OSError, ValueError, struct.error, IndexError, KeyError, TypeError):
            pass
        break
    opens()  # (if it wasn't)

main()
if KIND == 'dialog':
    sys.exit(shown.wait() if shown else 1)
`;

module.exports = { FRONT_HELPER, FRONT_PY };
