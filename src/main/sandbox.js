// Game sandbox: the game (Java and its mods) runs isolated from the rest of
// the computer, so a malicious mod cannot read Havi Hub's accounts, browser
// data, Discord, SSH keys or other launchers' files, nor touch other
// profiles. Only the engine's game process is isolated, through the engine's
// wrapper command (Prism Launcher runs "<wrapper> <java> <args>"):
//   Linux:   bubblewrap (bwrap) with a script Havi Hub writes, see linuxScript
//   Windows: build/helper/havihub-sandbox.c (AppContainer + folder ACLs)
//
// What the game sees:
//   - its profile folder read-only (instance.cfg, mmc-pack.json…: a mod must
//     not be able to change what the engine runs outside the sandbox on the
//     next start), and its game folder (.minecraft) read-write;
//   - read-only: the engine's files, the libraries and assets every profile
//     shares, its Java, the system's libraries, fonts and drivers;
//   - optionally: the network (on by default), the Downloads folder
//     (read-only, on by default) and folders the person adds;
//   - nothing else of the person's home folder, nor other profiles.
// What the game can't do from inside, the part outside does for it: open the
// links and folders it asks for (only web pages, its folders, its pictures)
// and, on Windows, keep the mouse pointer in its window while playing.
// Each start that the sandbox can't make safe fails with an error instead of
// running the game without it.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const SANDBOX_NAME = 'havihub-sandbox';
// the AppContainer every sandboxed game runs in (Windows)
const APPCONTAINER = 'HaviHub.GameSandbox';

function supported(platform = process.platform) {
  return platform === 'linux' || platform === 'win32';
}

// ------------------------------------------------------------ wrapper command
// The engine splits its wrapper command like a shell: spaces separate
// arguments, quotes group them and, inside quotes, a backslash escapes the
// next character. Windows paths go with forward slashes (both work there).
function quoteForEngine(p, platform = process.platform) {
  const s = platform === 'win32' ? String(p).replace(/\\/g, '/') : String(p);
  return `"${s.replace(/[\\"]/g, '\\$&')}"`;
}

// "<launcher>" [--policy "<file>"] --
function wrapperPrefix({ launcher, policy, platform = process.platform }) {
  const parts = [quoteForEngine(launcher, platform)];
  if (policy) parts.push('--policy', quoteForEngine(policy, platform));
  parts.push('--');
  return parts.join(' ');
}

const PREFIX_RE = /^\s*"(?:[^"\\]|\\.)*havihub-sandbox(?:[^"\\]|\\.)*"(?:\s+--policy\s+"(?:[^"\\]|\\.)*")?\s+--(?:\s+|$)/;

// The person's own wrapper command, without Havi Hub's sandbox in front
function stripSandbox(cmd) {
  const s = cmd === undefined || cmd === null ? '' : String(cmd);
  return PREFIX_RE.test(s) ? s.replace(PREFIX_RE, '').trim() : s;
}

function hasSandbox(cmd) {
  return PREFIX_RE.test(String(cmd || ''));
}

// The sandbox part of a wrapper command ('' when it has none)
function prefixOf(cmd) {
  const m = PREFIX_RE.exec(String(cmd || ''));
  return m ? m[0].trim() : '';
}

// The sandbox first; the person's wrapper (gamemoderun, prime-run…) runs
// inside it, in front of Java
function withSandbox(userCmd, prefix) {
  const own = stripSandbox(userCmd).trim();
  if (!prefix) return own;
  return own ? `${prefix} ${own}` : prefix;
}

// ------------------------------------------------------------ settings
const DEFAULTS = { enabled: true, network: true, downloads: false, folders: [], off: [] };

function settingsOf(config) {
  const s = (config && config.sandbox) || {};
  const folders = Array.isArray(s.folders) ? s.folders.filter((f) => f && typeof f.path === 'string' && path.isAbsolute(f.path)).map((f) => ({ path: f.path, write: f.write === true })) : [];
  const off = Array.isArray(s.off) ? s.off.filter((id) => typeof id === 'string' && id) : [];
  // on unless the person turned it off, past the warning (optedOut): a
  // setting saved as off by an earlier version doesn't count
  const enabled = !(s.enabled === false && s.optedOut === true);
  return { ...DEFAULTS, ...s, enabled, network: s.network !== false, downloads: s.downloads === true, folders, off };
}

// What every sandboxed game may read (ro) or change (rw), besides its own
// profile and Java (added at each start by the launcher itself).
// opts: { dataDir, engineExe, ownEngineDir, downloadsDir, settings }
function allowedPaths({ dataDir, engineExe, ownEngineDir, downloadsDir, settings }) {
  const ro = [];
  const rw = [];
  // the engine's files: its Java launcher (NewLaunch.jar) and helpers.
  // Havi Hub's own engine: the version folder only (next to it are copies of
  // the settings and accounts, see engine.js snapshot). Another engine: only
  // the folders where it keeps its jars (its own folder may hold accounts).
  if (engineExe) {
    const exeDir = path.dirname(engineExe);
    if (ownEngineDir && isInside(engineExe, path.join(ownEngineDir, 'versions'))) {
      const rel = path.relative(path.join(ownEngineDir, 'versions'), engineExe).split(path.sep);
      ro.push(path.join(ownEngineDir, 'versions', rel[0]));
    } else {
      ro.push(path.join(exeDir, 'jars'), path.join(exeDir, 'share', 'PrismLauncher'), path.join(exeDir, '..', 'share', 'PrismLauncher'), path.join(exeDir, '..', 'Resources'));
    }
  }
  if (dataDir) {
    ro.push(path.join(dataDir, 'libraries'), path.join(dataDir, 'assets'));
  }
  if (settings.downloads && downloadsDir) ro.push(downloadsDir);
  for (const f of settings.folders) (f.write ? rw : ro).push(f.path);
  const norm = (list) => [...new Set(list.map((p) => path.resolve(p)))];
  return { ro: norm(ro), rw: norm(rw) };
}

function isInside(file, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(file));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// ------------------------------------------------------------ Linux
// (Linux paths, whatever system the tests run on)
const px = path.posix;

// POSIX shell quoting
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// The fixed part of bwrap's arguments: the system, the devices and the
// sockets a game needs (screen, graphics card, sound, controllers, Discord's
// Rich Presence), the folders allowed for every game, and nothing of the
// home folder. What the system has is looked up as it is now, so nothing a
// driver or a distribution keeps in its own place is left out.
// env/home/lstat/readdir/realpath are injectable for the tests; protect: the
// folders no path given here may contain (Havi Hub's own data).
function linuxArgs({ ro, rw, network, assetsDir, env = process.env, home = os.homedir(), lstat = safeLstat, readdir = safeReaddir, realpath = safeRealpath, readlink = safeReadlink, protect = [] }) {
  const a = [];
  const add = (...x) => a.push(...x);
  // a path, and the real one behind its links (Java and the mods often
  // take a file's real path: /home → /var/home on Fedora Atomic and Bazzite,
  // a games folder that is a link to another disk…)
  const both = (p) => {
    const r = realpath(p);
    return r && r !== p ? [p, r] : [p];
  };
  const SYSTEM = ['/usr', '/etc', '/opt', '/nix', '/gnu', '/run/current-system', '/run/opengl-driver', '/run/opengl-driver-32'];
  const inSystem = (p) => SYSTEM.some((d) => p === d || p.startsWith(`${d}/`));
  add('--die-with-parent', '--new-session', '--unshare-pid', '--unshare-uts', '--unshare-cgroup-try');
  if (!network) add('--unshare-net');
  // the system, read-only
  add('--ro-bind', '/usr', '/usr');
  for (const d of ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']) {
    const st = lstat(d);
    if (!st) continue;
    if (st.isSymbolicLink()) add('--symlink', readlink(d), d);
    else if (st.isDirectory()) add('--ro-bind', d, d);
  }
  add('--ro-bind', '/etc', '/etc');
  for (const d of ['/opt', '/nix', '/gnu', '/run/current-system', '/run/opengl-driver', '/run/opengl-driver-32', '/run/systemd/resolve', '/run/NetworkManager', '/run/resolvconf', '/run/netconfig', '/run/connman', '/run/udev', '/var/lib/alternatives', '/etc/alternatives', '/var/cache/fontconfig']) add('--ro-bind-try', d, d);
  // /var/run is a link to /run on most systems (and /etc/resolv.conf may lead there)
  const varRun = lstat('/var/run');
  if (varRun && varRun.isSymbolicLink()) add('--symlink', readlink('/var/run'), '/var/run');
  add('--tmpfs', '/var/tmp');
  // system files that are links to somewhere else (the DNS servers, the
  // certificates, the time zone): where they lead, so the internet and the
  // servers' names work
  for (const f of ['/etc/resolv.conf', '/etc/hosts', '/etc/localtime', '/etc/machine-id', '/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/certs/java/cacerts']) {
    const r = realpath(f);
    if (r && r !== f && !inSystem(r) && !r.startsWith('/run/user/')) add('--ro-bind-try', r, r);
  }
  // NVIDIA's daemons (persistenced, the X driver's socket)
  for (const n of readdir('/run').filter((n) => /^nvidia/.test(n)).sort()) add('--ro-bind-try', `/run/${n}`, `/run/${n}`);
  add('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/dev/shm');
  // the graphics card (Mesa: /dev/dri; NVIDIA: /dev/nvidia*, /dev/nvidia-caps;
  // ARM boards: mali, pvr…; buffers shared with the screen: dma_heap,
  // udmabuf), sound and game controllers
  add('--dev-bind-try', '/dev/dri', '/dev/dri');
  for (const n of readdir('/dev').filter((n) => /^(nvidia|mali|pvr|galcore|kfd$|dma_heap$|udmabuf$)/.test(n)).sort()) add('--dev-bind-try', `/dev/${n}`, `/dev/${n}`);
  add('--dev-bind-try', '/dev/snd', '/dev/snd', '--dev-bind-try', '/dev/input', '/dev/input');
  // what drivers and Java read about the hardware (the card, its driver's
  // settings in /sys/module, the processor, huge pages)
  for (const d of ['/sys/dev', '/sys/devices', '/sys/bus', '/sys/class', '/sys/block', '/sys/module', '/sys/kernel/mm/transparent_hugepage']) add('--ro-bind-try', d, d);
  // a private, empty /tmp and home folder
  add('--tmpfs', '/tmp');
  if (home && home !== '/') {
    add('--tmpfs', home);
    const realHome = realpath(home);
    if (realHome && realHome !== home && realHome !== '/') add('--tmpfs', realHome);
  }
  // X11 and Wayland
  add('--ro-bind-try', '/tmp/.X11-unix', '/tmp/.X11-unix');
  if (env.XAUTHORITY && px.isAbsolute(env.XAUTHORITY)) add('--ro-bind-try', env.XAUTHORITY, env.XAUTHORITY);
  else if (home) add('--ro-bind-try', px.join(home, '.Xauthority'), px.join(home, '.Xauthority'));
  const run = env.XDG_RUNTIME_DIR && px.isAbsolute(env.XDG_RUNTIME_DIR) ? env.XDG_RUNTIME_DIR : '';
  if (run) {
    add('--perms', '0700', '--dir', run);
    const wl = env.WAYLAND_DISPLAY || 'wayland-0';
    const sock = px.isAbsolute(wl) ? wl : px.join(run, wl);
    add('--ro-bind-try', sock, sock);
    for (const s of ['pulse/native', 'pipewire-0']) add('--ro-bind-try', px.join(run, s), px.join(run, s));
    // Discord's Rich Presence (its socket only: not Discord's data)
    for (let i = 0; i < 10; i++) {
      for (const d of ['', 'app/com.discordapp.Discord', 'snap.discord']) {
        const s = px.join(run, d, `discord-ipc-${i}`);
        add('--ro-bind-try', s, s);
      }
    }
  }
  // a sound server somewhere else
  const pulse = /^unix:(\/.+)$/.exec(String(env.PULSE_SERVER || ''));
  if (pulse) add('--ro-bind-try', pulse[1], pulse[1]);
  if (env.PIPEWIRE_REMOTE && px.isAbsolute(env.PIPEWIRE_REMOTE)) add('--ro-bind-try', env.PIPEWIRE_REMOTE, env.PIPEWIRE_REMOTE);
  if (home) {
    // read-only, the person's settings for sound, graphics drivers, fonts,
    // the mouse pointer and the keyboard (not their data): the sound server's
    // cookie, OpenAL and ALSA, Mesa (.drirc), Vulkan layers (MangoHud…),
    // fonts, pointer themes (without them the pointer can't be drawn) and
    // compose-key sequences
    for (const f of ['.config/pulse/cookie', '.asoundrc', '.alsoftrc', '.config/alsoft.conf', '.drirc', '.config/vulkan', '.local/share/vulkan', '.config/MangoHud', '.config/fontconfig', '.local/share/fonts', '.fonts', '.icons', '.local/share/icons', '.XCompose']) add('--ro-bind-try', px.join(home, f), px.join(home, f));
  }
  // drivers, Vulkan layers and libraries that the person's environment
  // points to (a Mesa of their own, an ICD file…), read-only
  for (const p of envPaths(env)) {
    if (inSystem(p) || !safeToGive(p, home, protect, realpath)) continue;
    add('--ro-bind-try', p, p);
  }
  for (const p of ro) for (const q of both(p)) add('--ro-bind-try', q, q);
  // Minecraft keeps the skins it downloads next to the assets: a private
  // folder for each game (the shared one stays read-only)
  if (assetsDir) for (const q of both(px.join(assetsDir, 'skins'))) add('--tmpfs', q);
  for (const p of rw) for (const q of both(p)) add('--bind-try', q, q);
  // no way to talk to the desktop session or the person's keys
  for (const v of ['DBUS_SESSION_BUS_ADDRESS', 'DBUS_SYSTEM_BUS_ADDRESS', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GPG_AGENT_INFO', 'SESSION_MANAGER', 'TMPDIR', 'GNOME_KEYRING_CONTROL']) add('--unsetenv', v);
  return a;
}

// The paths that the environment's graphics, sound and library variables name
const ENV_PATHS = ['LD_LIBRARY_PATH', 'LD_PRELOAD', 'LIBGL_DRIVERS_PATH', 'LIBVA_DRIVERS_PATH', 'GBM_BACKENDS_PATH', 'VK_ICD_FILENAMES', 'VK_DRIVER_FILES', 'VK_ADD_DRIVER_FILES', 'VK_LAYER_PATH', 'VK_ADD_LAYER_PATH', '__EGL_VENDOR_LIBRARY_FILENAMES', '__EGL_VENDOR_LIBRARY_DIRS', 'XCURSOR_PATH', 'ALSOFT_CONF', 'MANGOHUD_CONFIGFILE'];
function envPaths(env) {
  const out = [];
  for (const k of ENV_PATHS) {
    for (const p of String(env[k] || '').split(/[:\s]+/)) if (p && px.isAbsolute(p)) out.push(px.normalize(p).replace(/\/+$/, '') || '/');
  }
  return [...new Set(out)];
}

// Folders of the home folder with the person's keys, passwords, browsers'
// sessions and accounts (Steam's included): never in the sandbox, even if a
// variable names one of them or a folder that holds one. (Steam's libraries
// and overlay, in its own subfolders, still can be: a game started from
// Steam keeps them.)
const PRIVATE = ['.ssh', '.gnupg', '.pki', '.password-store', '.mozilla', '.librewolf', '.waterfox', '.thunderbird', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.config/vivaldi', '.config/opera', '.config/discord', '.config/Signal', '.config/keepassxc', '.config/Bitwarden', '.config/gh', '.config/rclone', '.local/share/keyrings', '.local/share/kwalletd', '.local/share/Steam/config', '.local/share/Steam/userdata', '.steam/steam/config', '.steam/steam/userdata', '.var/app/com.valvesoftware.Steam/.local/share/Steam/config', '.var/app/com.valvesoftware.Steam/.local/share/Steam/userdata', '.var/app/org.mozilla.firefox', '.var/app/com.google.Chrome', '.var/app/org.chromium.Chromium', '.var/app/com.brave.Browser', '.var/app/com.discordapp.Discord', '.aws', '.kube', '.docker', '.netrc', '.git-credentials'];

// Not the home folder, nor a folder above it, nor one of its first-level
// folders (~/.config, ~/.local: they hold every app's data), nor a folder
// that holds Havi Hub's own data or the person's private data (PRIVATE).
// Where a link leads counts too.
function safeToGive(p, home, protect, realpath = safeRealpath) {
  if (p === '/' || !px.isAbsolute(p)) return false;
  const real = realpath(p);
  for (const q of real && real !== p ? [p, real] : [p]) {
    if (q === '/') return false;
    if (home) {
      if (q === home || home.startsWith(`${q}/`)) return false;
      if (q.startsWith(`${home}/`) && px.relative(home, q).split('/').length < 2) return false;
      if (q.startsWith(`${home}/.local/`) && px.relative(home, q).split('/').length < 3) return false;
      for (const d of PRIVATE.map((f) => px.join(home, f))) {
        if (q === d || q.startsWith(`${d}/`) || d.startsWith(`${q}/`)) return false;
      }
    }
    if (protect.some((d) => d && (q === d || String(d).startsWith(`${q}/`)))) return false;
  }
  return true;
}

function safeLstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return '';
  }
}

function safeReadlink(p) {
  try {
    return fs.readlinkSync(p);
  } catch {
    return '';
  }
}

function safeReaddir(p) {
  try {
    return fs.readdirSync(p);
  } catch {
    return [];
  }
}

// The wrapper the engine runs: adds the profile (read-only), its game folder
// (read-write) and the Java it starts, then runs everything after "--" in
// the sandbox. Profiles the person took out of the sandbox run as they are.
// shims: a folder with the programs put first on the game's PATH (xdg-open,
// see OPEN_SHIM); open: the folders the game may ask to open besides its own.
function linuxScript({ bwrap = 'bwrap', args, off = [], shims = '', open = [] }) {
  const fixed = args.map(shq).join(' \\\n  ');
  const skip = off.length ? `case "\${INST_ID:-}" in\n  ${off.map(shq).join('|')}) exec "$@" ;;\nesac\n` : '';
  const openDirs = open.map(shq).join(' ');
  return `#!/bin/sh
# Havi Hub: runs the game in a sandbox (bubblewrap). Written by Havi Hub at
# every start; changes made here are lost.
[ "\${1:-}" = "--" ] && shift
${skip}if [ -z "\${INST_DIR:-}" ] || [ -z "\${INST_MC_DIR:-}" ]; then
  echo "Havi Hub: the sandbox did not get the profile's folders (INST_DIR, INST_MC_DIR); the game was not started." >&2
  exit 1
fi
# the Java being started (and the folder it really is in, behind links)
java=""
for a in "$@"; do
  case "$a" in */bin/java|*/bin/javaw) java="$a"; break ;; esac
done
[ -n "$java" ] || java="\${INST_JAVA:-}"
jhome=/nonexistent-havihub
jreal=/nonexistent-havihub
jhreal=/nonexistent-havihub
case "$java" in
  */bin/*)
    jhome="\${java%/bin/*}"
    r=$(readlink -f -- "$java" 2>/dev/null) && case "$r" in */bin/*) jreal="\${r%/bin/*}" ;; esac
    r=$(readlink -f -- "$jhome" 2>/dev/null) && jhreal="$r"
    ;;
esac
# a Java folder that is a link (like the ones of SDKMAN! or of setup-java):
# the link is made again in the sandbox, pointing to the folder it leads to
# (a folder can't be mounted on a link)
if [ -L "$jhome" ]; then
  set -- --symlink "$(readlink -- "$jhome")" "$jhome" -- "$@"
else
  set -- --ro-bind-try "$jhome" "$jhome" -- "$@"
fi
mkdir -p -- "$INST_MC_DIR" 2>/dev/null
# the profile's folders where they really are, behind links (/home → /var/home…)
ireal=$(readlink -f -- "$INST_DIR" 2>/dev/null) || ireal="$INST_DIR"
mreal=$(readlink -f -- "$INST_MC_DIR" 2>/dev/null) || mreal="$INST_MC_DIR"

# Links and folders the game asks to open ("Abrir carpeta de paquetes de
# recursos", a link in the chat, a screenshot): its xdg-open hands them over
# through a pipe, and they are opened from here, outside the sandbox, only if
# they are a web page, a folder the game may use, or a picture or text file
# in its game folder: never a program.
inside() {
  case "$1/" in "$2"/*) return 0 ;; esac
  return 1
}
open_for_game() {
  u=$1
  case "$u" in
    *[[:cntrl:]]*) return ;;
    http://*|https://*)
      case "$u" in *[[:space:]\\"\\'\\\`\\\\\\<\\>]*) return ;; esac
      opened=1
      xdg-open "$u" >/dev/null 2>&1 &
      return ;;
    file://*) p=\${u#file://} ;;
    file:*) p=\${u#file:} ;;
    /*) p=$u ;;
    *) return ;;
  esac
  case "$p" in /*) ;; *) return ;; esac
  p=$(printf '%s' "$p" | LC_ALL=C awk 'BEGIN { for (i = 0; i < 256; i++) h[sprintf("%02x", i)] = i }
    { s = $0; o = ""; while (match(s, /%[0-9A-Fa-f][0-9A-Fa-f]/)) { o = o substr(s, 1, RSTART - 1) sprintf("%c", h[tolower(substr(s, RSTART + 1, 2))]); s = substr(s, RSTART + 3) } printf "%s", o s }')
  case "$p" in *[[:cntrl:]]*) return ;; esac
  r=$(readlink -f -- "$p" 2>/dev/null) || return
  if [ -d "$r" ]; then
    ok=""
    for d in "$mreal" "$ireal" ${openDirs}; do
      inside "$r" "$d" && ok=1
    done
    [ -n "$ok" ] || return
    opened=1
    xdg-open "$r" >/dev/null 2>&1 &
    return
  fi
  [ -f "$r" ] || return
  # Opened once, then checked and copied from
  # what was opened: the game can't put a link in the way between the check
  # and the copy
  exec 8<"$r" 2>/dev/null || return
  r=$(readlink -- /proc/self/fd/8 2>/dev/null) || { exec 8<&-; return; }
  if [ "$(stat -L -c %F -- /proc/self/fd/8 2>/dev/null)" != "regular file" ] || ! inside "$r" "$mreal"; then exec 8<&-; return; fi
  case "$r" in
    *.png|*.PNG) kind=png ;;
    *.jpg|*.JPG|*.jpeg|*.JPEG) kind=jpg ;;
    *.gif|*.GIF) kind=gif ;;
    *.txt|*.log) kind=text ;;
    *) exec 8<&-; return ;;
  esac
  # A copy out of the game's reach, of what is checked and opened: the game
  # can't change it or turn it into a link afterwards, and it can't be run
  # (no execute permission). It must really be what its name says: a picture
  # by its first bytes; a text that is not a script nor a desktop launcher
  # (some file managers go by the contents, not by the name).
  view=$(mktemp -d "\${XDG_RUNTIME_DIR:-/tmp}/havihub-view.XXXXXX" 2>/dev/null) || { exec 8<&-; return; }
  f="$view/\${r##*/}"
  if ! head -c 67108864 <&8 >"$f" 2>/dev/null || [ -L "$f" ] || [ ! -f "$f" ]; then exec 8<&-; rm -rf -- "$view"; return; fi
  exec 8<&-
  chmod 600 -- "$f"
  head=$(head -c 8 -- "$f" | od -An -tx1 | tr -d ' \\n')
  case "$kind:$head" in
    png:89504e470d0a1a0a|jpg:ffd8ff*|gif:47494638*) ;;
    text:2321*) rm -rf -- "$view"; return ;;
    text:*) if grep -qs '^[[:space:]]*\\[Desktop Entry\\]' "$f"; then rm -rf -- "$view"; return; fi ;;
    *) rm -rf -- "$view"; return ;;
  esac
  opened=1
  xdg-open "$f" >/dev/null 2>&1 &
}
ipc=""
shims=${shq(shims)}
if [ -n "$shims" ] && [ -d "$shims" ] && command -v xdg-open >/dev/null 2>&1; then
  ipc=$(mktemp -d "\${XDG_RUNTIME_DIR:-/tmp}/havihub-open.XXXXXX" 2>/dev/null) && mkfifo -m 600 "$ipc/open" 2>/dev/null || ipc=""
fi
if [ -n "$ipc" ]; then
  # this script keeps the pipe open while the game runs: when both end, the
  # reader gets to its end and cleans up
  exec 9<>"$ipc/open"
  (
    exec 9>&-
    # a few at once, then one every 3 seconds: a mod can't flood the
    # desktop with windows (what is refused doesn't count)
    tokens=5
    last=$(date +%s)
    while IFS= read -r uri; do
      now=$(date +%s)
      add=$(( (now - last) / 3 ))
      if [ "$add" -gt 0 ]; then
        tokens=$((tokens + add))
        last=$((last + add * 3))
        [ "$tokens" -gt 5 ] && tokens=5 && last=$now
      fi
      [ "$tokens" -gt 0 ] || continue
      opened=""
      open_for_game "$uri"
      [ -n "$opened" ] && tokens=$((tokens - 1))
    done <"$ipc/open"
    rm -rf -- "$ipc"
  ) </dev/null >/dev/null 2>&1 &
  # in the sandbox, only the pipe (not the folder it is in)
  set -- --ro-bind "$shims" /run/havihub/bin --bind "$ipc/open" /run/havihub/ipc/open --setenv PATH "/run/havihub/bin:\${PATH:-/usr/bin:/bin}" "$@"
fi
# copies opened for an earlier game (see open_for_game), after a while
find "\${XDG_RUNTIME_DIR:-/tmp}" -maxdepth 1 -name 'havihub-view.*' -mmin +720 -exec rm -rf -- {} + 2>/dev/null
# Files shared with other profiles (hard links to Havi Hub's store of mods,
# see contentStore.js): read-only in here, at both of the game folder's
# paths. Written to, they would change every profile's copy. (A mount can't
# be renamed, removed or linked again from inside.)
for d in mods resourcepacks shaderpacks; do
  for f in "$mreal/$d"/*; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    n=$(stat -c %h -- "$f" 2>/dev/null) || continue
    [ "$n" -gt 1 ] 2>/dev/null || continue
    set -- --ro-bind "$f" "$f" "$@"
    g="$INST_MC_DIR/$d/\${f##*/}"
    [ "$g" = "$f" ] || set -- --ro-bind "$g" "$g" "$@"
  done
done
echo "Havi Hub: the game runs in a sandbox (bubblewrap)." >&2
${shq(bwrap)} \\
  ${fixed} \\
  --ro-bind "$ireal" "$ireal" \\
  --ro-bind "$INST_DIR" "$INST_DIR" \\
  --bind "$mreal" "$mreal" \\
  --bind "$INST_MC_DIR" "$INST_MC_DIR" \\
  --ro-bind-try "$jreal" "$jreal" \\
  --ro-bind-try "$jhreal" "$jhreal" \\
  --chdir "$INST_MC_DIR" \\
  "$@" 9>&-
code=$?
exec 9>&-
exit $code
`;
}

// The game's xdg-open: hands what it is given to the wrapper, outside the
// sandbox (see linuxScript)
const OPEN_SHIM = `#!/bin/sh
# Havi Hub: links and folders are opened from outside the sandbox
[ -p /run/havihub/ipc/open ] || exit 1
for a in "$@"; do
  case "$a" in -*) ;; *) printf '%s\\n' "$a" >/run/havihub/ipc/open; exit 0 ;; esac
done
exit 1
`;

// bwrap on PATH (or next to the usual places), or ''
function findBwrap(env = process.env) {
  const dirs = String(env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .concat(['/usr/bin', '/bin', '/usr/local/bin']);
  for (const d of dirs) {
    const p = path.join(d, 'bwrap');
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* next */
    }
  }
  return '';
}

// Whether bubblewrap can make a sandbox on this computer: installed, and
// allowed to create user namespaces (some systems turn that off).
function checkLinux({ bwrap = findBwrap() } = {}) {
  return new Promise((resolve) => {
    if (!bwrap) return resolve({ ok: false, reason: 'missing' });
    execFile(bwrap, ['--unshare-pid', '--die-with-parent', '--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', 'true'], { timeout: 10000 }, (err, _out, stderr) => {
      if (err) resolve({ ok: false, reason: 'blocked', bwrap, detail: String(stderr || err.message).trim().slice(0, 300) });
      else resolve({ ok: true, bwrap });
    });
    return undefined;
  });
}

// ------------------------------------------------------------ Windows
// The policy the helper reads: one "key<TAB>value" per line.
function windowsPolicy({ ro, rw, network, assetsDir, off = [], name = APPCONTAINER }) {
  const lines = [`name\t${name}`, `net\t${network ? 1 : 0}`];
  for (const p of ro) lines.push(`ro\t${p}`);
  if (assetsDir) lines.push(`rw\t${path.join(assetsDir, 'skins')}`);
  for (const p of rw) lines.push(`rw\t${p}`);
  for (const id of off) lines.push(`off\t${id}`);
  return `${lines.join('\r\n')}\r\n`;
}

// ------------------------------------------------------------ writing it
// Writes the launcher (Linux script) or the policy (Windows) into
// <dir> and returns the wrapper command prefix for the engine.
// opts: { dir, platform, helperExe (Windows), bwrap (Linux), settings, paths: { ro, rw }, assetsDir, protect (Linux: folders never given) }
async function writeSandbox({ dir, platform = process.platform, helperExe, bwrap, settings, paths, assetsDir, env, home, protect = [] }) {
  await fsp.mkdir(dir, { recursive: true });
  if (platform === 'linux') {
    const script = path.join(dir, `${SANDBOX_NAME}.sh`);
    const args = linuxArgs({ ro: paths.ro, rw: paths.rw, network: settings.network, assetsDir, env, home, protect: [...protect, path.dirname(dir)] });
    const shims = path.join(dir, 'bin');
    await fsp.mkdir(shims, { recursive: true });
    await writeIfChanged(path.join(shims, 'xdg-open'), OPEN_SHIM, 0o755);
    const open = [...paths.ro, ...paths.rw].filter((p) => !(assetsDir && (p === path.dirname(assetsDir) || isInside(p, path.dirname(assetsDir)) || isInside(assetsDir, p))) || settings.folders.some((f) => f.path === p));
    await writeIfChanged(script, linuxScript({ bwrap: bwrap || 'bwrap', args, off: settings.off, shims, open: open.concat(paths.rw).filter((p, i, a) => a.indexOf(p) === i) }), 0o755);
    return wrapperPrefix({ launcher: script, platform });
  }
  if (platform === 'win32') {
    if (!helperExe) return '';
    const policy = path.join(dir, `${SANDBOX_NAME}.txt`);
    await writeIfChanged(policy, windowsPolicy({ ro: paths.ro, rw: paths.rw, network: settings.network, assetsDir, off: settings.off }));
    return wrapperPrefix({ launcher: helperExe, policy, platform });
  }
  return '';
}

async function writeIfChanged(file, text, mode) {
  const old = await fsp.readFile(file, 'utf8').catch(() => null);
  if (old !== text) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, text, mode ? { mode } : undefined);
    await fsp.rename(tmp, file);
  }
  if (mode) await fsp.chmod(file, mode).catch(() => {});
}

module.exports = {
  SANDBOX_NAME,
  APPCONTAINER,
  supported,
  quoteForEngine,
  wrapperPrefix,
  stripSandbox,
  hasSandbox,
  prefixOf,
  withSandbox,
  settingsOf,
  allowedPaths,
  isInside,
  linuxArgs,
  linuxScript,
  OPEN_SHIM,
  findBwrap,
  checkLinux,
  windowsPolicy,
  writeSandbox,
};
