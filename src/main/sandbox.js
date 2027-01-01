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
//   - optionally: the network (all of it by default; or, on Linux, servers
//     and LAN without web pages: Landlock closes the web ports and a proxy
//     outside lets through only Mojang's and Microsoft's), the Downloads folder
//     (read-only, off by default) and folders the person adds;
//   - sound through a sound server of its own that can't record, and no
//     camera, USB devices, disks or the computer's identity: each of them
//     only for a profile given it (by the person in its options, or a
//     verified voice chat mod the microphone: see modperms.js);
//   - nothing else of the person's home folder, nor other profiles.
// And the process itself: no Java agents (-javaagent… in its arguments or in
// JAVA_TOOL_OPTIONS and the like: the Security Manager is gone, see
// prism/launchsettings.js), none of the environment's keys for other
// services, limits on its memory, processor and tasks (a systemd scope on
// Linux, the Job Object on Windows) and, on Linux, bubblewrap's own (a PID
// namespace, no_new_privs, no capabilities) plus a seccomp filter (seccomp.js).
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
const seccomp = require('./seccomp');
const { FRONT_HELPER, FRONT_PY } = require('./infront');
const { VIDEO, PICTURE, SOUND, DATA, KINDS } = require('../shared/exportkinds');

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
const DEFAULTS = { enabled: true, network: true, networkMode: 'all', limits: true, downloads: false, exports: true, folders: [], off: [] };
// The game's network: everything ('all'), servers and LAN but no web pages
// ('games', Linux: see GUARD_PY), or nothing ('none')
const NET_MODES = ['all', 'games', 'none'];

function settingsOf(config) {
  const s = (config && config.sandbox) || {};
  const folders = Array.isArray(s.folders) ? s.folders.filter((f) => f && typeof f.path === 'string' && path.isAbsolute(f.path)).map((f) => ({ path: f.path, write: f.write === true })) : [];
  const off = Array.isArray(s.off) ? s.off.filter((id) => typeof id === 'string' && id) : [];
  // on unless the person turned it off, past the warning (optedOut): a
  // setting saved as off by an earlier version doesn't count
  const enabled = !(s.enabled === false && s.optedOut === true);
  // what each profile was given (Opciones del perfil → Sandbox → Permisos)
  const allow = require('./modperms').cleanAllow(s.allow);
  // (a setting from before the network modes: on or off)
  const networkMode = NET_MODES.includes(s.networkMode) ? s.networkMode : s.network === false ? 'none' : 'all';
  // a profile's own network, instead of the general one (Opciones del perfil)
  const netProfile = {};
  for (const [id, m] of Object.entries(s.netProfile && typeof s.netProfile === 'object' ? s.netProfile : {})) if (id && NET_MODES.includes(m)) netProfile[id] = m;
  return { ...DEFAULTS, ...s, enabled, networkMode, network: networkMode !== 'none', netProfile, limits: s.limits !== false, downloads: s.downloads === true, exports: s.exports !== false, folders, off, allow };
}

// The network a profile's game gets: its own, or the general one
function netModeOf(settings, id) {
  const own = settings && settings.netProfile && id ? settings.netProfile[id] : null;
  return NET_MODES.includes(own) ? own : (settings && settings.networkMode) || 'all';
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
      ro.push(path.join(exeDir, 'jars'), ...engineShare(path.join(exeDir, 'share', 'PrismLauncher')), ...engineShare(path.join(exeDir, '..', 'share', 'PrismLauncher')), path.join(exeDir, '..', 'Resources'));
    }
  }
  if (dataDir) {
    ro.push(path.join(dataDir, 'libraries'), path.join(dataDir, 'assets'));
  }
  if (settings.downloads && downloadsDir && !holdsHome(downloadsDir)) ro.push(downloadsDir);
  for (const f of settings.folders) (f.write ? rw : ro).push(f.path);
  const norm = (list) => [...new Set(list.map((p) => path.resolve(p)))];
  return { ro: norm(ro), rw: norm(rw) };
}

// The engine's share/PrismLauncher. Of one installed in ~/.local (its program in
// ~/.local/bin), that is also where it keeps the accounts and the profiles: then,
// its jars and nothing else.
function engineShare(dir) {
  if (!['accounts.json', 'prismlauncher.cfg', 'instances'].some((n) => fs.existsSync(path.join(dir, n)))) return [dir];
  return [path.join(dir, 'jars'), ...safeReaddir(dir).filter((n) => /\.jar$/i.test(n)).sort().map((n) => path.join(dir, n))];
}

// The home folder, or one it is in: some systems have no Downloads folder of
// their own and say it is the home, which a game must never see whole
function holdsHome(dir, home = os.homedir()) {
  const pairs = [[path.resolve(home), path.resolve(dir)], [safeRealpath(home), safeRealpath(dir)]];
  return pairs.some(([h, d]) => Boolean(h && d) && (h === d || isInside(h, d)));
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
// env/home/lstat/readdir/realpath/readFile are injectable for the tests; protect: the
// folders no path given here may contain (Havi Hub's own data); files: what
// the game sees instead of the system's own (see sandboxFiles).
function linuxArgs({ ro, rw, network, assetsDir, env = process.env, home = os.homedir(), lstat = safeLstat, readdir = safeReaddir, realpath = safeRealpath, readlink = safeReadlink, readFile = safeReadFile, protect = [], files = null }) {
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
  // (no capabilities, also for who runs Havi Hub as root: bubblewrap leaves root's)
  add('--die-with-parent', '--new-session', '--unshare-pid', '--unshare-uts', '--unshare-cgroup-try', '--cap-drop', 'ALL');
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
  // of udev's notes on each device (names, serial numbers, the disks' IDs and
  // labels), only those of the screen, sound and controllers
  if (files && readdir('/run/udev/data').length) {
    add('--tmpfs', '/run/udev/data');
    for (const n of readdir('/run/udev/data').filter((n) => UDEV_KEEP.test(n)).sort()) add('--ro-bind-try', `/run/udev/data/${n}`, `/run/udev/data/${n}`);
  }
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
  // Who uses this computer and what is in it: the game sees only the person's
  // own user (Java asks for its name and home), a made-up machine ID, and
  // nothing of the disks, the swap or how the system starts
  if (files) {
    add('--ro-bind', files.passwd, '/etc/passwd', '--ro-bind', files.group, '/etc/group');
    if (lstat('/etc/machine-id')) add('--ro-bind', files.machineId, '/etc/machine-id');
    for (const f of ['/etc/fstab', '/etc/crypttab', '/etc/subuid', '/etc/subgid', '/proc/cmdline', '/proc/partitions', '/proc/swaps', '/proc/diskstats']) if (lstat(f)) add('--ro-bind', files.empty, f);
  }
  // the graphics card (Mesa: /dev/dri; NVIDIA: /dev/nvidia*, /dev/nvidia-caps;
  // ARM boards: mali, pvr…; buffers shared with the screen: dma_heap,
  // udmabuf), sound and game controllers
  add('--dev-bind-try', '/dev/dri', '/dev/dri');
  for (const n of readdir('/dev').filter((n) => /^(nvidia|mali|pvr|galcore|kfd$|dma_heap$|udmabuf$)/.test(n)).sort()) add('--dev-bind-try', `/dev/${n}`, `/dev/${n}`);
  // the sound cards, but not their recording devices (pcmC<card>D<n>c: the
  // microphones); the wrapper adds them for a voice chat mod. No cameras
  // (/dev/video*, /dev/media*)
  for (const n of readdir('/dev/snd').filter((n) => !/^pcmC\d+D\d+c$/.test(n)).sort()) add('--dev-bind-try', `/dev/snd/${n}`, `/dev/snd/${n}`);
  // the game controllers, not the keyboards nor the mice: those have what the
  // person types in every window (the game gets its own keys from the screen)
  for (const d of controllers({ readdir, readFile })) add('--dev-bind-try', d, d);
  // what drivers and Java read about the hardware (the card, its driver's
  // settings in /sys/module, the processor, huge pages)
  for (const d of ['/sys/dev', '/sys/devices', '/sys/bus', '/sys/module', '/sys/kernel/mm/transparent_hugepage']) add('--ro-bind-try', d, d);
  // of the device classes, the screen's, the sound's and the controllers':
  // not the disks (/sys/block, block, nvme…), the network cards nor the
  // computer's model (dmi)
  for (const c of readdir('/sys/class').filter((c) => SYS_CLASSES.includes(c)).sort()) add('--ro-bind-try', `/sys/class/${c}`, `/sys/class/${c}`);
  if (files) for (const d of hiddenHardware({ readdir, realpath, exists: (p) => Boolean(lstat(p)) })) add('--tmpfs', d);
  // nor the names and serial numbers of the USB devices (a phone, a camera,
  // a memory stick…)
  if (files) {
    for (const d of readdir('/sys/bus/usb/devices').sort()) {
      const real = realpath(`/sys/bus/usb/devices/${d}`);
      if (!real || !real.startsWith('/sys/devices/')) continue;
      for (const a of ['product', 'manufacturer', 'serial']) if (lstat(`${real}/${a}`)) add('--ro-bind', files.empty, `${real}/${a}`);
    }
  }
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
    // the sound server: the wrapper gives one of the game's own (see
    // linuxScript). Not PipeWire's socket: through it a program reaches the
    // microphones and the cameras
    // Discord's Rich Presence (its socket only: not Discord's data)
    for (let i = 0; i < 10; i++) {
      for (const d of ['', 'app/com.discordapp.Discord', 'snap.discord']) {
        const s = px.join(run, d, `discord-ipc-${i}`);
        add('--ro-bind-try', s, s);
      }
    }
  }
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
  for (const v of ['DBUS_SESSION_BUS_ADDRESS', 'DBUS_SYSTEM_BUS_ADDRESS', 'PIPEWIRE_REMOTE', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GPG_AGENT_INFO', 'SESSION_MANAGER', 'TMPDIR', 'GNOME_KEYRING_CONTROL']) add('--unsetenv', v);
  return a;
}

// The controllers' devices in /dev/input: js* (only joysticks have one) and,
// of the event* ones, those that say they have a controller's buttons and
// sticks and none of a keyboard's keys (their bits, as the kernel writes them
// in /sys: words in hexadecimal, the highest first). One that can't be read
// is not given.
function controllers({ readdir = safeReaddir, readFile = safeReadFile, wordBits = ['ia32', 'arm'].includes(process.arch) ? 32 : 64 } = {}) {
  const bits = (text) => {
    const words = /^[0-9a-f]+(\s+[0-9a-f]+)*$/i.test(text.trim()) ? text.trim().split(/\s+/).reverse() : [];
    const value = words.reduce((v, w, i) => v | (BigInt(`0x${w}`) << BigInt(i * wordBits)), 0n);
    return (from, to = from) => ((value >> BigInt(from)) & ((1n << BigInt(to - from + 1)) - 1n)) !== 0n;
  };
  const isController = (n) => {
    const at = `/sys/class/input/${n}/device/capabilities`;
    const key = bits(readFile(`${at}/key`));
    const abs = bits(readFile(`${at}/abs`));
    // (keys 2 to 88: numbers, letters, the numeric keypad; 0x120 to 0x13f: a
    // joystick's and a gamepad's buttons; 0x220 to 0x223: the D-pad; axes: the
    // stick's X and Y, and the hat's)
    return !key(2, 88) && key(0x120, 0x13f) && (abs(0, 1) || abs(16, 17) || key(0x220, 0x223));
  };
  return readdir('/dev/input')
    .filter((n) => /^js\d+$/.test(n) || (/^event\d+$/.test(n) && isController(n)))
    .sort()
    .map((n) => `/dev/input/${n}`);
}

// The device classes a game uses (/sys/class): the screen, sound, controllers
const SYS_CLASSES = ['drm', 'graphics', 'input', 'sound', 'hidraw', 'dma_heap', 'hwmon', 'thermal'];
// udev's notes kept (/run/udev/data): input (13), sound (116), graphics (226)
const UDEV_KEEP = /^(c13:|c116:|c226:|\+input:|\+sound:|\+drm:|\+hid:|\+pci:)/;

// The folders in /sys/devices that tell about the disks (their model, serial
// number, size, partitions) and the network cards (their addresses), and the
// computer's model and serial numbers (dmi), the cameras: hidden. For a disk
// on a controller (NVMe, SATA, USB) the controller's own folder; the virtual
// disks (zram, loop) and NVMe's subsystems (model, serial number) whole.
function hiddenHardware({ readdir = safeReaddir, realpath = safeRealpath, exists } = {}) {
  const by = hiddenHardwareByKind({ readdir, realpath, exists });
  return outermost([...by.disks, ...by.identity, ...by.camera]);
}

// (a folder inside another hidden one needs nothing of its own)
function outermost(dirs) {
  const list = [...new Set(dirs)].filter((d) => d !== '/sys/devices' && d !== '/sys/devices/virtual');
  return list.filter((d) => !list.some((o) => o !== d && d.startsWith(`${o}/`))).sort();
}

// The same folders, by what they tell: the disks, the computer's identity
// (its model, the network cards' addresses) and the cameras; a profile given
// one of them (sandbox.allow) gets those back
function hiddenHardwareByKind({ readdir = safeReaddir, realpath = safeRealpath, exists = (p) => Boolean(safeLstat(p)) } = {}) {
  // (only what this computer has: bubblewrap can't hide a folder that isn't
  // there, /sys being read-only, and the game wouldn't start. Virtual
  // machines, ARM boards and containers often have no dmi, nvme-subsystem…)
  const there = (list) => list.filter((d) => exists(d));
  const disks = new Set(there(['/sys/devices/virtual/block', '/sys/devices/virtual/nvme-subsystem']));
  const identity = new Set(there(['/sys/devices/virtual/dmi']));
  const camera = new Set();
  for (const b of readdir('/sys/block')) {
    const real = realpath(`/sys/block/${b}`);
    if (!real || !real.startsWith('/sys/devices/')) continue;
    if (real.startsWith('/sys/devices/virtual/')) disks.add(real);
    else if (real.includes('/block/')) disks.add(real.slice(0, real.indexOf('/block/')));
    else disks.add(px.dirname(real));
  }
  // the network cards (their addresses), the cameras and other disks' classes
  const classes = [
    ['/sys/class/net', identity],
    ['/sys/class/video4linux', camera],
    ['/sys/bus/media/devices', camera],
    ['/sys/class/nvme', disks],
    ['/sys/class/scsi_disk', disks],
    ['/sys/class/scsi_device', disks],
    ['/sys/class/scsi_generic', disks],
    ['/sys/class/bsg', disks],
  ];
  for (const [c, set] of classes) {
    for (const n of readdir(c)) {
      const real = realpath(`${c}/${n}`);
      if (real && real.startsWith('/sys/devices/') && real.split('/').length > 4) set.add(real);
    }
  }
  return { disks: outermost(disks), identity: outermost(identity), camera: outermost(camera) };
}

// What a profile given a permission gets back of what linuxArgs hides
// (bubblewrap arguments, put after linuxArgs': a later mount covers an
// earlier one). The devices themselves (cameras, USB) are added by the
// wrapper at each start, as they are then (see linuxScript).
function grantArgs({ readdir = safeReaddir, realpath = safeRealpath, lstat = safeLstat } = {}) {
  const by = hiddenHardwareByKind({ readdir, realpath, exists: (p) => Boolean(lstat(p)) });
  const back = (list) => list.flatMap((d) => ['--ro-bind-try', d, d]);
  const files = (list) => list.filter((f) => lstat(f)).flatMap((f) => ['--ro-bind-try', f, f]);
  const udev = (re) => (readdir('/run/udev/data').length ? readdir('/run/udev/data').filter((n) => re.test(n)).sort().flatMap((n) => ['--ro-bind-try', `/run/udev/data/${n}`, `/run/udev/data/${n}`]) : []);
  const classes = (list) => list.filter((c) => lstat(`/sys/class/${c}`)).flatMap((c) => ['--ro-bind-try', `/sys/class/${c}`, `/sys/class/${c}`]);
  const usbNames = [];
  for (const d of readdir('/sys/bus/usb/devices').sort()) {
    const real = realpath(`/sys/bus/usb/devices/${d}`);
    if (!real || !real.startsWith('/sys/devices/')) continue;
    for (const a of ['product', 'manufacturer', 'serial']) if (lstat(`${real}/${a}`)) usbNames.push(`${real}/${a}`);
  }
  return {
    camera: [...back(by.camera), ...classes(['video4linux']), ...udev(/^(c81:|\+video4linux:|\+media:)/)],
    usb: [...files(usbNames), ...classes(['usbmisc', 'tty']), ...udev(/^(c189:|c180:|c166:|c188:|\+usb:|\+usb-serial:)/)],
    disks: [...back(by.disks), ...classes(['block', 'nvme', 'nvme-subsystem', 'scsi_disk', 'scsi_device', 'scsi_generic', 'bsg']), ...(lstat('/sys/block') ? ['--ro-bind-try', '/sys/block', '/sys/block'] : []), ...files(['/etc/fstab', '/etc/crypttab', '/proc/partitions', '/proc/swaps', '/proc/diskstats']), ...udev(/^(b\d+:|\+block:|\+scsi:|\+nvme)/)],
    identity: [...back(by.identity), ...classes(['net', 'dmi']), ...files(['/etc/passwd', '/etc/group', '/etc/machine-id', '/etc/subuid', '/etc/subgid', '/proc/cmdline']), ...udev(/^(n\d+|\+net:|\+dmi:)/)],
  };
}

// The files the game sees instead of the system's, written into the sandbox's
// folder: its own user only, a machine ID of its own, and an empty file to
// cover the ones it shouldn't read. user: os.userInfo(); groupName: the name of
// the person's group
async function sandboxFiles(dir, { user = os.userInfo(), groupName = '' } = {}) {
  const clean = (x) => String(x == null ? '' : x).replace(/[:\n\r]/g, '');
  const name = clean(user.username) || 'player';
  const uid = Number.isInteger(user.uid) ? user.uid : 1000;
  const gid = Number.isInteger(user.gid) ? user.gid : uid;
  const files = { passwd: path.join(dir, 'passwd'), group: path.join(dir, 'group'), machineId: path.join(dir, 'machine-id'), empty: path.join(dir, 'empty') };
  const passwd = uid === 0 ? `root:x:0:0::${clean(user.homedir) || '/root'}:/bin/sh\n` : `root:x:0:0::/root:/bin/sh\n${name}:x:${uid}:${gid}::${clean(user.homedir)}:${clean(user.shell) || '/bin/sh'}\nnobody:x:65534:65534::/:/sbin/nologin\n`;
  const group = gid === 0 ? 'root:x:0:\n' : `root:x:0:\n${clean(groupName) || name}:x:${gid}:\nnobody:x:65534:\n`;
  await writeIfChanged(files.passwd, passwd, 0o644);
  await writeIfChanged(files.group, group, 0o644);
  await writeIfChanged(files.empty, '', 0o444);
  // made up once, then kept (programs expect it not to change)
  const id = await fsp.readFile(files.machineId, 'utf8').catch(() => '');
  if (!/^[0-9a-f]{32}\n$/.test(id)) await writeIfChanged(files.machineId, `${require('node:crypto').randomBytes(16).toString('hex')}\n`, 0o444);
  return files;
}

// The name of a group, from /etc/group ('' if it isn't there)
function groupNameOf(gid, read = () => fs.readFileSync('/etc/group', 'utf8')) {
  try {
    const line = read()
      .split('\n')
      .find((l) => l.split(':')[2] === String(gid));
    return line ? line.split(':')[0] : '';
  } catch {
    return '';
  }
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
const PRIVATE = ['.ssh', '.gnupg', '.pki', '.password-store', '.mozilla', '.librewolf', '.waterfox', '.thunderbird', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.config/vivaldi', '.config/opera', '.config/discord', '.config/Signal', '.config/keepassxc', '.config/Bitwarden', '.config/gh', '.config/rclone', '.local/share/keyrings', '.local/share/kwalletd', '.local/share/Steam/config', '.local/share/Steam/userdata', '.steam/steam/config', '.steam/steam/userdata', '.var/app/com.valvesoftware.Steam/.local/share/Steam/config', '.var/app/com.valvesoftware.Steam/.local/share/Steam/userdata', '.var/app/org.mozilla.firefox', '.var/app/com.google.Chrome', '.var/app/org.chromium.Chromium', '.var/app/com.brave.Browser', '.var/app/com.discordapp.Discord', '.aws', '.kube', '.docker', '.netrc', '.git-credentials', '.local/share/TelegramDesktop', '.var/app/org.telegram.desktop', '.config/1Password', '.config/Slack', '.config/Element', '.config/session-desktop', '.config/Exodus', '.electrum', '.bitcoin', '.ethereum', '.monero', '.config/op', '.config/hub', '.azure', '.config/gcloud', '.terraform.d', '.npmrc', '.pypirc'];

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

function safeReadFile(p) {
  try {
    return fs.readFileSync(p, 'utf8');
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

// The wrapper's part for 'games' (servers and LAN, no web pages): the proxy
// outside the sandbox, and the guard in front of the game inside it (Python's
// own: GUARD_PY, PROXY_PY). What it can't make, it doesn't start the game
// without.
// Forge and NeoForge make, the first time a version starts, the game jar
// they patch, in the libraries folder: read-only in the sandbox. Done here,
// before it, with Forge's own installer (neither the game nor a mod), once
// the engine has downloaded what it needs. Havi Hub writes, for each profile
// that starts through ForgeWrapper, the paths it takes (prism/forgeinstall.js
// scriptFile): the Java, Havi Hub's class, ForgeWrapper, the installer, the
// libraries folder, the game's jar and the jar it makes; then the SHA-1 of
// ForgeWrapper, the installer and the game's jar, without which it isn't done.
const FORGE_SH = (forgeDir) => `ff=${shq(forgeDir)}/"\${INST_ID:-}"
if [ -n "\${INST_ID:-}" ] && [ -f "$ff" ]; then
  { IFS= read -r fj; IFS= read -r fc; IFS= read -r fw; IFS= read -r fi; IFS= read -r fl; IFS= read -r fm; IFS= read -r fo; IFS= read -r sw; IFS= read -r si; IFS= read -r sm; } < "$ff"
  is_sha1() { h=$(sha1sum <"$1" 2>/dev/null) && [ "\${h%% *}" = "$2" ]; }
  if [ -n "$fo" ] && [ ! -f "$fo" ] && [ -f "$fw" ] && [ -f "$fi" ] && [ -f "$fm" ] && is_sha1 "$fw" "$sw" && is_sha1 "$fi" "$si" && is_sha1 "$fm" "$sm"; then
    [ -x "$fj" ] || fj="$java"
    echo "Havi Hub: Forge prepares its game files (the first start of this version), outside the sandbox and without the mods..." >&2
    # (written from outside the sandbox: not through a link the game left there)
    log="$INST_MC_DIR/logs/havihub-forge-install.log"
    mkdir -p -- "$INST_MC_DIR/logs" 2>/dev/null
    if [ -L "$INST_MC_DIR/logs" ] || ! rm -f -- "$log" 2>/dev/null; then log=/dev/null; fi
    if env -u JAVA_TOOL_OPTIONS -u JDK_JAVA_OPTIONS -u _JAVA_OPTIONS "$fj" -cp "$fc" HavihubForgeInstall "$fw" "$fi" "$fl" "$fm" </dev/null >"$log" 2>&1; then
      echo "Havi Hub: done." >&2
    else
      echo "Havi Hub: Forge could not prepare its files (see logs/havihub-forge-install.log); the game may not start." >&2
    fi
  fi
fi
`;

const GAMES_SH = (guard, proxy, netDir) => `# No web pages for this game (Ajustes > Privacidad > Red): the proxy to
# Mojang and Microsoft, here outside the sandbox, and the guard in front of
# the game inside it
prpid=""
pdir=""
# (the system's, and not one of the person's own that comes first: pyenv, conda…)
py=""
for p in /usr/bin/python3 /bin/python3 /run/current-system/sw/bin/python3 "$(command -v python3 2>/dev/null)"; do
  case "$p" in /usr/*|/bin/*|/run/current-system/*) [ -x "$p" ] && py=$p && break ;; esac
done
case "$py" in
  ?*) ;;
  *) echo "Havi Hub: keeping the game off web pages needs Python 3 (python3) installed in the system; the game was not started. Install it, or choose another network option in Ajustes > Privacidad." >&2; exit 1 ;;
esac
if [ ! -f ${shq(guard)} ] || [ ! -f ${shq(proxy)} ]; then
  echo "Havi Hub: the sandbox's network guard is missing; the game was not started." >&2
  exit 1
fi
pdir=$(mktemp -d "\${XDG_RUNTIME_DIR:-/tmp}/havihub-proxy.XXXXXX" 2>/dev/null) || pdir=""
if [ -n "$pdir" ]; then
  "$py" -I -S ${shq(proxy)} "$pdir/port"${netDir ? ` --ask ${shq(path.join(netDir, 'ask'))} --allow ${shq(path.join(netDir, 'allow'))}/"$INST_ID.txt" --profile "$INST_ID"` : ''} ${MOJANG_DOMAINS.map(shq).join(' ')} </dev/null >/dev/null &
  prpid=$!
  i=0
  while [ ! -s "$pdir/port" ] && [ "$i" -lt 50 ] && kill -0 "$prpid" 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
fi
proxyport=$(cat "$pdir/port" 2>/dev/null) || proxyport=""
case "$proxyport" in
  ''|*[!0-9]*)
    [ -n "$prpid" ] && kill "$prpid" 2>/dev/null
    [ -n "$pdir" ] && rm -rf -- "$pdir"
    echo "Havi Hub: the game's proxy to Mojang and Microsoft didn't start; the game was not started." >&2
    exit 1 ;;
esac
echo "Havi Hub: the game reaches servers and LAN games but no web pages; Minecraft's own (sign-in, skins, Realms) goes only to Mojang and Microsoft." >&2
set -- "$py" -I -S /run/havihub/havihub-guard.py --block ${WEB_PORTS.join(',')} --proxy "$proxyport" -- "$@"
`;

// Where the programs that the part outside the sandbox calls (xdg-open, the
// sound server) look for their settings, plugins and modules, and which program
// opens each thing: there, Havi Hub's own session's; a profile that has other
// values in its variables gets them in its game only.
const SESSION_ENV = ['HOME', 'XDG_CONFIG_HOME', 'XDG_CONFIG_DIRS', 'XDG_DATA_HOME', 'XDG_DATA_DIRS', 'GIO_EXTRA_MODULES', 'GIO_MODULE_DIR', 'GTK_PATH', 'GTK_MODULES', 'GTK3_MODULES', 'QT_PLUGIN_PATH', 'QT_QPA_PLATFORM_PLUGIN_PATH', 'PERL5LIB', 'PERL5OPT', 'PERL5DB'];
const sessionSh = (session) => {
  const put = (v) => (session[v] === undefined ? `unset ${v}\n` : `${v}=${shq(session[v])}; export ${v}\n`);
  return `${SESSION_ENV.map((v) => `game_${v}=\${${v}-}\n${put(v)}`).join('')}${put('XDG_RUNTIME_DIR')}`;
};
const GAME_ENV_SH = `for v in ${SESSION_ENV.join(' ')}; do
  eval "g=\\$game_$v; o=\\\${$v-}"
  [ "$g" = "$o" ] || set -- --setenv "$v" "$g" "$@"
done
`;

// Whether a link the game asks to open is opened (linuxScript, may_open)
const openSh = (games, netDir) => `refused=""
# A link opens in the person's browser, which is out of the sandbox: with no
# network, none; without web pages, only the sites the game itself may reach
# (Mojang's, Microsoft's and those the person allowed for this profile, asked
# as for the game's own connections, see app/firewall.js).
may_open() {
  [ "$netmode" = all ] && return 0
${games ? OPEN_GAMES_SH(netDir) : ''}  return 1
}
`;
const OPEN_GAMES_SH = (netDir) => `  [ "$netmode" = games ] || return 1
  h=\${1#*://}
  h=\${h%%[/?#]*}
  port=443
  case "$1" in http://*) port=80 ;; esac
  case "$h" in *:80|*:443) port=\${h##*:}; h=\${h%:*} ;; esac
  h=$(printf '%s' "$h" | tr 'A-Z' 'a-z')
  h=\${h%.}
  case "$h" in ''|.*|*..*|*[!a-z0-9.-]*) return 1 ;; *.*) ;; *) return 1 ;; esac
  case "$h" in ${MOJANG_DOMAINS.map((d) => `${d}|*.${d}`).join('|')}) return 0 ;; esac
  net=${shq(netDir)}
  [ -n "$net" ] || return 1
  case " $refused" in *" $h "*) return 1 ;; esac
  grep -qxF -- "$h" "$net/allow/$INST_ID.txt" 2>/dev/null && return 0
  opened=1
  n=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \\n')
  id=$(printf '%s' "$INST_ID" | sed 's/[\\\\"]/\\\\&/g')
  { printf '{"profile":"%s","host":"%s","port":%s,"at":%s000}' "$id" "$h" "$port" "$(date +%s)" >"$net/ask/$n.req.tmp" && mv -f -- "$net/ask/$n.req.tmp" "$net/ask/$n.req"; } 2>/dev/null || return 1
  i=0
  while [ "$i" -lt 60 ] && [ ! -s "$net/ask/$n.ans" ]; do sleep 1; i=$((i + 1)); done
  a=$(head -c 16 -- "$net/ask/$n.ans" 2>/dev/null)
  rm -f -- "$net/ask/$n.req" "$net/ask/$n.ans"
  case "$a" in once*|always*) return 0 ;; esac
  refused="$refused$h "
`;

// The wrapper's part for the limits (cgroups, through the person's systemd):
// the game's memory (Java's heap and half again, plus 2 GB for the rest of
// Java, the mods' own and the graphics driver's; at most what the computer
// has), 4096 tasks (processes and threads: a fork bomb stops there) and all
// the processor but one core (with 3 or more), so that a mod gone wrong, or
// a miner, can't take the whole computer. Without systemd's user session,
// the game starts without them, and says so.
const LIMITS_SH = `scope=""
if command -v systemd-run >/dev/null 2>&1 && systemd-run --user --scope --quiet --collect -- true >/dev/null 2>&1; then
  heap=0
  for a in "$@"; do
    case "$a" in
      -Xmx*)
        v=\${a#-Xmx}
        case "$v" in
          *[gG]) n=\${v%?}; u=1024 ;;
          *[mM]) n=\${v%?}; u=1 ;;
          *[kK]) n=\${v%?}; u=0 ;;
          *) n=$v; u=-1 ;;
        esac
        case "$n" in
          ''|*[!0-9]*) ;;
          *) if [ "$u" -gt 0 ]; then heap=$((n * u)); elif [ "$u" -eq 0 ]; then heap=$((n / 1024)); else heap=$((n / 1048576)); fi ;;
        esac ;;
    esac
  done
  total=$(awk '/^MemTotal:/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null)
  case "$total" in ''|*[!0-9]*) total=0 ;; esac
  if [ "$heap" -gt 0 ]; then mem=$((heap * 3 / 2 + 2048)); else mem=$((total * 9 / 10)); fi
  [ "$total" -gt 0 ] && [ "$mem" -gt $((total * 95 / 100)) ] && mem=$((total * 95 / 100))
  cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null) || cpus=1
  case "$cpus" in ''|*[!0-9]*) cpus=1 ;; esac
  scope="systemd-run --user --scope --quiet --collect --unit=havihub-game-$$ -p TasksMax=4096"
  said="4096 tasks"
  if [ "$mem" -ge 1024 ]; then
    scope="$scope -p MemoryMax=\${mem}M"
    said="\${mem} MB of memory, $said"
  fi
  if [ "$cpus" -ge 3 ]; then
    scope="$scope -p CPUQuota=$(((cpus - 1) * 100))%"
    # (counted every 10 ms, not every 100: a game that uses it all waits less
    # each time, and doesn't stutter; systemd before 242 doesn't know it)
    systemd-run --user --scope --quiet --collect -p CPUQuotaPeriodSec=10ms -- true >/dev/null 2>&1 && scope="$scope -p CPUQuotaPeriodSec=10ms"
    said="$said and $(((cpus - 1) * 100))% of the processor"
  fi
  scope="$scope --"
  echo "Havi Hub: the game may use up to $said." >&2
else
  echo "Havi Hub: without systemd's user session, the game's memory, processes and processor are not limited." >&2
fi
`;

// "Save as" and "Open" of a mod, with the desktop's own dialog and all of the
// person's folders, shown from outside the sandbox. The game asks through the
// pipe ("save:<id> <name>", "pick:<id> <folder>", SAVE_SHIM) and reads the answer
// in a folder it can't write to. It never learns what else is there: of a file
// to save, it is told a name in its own "exports" folder, and Havi Hub takes it
// to the place chosen (app/exports.js); of one to open, it gets a copy.
// Only the kinds of shared/exportkinds.js. One dialog at a time.
const globs = (list) => list.flatMap((k) => [`*.${k}`, `*.${k.toUpperCase()}`]);
//
// Havi Hub shows it, as its own (app/gamedialogs.js): the program below asks it
// and waits, for the helper to put in front of the game the window that comes.
// With Havi Hub closed (it says so by not answering: 3), zenity or kdialog.
const HUB_ASK = `a="$1/$2"
i=0
while [ ! -e "$a.on" ]; do
  [ "$i" -lt 25 ] || { rm -f -- "$a.req"; exit 3; }
  sleep 0.1
  i=$((i + 1))
done
p=$(cat -- "$a.on")
while [ ! -e "$a.ans" ]; do
  kill -0 "$p" 2>/dev/null || { rm -f -- "$a.on"; exit 1; }
  sleep 0.1
done
cat -- "$a.ans"
rm -f -- "$a.on" "$a.ans"`;
const DIALOG_SH = (savesDir) => `hub_dialog() {
  asks=${shq(px.join(savesDir, 'ask'))}
  [ -d "$asks" ] || return 3
  printf '%s\\n%s\\n%s\\n%s\\n' "$1" "$2" "$3" "$4" >"$asks/$id.tmp" && mv -f -- "$asks/$id.tmp" "$asks/$id.req" || return 3
  dialog sh -c ${shq(HUB_ASK)} havihub "$asks" "$id"
}
dialog_for_game() {
  kind=\${1%%:*}
  rest=\${1#*:}
  id=\${rest%% *}
  name=\${rest#* }
  case "$id" in *[!0-9a-f]*) return ;; ????????????????) ;; *) return ;; esac
  answer() { printf '%s\\n' "$1" >"$ipc/answers/$id.tmp" && mv -f -- "$ipc/answers/$id.tmp" "$ipc/answers/$id"; }
  tool=""
  case "\${XDG_CURRENT_DESKTOP:-}" in *KDE*) order="kdialog zenity" ;; *) order="zenity kdialog" ;; esac
  for t in $order; do command -v "$t" >/dev/null 2>&1 && tool=$t && break; done
  case "$1" in *[[:cntrl:]]*) answer none; return ;; esac
  if [ "\${#name}" -gt 1000 ] || ! mkdir "$ipc/asking" 2>/dev/null; then answer none; return; fi
  opened=1
  if [ "$kind" = save ]; then
    name=\${name##*/}
    while :; do case "$name" in .*|-*|' '*) name=\${name#?} ;; *) break ;; esac; done
    ext=$(printf '%s' "\${name##*.}" | tr 'A-Z' 'a-z')
    place=DOWNLOAD
    case "$ext" in
      ${VIDEO.join('|')}) place=VIDEOS ;;
      ${PICTURE.join('|')}) place=PICTURES ;;
      ${SOUND.join('|')}) place=MUSIC ;;
      ${DATA.join('|')}) ;;
      *) rmdir "$ipc/asking"; answer none; return ;;
    esac
    [ "\${#name}" -le 120 ] || name="export.$ext"
    dir=$(cat -- ${shq(savesDir)}/last.txt 2>/dev/null)
    [ -d "$dir" ] || dir=$(xdg-user-dir "$place" 2>/dev/null)
    [ -d "$dir" ] || dir=$HOME
    answer wait
    to=$(hub_dialog save "$dir" "$name" "$ext")
    if [ $? -ne 3 ]; then
      :
    elif [ "$tool" = zenity ]; then
      to=$(dialog zenity --file-selection --save --confirm-overwrite --filename="$dir/$name" --file-filter="*.$ext")
    elif [ -n "$tool" ]; then
      to=$(dialog kdialog --getsavefilename "$dir/$name" "*.$ext")
    else
      rmdir "$ipc/asking"; answer none; return
    fi
    case "$to" in /*) ;; *) to="" ;; esac
    case "$to" in *[[:cntrl:]]*) to="" ;; esac
    if [ -n "$to" ]; then
      e=$(printf '%s' "\${to##*.}" | tr 'A-Z' 'a-z')
      # (one that is there already, with the ending the person left out: they
      # were not asked about it, so another name)
      if [ "$e" != "$ext" ]; then
        b=$to; n=2; to="$b.$ext"
        while [ -e "$to" ]; do to="$b ($n).$ext"; n=$((n + 1)); done
      fi
      leaf=\${to##*/}
      base=\${leaf%.*}
      as=$leaf
      n=2
      while [ -e "$mreal/exports/$as" ] || [ -L "$mreal/exports/$as" ]; do as="$base ($n).$ext"; n=$((n + 1)); done
      if printf '%s\\n%s\\n%s\\n' "$INST_ID" "$as" "$to" >${shq(savesDir)}/$id.tmp && mv -f -- ${shq(savesDir)}/$id.tmp ${shq(savesDir)}/$id.txt; then
        printf '%s\\n' "\${to%/*}" >${shq(savesDir)}/last.txt
        answer "name $as"
      else
        answer none
      fi
    else
      answer no
    fi
  else
    dir=$(readlink -f -- "$name" 2>/dev/null)
    [ -d "$dir" ] || dir=\${dir%/*}
    { [ -d "$dir" ] && inside "$dir" "$mreal"; } || dir=$mreal
    answer wait
    from=$(hub_dialog open "$dir" "" "")
    if [ $? -ne 3 ]; then
      :
    elif [ "$tool" = zenity ]; then
      from=$(dialog zenity --file-selection --filename="$dir/" --file-filter=${shq(globs(KINDS).join(' '))})
    elif [ -n "$tool" ]; then
      from=$(dialog kdialog --getopenfilename "$dir" ${shq(globs(KINDS).join(' '))})
    else
      rmdir "$ipc/asking"; answer none; return
    fi
    r=$(readlink -f -- "$from" 2>/dev/null)
    case "$r" in *[[:cntrl:]]*) r="" ;; esac
    ext=$(printf '%s' "\${r##*.}" | tr 'A-Z' 'a-z')
    if [ -z "$r" ] || [ ! -f "$r" ]; then
      answer no
    elif inside "$r" "$mreal"; then
      answer "path $r"
    else
      # Havi Hub's own folders, and the launcher's (the accounts), are never
      # given; nor what a link in the profile leads to (the person saw the
      # link's name, and the game may have made it)
      case "$ext" in ${KINDS.join('|')}) ok=1 ;; *) ok="" ;; esac
      inside "$from" "$mreal" && ok=""
      inside "$from" "$INST_MC_DIR" && ok=""
      inside "$(readlink -f -- "\${from%/*}/")" "$mreal" && ok=""
      [ -L "$from" ] && ok=""
      for d in ${shq(px.dirname(px.dirname(savesDir)))} "\${ireal%/*/*}"; do inside "$r" "$(readlink -f -- "$d")" && ok=""; done
      # (opened once, and copied from what was opened: in a folder the game may
      # write to, it could put a link in its place after the check)
      if [ -n "$ok" ] && exec 7<"$r" && [ "$(readlink -- /proc/self/fd/7)" = "$r" ] && [ "$(stat -L -c %F -- /proc/self/fd/7)" = "regular file" ] && mkdir -p -- "$handed/$id" && cat <&7 >"$handed/$id/\${r##*/}"; then answer "given $id/\${r##*/}"; else answer no; fi
      exec 7<&-
    fi
  fi
  rmdir "$ipc/asking" 2>/dev/null
}
`;

// ~/.cache of its own for each profile, kept between starts (the rest of the
// game's home folder is new every time): the graphics drivers keep there the
// shaders they compile, which takes long and makes the game stutter. Nothing
// of the person's is in it, and no other profile sees it.
const CACHE_SH = (dir, home) => `if mkdir -p -m 700 -- ${shq(dir)}"/$INST_ID" 2>/dev/null; then
  set -- --bind ${shq(dir)}"/$INST_ID" ${shq(px.join(home, '.cache'))} "$@"
fi
`;

// The wrapper the engine runs: adds the profile (read-only), its game folder
// (read-write) and the Java it starts, then runs everything after "--" in
// the sandbox. Profiles the person took out of the sandbox run as they are.
// shims: a folder with the programs put first on the game's PATH (xdg-open,
// see OPEN_SHIM); open: the folders the game may ask to open besides its own;
// mic: the profiles that may use the microphone (a voice chat mod); wayland:
// the Wayland helper (WAYLAND_PY); front: the one that leaves what is opened in
// front of the game (infront.js).
// profiles: the folders the profiles are in; path, pulse: the programs' folders
// and the sound server of Havi Hub's own session, which the part outside the
// sandbox goes by, and not by what a profile's variables say; session: that
// session's other variables, for the same (SESSION_ENV).
// seccomp: the system call filter's file (seccomp.js; '' without one);
// netMode: 'all', 'games' (no web pages: guard and proxy, GUARD_PY and
// PROXY_PY) or 'none'; limits: the game's memory, tasks and processor
// limited (cgroups, through systemd); benchDir: the folder of Havi Hub's own
// performance meter, the only Java agent allowed; cacheDir: where each
// profile's ~/.cache is kept (home: the person's home folder).
function linuxScript({ bwrap = 'bwrap', args, cacheDir = '', home = '', off = [], shims = '', open = [], mic = [], wayland = '', front = '', grants = {}, extra = {}, seccomp: filter = '', netMode = 'all', netProfile = {}, guard = '', proxy = '', limits = false, benchDir = '', netDir = '', savesDir = '', forgeDir = '', profiles = [], path: programs = '', pulse, session }) {
  const fixed = args.map(shq).join(' \\\n  ');
  const skip = off.length ? `case "\${INST_ID:-}" in\n  ${off.map(shq).join('|')}) exec "$@" ;;\nesac\n` : '';
  // the profiles given each permission (grants: profile id → [perms]; mic:
  // the profiles given the microphone, as before)
  const given = (perm) => [...new Set([...(perm === 'mic' ? mic : []), ...Object.keys(grants).filter((id) => (grants[id] || []).includes(perm))])];
  const caseFor = (perm, v) => (given(perm).length ? `case "\${INST_ID:-}" in\n  ${given(perm).map(shq).join('|')}) ${v}=1 ;;\nesac\n` : '');
  const micCase = caseFor('mic', 'mic');
  // what linuxArgs hid, back for a profile given it (grantArgs)
  const back = (perm, v) => (extra[perm] && extra[perm].length ? `[ -n "$${v}" ] && set -- ${extra[perm].map(shq).join(' ')} "$@"\n` : '');
  const openDirs = open.map(shq).join(' ');
  // the network of this game: the general one, or its profile's own
  const byMode = (m) => Object.keys(netProfile).filter((id) => netProfile[id] === m && NET_MODES.includes(m)).sort();
  const netCase = NET_MODES.filter((m) => byMode(m).length).map((m) => `  ${byMode(m).map(shq).join('|')}) netmode=${m} ;;`).join('\n');
  const netSelect = `netmode=${NET_MODES.includes(netMode) ? netMode : 'all'}\n${netCase ? `case "\${INST_ID:-}" in\n${netCase}\nesac\n` : ''}`;
  const anyGames = netMode === 'games' || byMode('games').length > 0;
  return `#!/bin/sh
# Havi Hub: runs the game in a sandbox (bubblewrap). Written by Havi Hub at
# every start; changes made here are lost.
[ "\${1:-}" = "--" ] && shift
if [ -z "\${INST_DIR:-}" ] || [ -z "\${INST_MC_DIR:-}" ]; then
  echo "Havi Hub: the sandbox did not get the profile's folders (INST_DIR, INST_MC_DIR); the game was not started." >&2
  exit 1
fi
gamepath="\${PATH:-/usr/bin:/bin}"
${programs ? `PATH=${shq(programs)}\nexport PATH\n` : ''}# The engine says which profile starts and where it is. What it says must be
# one of the profiles: its folder in the place where they are, named as the
# profile, and its game folder in it. (Havi Hub doesn't start a profile with
# variables that say so instead, app/sandbox.js; this, for any other way.)
known=1
case "\${INST_ID:-}" in ''|.|..|*/*) known="" ;; esac
[ "\${INST_DIR##*/}" = "\${INST_ID:-}" ] || known=""
case "$INST_MC_DIR" in "$INST_DIR/.minecraft"|"$INST_DIR/minecraft") ;; *) known="" ;; esac
${
  profiles.length
    ? `if [ -n "$known" ]; then
  known=""
  r=$(readlink -f -- "\${INST_DIR%/*}/" 2>/dev/null)
  for d in ${profiles.map(shq).join(' ')}; do
    [ -n "$r" ] && [ "$r" = "$(readlink -f -- "$d" 2>/dev/null)" ] && known=1
  done
fi
`
    : ''
}if [ -z "$known" ]; then
  echo "Havi Hub: the folders the sandbox got (INST_ID, INST_DIR, INST_MC_DIR) are not those of a profile; the game was not started." >&2
  exit 1
fi
${skip ? `mypath=$PATH\nPATH=$gamepath\n${skip}PATH=$mypath\n` : ''}${session ? sessionSh(session) : ''}# Java agents (-javaagent, -agentpath, -agentlib, -Xrun), a boot class path,
# a command to run on errors, or a file of more options where they could be
# (-XX:VMOptionsFile, -XX:Flags, @file): code that isn't a mod, which nothing
# checks.
# Havi Hub refuses them before starting a game (app/sandbox.js); this, for a
# game started any other way. Its own performance meter is the only agent.
for a in "$@"; do
  case "$a" in
    -javaagent*|-agentpath*|-agentlib*|-Xrun*|-Xbootclasspath*|-XX:OnError*|-XX:OnOutOfMemoryError*|-XX:VMOptionsFile*|-XX:Flags*|@?*)
      echo "Havi Hub: the game was not started: $a loads code into Java that isn't a mod, or runs a command, and the sandbox doesn't allow it." >&2
      exit 1 ;;
  esac
done
for v in JAVA_TOOL_OPTIONS _JAVA_OPTIONS JDK_JAVA_OPTIONS; do
  eval "o=\\\${$v:-}"
  [ -n "$o" ] || continue
  if ! printf '%s\\n' "$o" | awk -v ok=${shq(benchDir ? `-javaagent:${px.join(benchDir, 'havihub-bench-')}` : '')} -v q="'" ${shq(AGENT_AWK)}; then
    echo "Havi Hub: the game was not started: $v loads code into Java that isn't a mod, or runs a command, and the sandbox doesn't allow it." >&2
    exit 1
  fi
done
# the network: everything, servers and LAN without web pages, or none
# (Ajustes > Privacidad > Red, or the profile's own in Opciones del perfil)
${netSelect}prpid=""
pdir=""
proxyport=""
${anyGames ? `if [ "$netmode" = games ]; then\n${GAMES_SH(guard, proxy, netDir)}fi\n` : ''}# the Java being started (and the folder it really is in, behind links)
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
# A folder is given only if it is a Java's own, with its classes in it: one that
# just has a "bin/java" can be the person's (~/bin/java, ~/.local/bin/java: a link
# to the real one, or a script), with everything they keep there. Of that one,
# only the program. (The system's folders are in the sandbox already.)
is_java() {
  case ${shq(home)}/ in "$1"/*) [ -z "$1" ] || return 1 ;; esac
  case "$1" in ''|/usr|/usr/*|/opt/*|/nix/*|/gnu/*|/run/*|/nonexistent-havihub) return 0 ;; esac
  [ -e "$1/lib/modules" ] || [ -e "$1/lib/rt.jar" ] || [ -e "$1/jre/lib/rt.jar" ]
}
program=""
if ! is_java "$jhome"; then
  program=$(readlink -f -- "$java" 2>/dev/null)
  jhome=/nonexistent-havihub
fi
if ! is_java "$jreal"; then
  echo "Havi Hub: $java is not in a folder of Java's own, so the game gets only that program and may not start: choose the real Java in Ajustes > Java y memoria." >&2
  jreal=/nonexistent-havihub
fi
is_java "$jhreal" || jhreal=/nonexistent-havihub
# a Java folder that is a link (like the ones of SDKMAN! or of setup-java):
# the link is made again in the sandbox, pointing to the folder it leads to
# (a folder can't be mounted on a link)
if [ -n "$program" ] && [ "$program" != "$java" ]; then
  set -- --symlink "$program" "$java" -- "$@"
elif [ -n "$program" ]; then
  set -- --ro-bind-try "$java" "$java" -- "$@"
elif [ -L "$jhome" ]; then
  set -- --symlink "$(readlink -- "$jhome")" "$jhome" -- "$@"
else
  set -- --ro-bind-try "$jhome" "$jhome" -- "$@"
fi
${session ? GAME_ENV_SH : ''}# the guard that keeps the game off web pages (see above)
[ -n "$proxyport" ] && set -- --ro-bind ${shq(guard)} /run/havihub/havihub-guard.py "$@"
# not the person's keys and passwords for other services, which programs
# keep in the environment (GITHUB_TOKEN, AWS_SECRET_ACCESS_KEY…)
set -f
for v in $(awk ${shq(SECRET_AWK)} </dev/null 2>/dev/null); do set -- --unsetenv "$v" "$@"; done
set +f
mkdir -p -- "$INST_MC_DIR" 2>/dev/null
${forgeDir ? FORGE_SH(forgeDir) : ''}# the profile's folders where they really are, behind links (/home → /var/home…)
ireal=$(readlink -f -- "$INST_DIR" 2>/dev/null) || ireal="$INST_DIR"
mreal=$(readlink -f -- "$INST_MC_DIR" 2>/dev/null) || mreal="$INST_MC_DIR"

# Links and folders the game asks to open ("Abrir carpeta de paquetes de
# recursos", a link in the chat, a screenshot): its xdg-open hands them over
# through a pipe, and they are opened from here, outside the sandbox, only if
# they are a web page, a folder the game may use, or a picture or text file
# in its game folder: never a program.
# In front of the game (infront.js), or as the desktop does by itself
front=${shq(front)}
show() {
  if [ -f "$front" ] && command -v python3 >/dev/null 2>&1; then
    python3 -I -S "$front" "$1" "$2" >/dev/null 2>&1 &
  else
    xdg-open "$2" >/dev/null 2>&1 &
  fi
}
${savesDir ? `# (the desktop's own dialog, in front of the game: says what was chosen)
dialog() {
  if [ -f "$front" ] && command -v python3 >/dev/null 2>&1; then
    python3 -I -S "$front" dialog "$@" 2>/dev/null
  else
    "$@" 2>/dev/null
  fi
}
` : ''}inside() {
  case "$1/" in "$2"/*) return 0 ;; esac
  return 1
}
${openSh(anyGames, netDir)}${savesDir ? DIALOG_SH(savesDir) : ''}open_for_game() {
  u=$1
  case "$u" in
    *[[:cntrl:]]*) return ;;
    http://*|https://*)
      case "$u" in *[[:space:]\\"\\'\\\`\\\\\\<\\>]*) return ;; esac
      may_open "$u" || return
      opened=1
      show link "$u"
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
    show folder "$r"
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
  show file "$f"
}
# Sound: a sound server of the game's own (PipeWire's PulseAudio server,
# started here, outside the sandbox) instead of the person's. Through theirs
# the game could record the microphones and what other programs play, and
# load modules that read and write any file. This one loads no modules and
# refuses to record, unless the profile has a voice chat mod (mic). Without
# PipeWire, the person's sound server as it is.
mic=""
camera=""
usb=""
disks=""
screen=""
identity=""
${micCase}${caseFor('camera', 'camera')}${caseFor('usb', 'usb')}${caseFor('disks', 'disks')}${caseFor('screen', 'screen')}${caseFor('identity', 'identity')}run="\${XDG_RUNTIME_DIR:-}"
pulse=${pulse === undefined ? '"${PULSE_SERVER:-}"' : shq(pulse)}
case "$pulse" in
  unix:/*) psock=\${pulse#unix:} ;;
  /*) psock=$pulse ;;
  *) psock="$run/pulse/native" ;;
esac
sound=""
spid=""
# (PipeWire is also there where PulseAudio is still the sound server, for
# sharing the screen: a server of the game's own would have no way out there)
own=$(cat -- "$run/pulse/pid" 2>/dev/null)
case "$own" in ''|*[!0-9]*) own="" ;; *) own=$(cat -- "/proc/$own/comm" 2>/dev/null) ;; esac
if [ -n "$run" ] && [ "$own" != pulseaudio ] && [ -S "$run/pipewire-0" ] && command -v pipewire >/dev/null 2>&1; then
  sound=$(mktemp -d "$run/havihub-sound.XXXXXX" 2>/dev/null) || sound=""
fi
if [ -n "$sound" ]; then
  # (client.api is set by the server for every client, before it may record)
  rules='pulse.rules = [ { matches = [ { client.api = "~.*" } ] actions = { quirks = [ block-record-stream ] } } ]'
  [ -n "$mic" ] && rules=""
  cat >"$sound/pulse.conf" <<EOF
context.spa-libs = {
  audio.convert.* = audioconvert/libspa-audioconvert
  support.* = support/libspa-support
}
context.modules = [
  { name = libpipewire-module-rt args = { nice.level = -11 rtportal.enabled = false } flags = [ ifexists nofail ] }
  { name = libpipewire-module-protocol-native }
  { name = libpipewire-module-client-node }
  { name = libpipewire-module-adapter }
  { name = libpipewire-module-metadata }
  { name = libpipewire-module-protocol-pulse }
]
pulse.cmd = [ ]
pulse.properties = {
  server.address = [ "unix:$sound/native" ]
  server.dbus-name = ""
  pulse.allow-module-loading = false
}
$rules
EOF
  pipewire -c "$sound/pulse.conf" </dev/null >/dev/null 2>&1 &
  spid=$!
  i=0
  while [ ! -S "$sound/native" ] && [ "$i" -lt 50 ] && kill -0 "$spid" 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
  if [ -S "$sound/native" ]; then
    set -- --ro-bind "$sound/native" "$run/pulse/native" --setenv PULSE_SERVER "unix:$run/pulse/native" "$@"
  else
    kill "$spid" 2>/dev/null
    rm -rf -- "$sound"
    sound=""
    spid=""
  fi
fi
if [ -z "$sound" ] && [ -S "$psock" ]; then
  [ -n "$mic" ] || echo "Havi Hub: PipeWire is not this desktop's sound server; the game gets this computer's sound server as it is, microphone included." >&2
  set -- --ro-bind "$psock" "$psock" --setenv PULSE_SERVER "unix:$psock" "$@"
fi
# the microphones' own devices too, for the voice chat mod
[ -n "$mic" ] && set -- --dev-bind-try /dev/snd /dev/snd "$@"
# What the person gave this profile (Opciones del perfil → Sandbox):
# the cameras, the USB devices, the disks, the computer's identity: the
# devices as they are now, and what the sandbox hides of them
if [ -n "$camera" ]; then
  for d in /dev/video* /dev/media* /dev/v4l; do [ -e "$d" ] && set -- --dev-bind "$d" "$d" "$@"; done
fi
if [ -n "$usb" ]; then
  for d in /dev/bus/usb /dev/hidraw* /dev/ttyUSB* /dev/ttyACM* /dev/usb; do [ -e "$d" ] && set -- --dev-bind "$d" "$d" "$@"; done
fi
${back('camera', 'camera')}${back('usb', 'usb')}${back('disks', 'disks')}${back('identity', 'identity')}# Wayland: a connection of the game's own, that the desktop knows is in a
# sandbox (security-context-v1): it refuses it the clipboard without focus,
# capturing the screen and typing in other windows. Without it, through the
# person's own connection, any program can do those.
wl=""
wpid=""
wd="\${WAYLAND_DISPLAY:-wayland-0}"
case "$wd" in /*) wsock=$wd ;; *) wsock="$run/$wd" ;; esac
helper=${shq(wayland)}
if [ -n "$run" ] && [ -S "$wsock" ]; then
  # (a profile given the screen and the clipboard: the person's own connection)
  if [ -z "$screen" ] && [ -f "$helper" ] && command -v python3 >/dev/null 2>&1; then
    wl=$(mktemp -d "$run/havihub-wayland.XXXXXX" 2>/dev/null) || wl=""
  fi
  if [ -n "$wl" ]; then
    python3 -I -S "$helper" "$wsock" "$wl/wayland" "\${INST_ID:-game}" "$wl/ready" </dev/null >/dev/null 2>&1 &
    wpid=$!
    i=0
    while [ ! -e "$wl/ready" ] && [ "$i" -lt 50 ] && kill -0 "$wpid" 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
    if [ -e "$wl/ready" ] && [ -S "$wl/wayland" ]; then
      set -- --ro-bind "$wl/wayland" "$wsock" "$@"
    else
      kill "$wpid" 2>/dev/null
      rm -rf -- "$wl"
      wl=""
      wpid=""
    fi
  fi
  if [ -n "$screen" ]; then
    echo "Havi Hub: this profile may use the screen and the clipboard (its options): the game gets the desktop's own Wayland connection." >&2
  elif [ -z "$wl" ]; then
    echo "Havi Hub: this desktop can't limit the game's Wayland connection (security-context-v1): it can read the clipboard and capture the screen." >&2
  fi
fi
# the game's sound server, Wayland connection and proxy end with it, even if
# this script is stopped first
if [ -n "$spid$wpid$prpid" ]; then
  ( while kill -0 $$ 2>/dev/null; do sleep 2; done; kill $spid $wpid $prpid 2>/dev/null; for d in "$sound" "$wl" "$pdir"; do [ -n "$d" ] && rm -rf -- "$d"; done ) </dev/null >/dev/null 2>&1 &
fi
# what a game that was stopped all at once left, after a day
[ -n "$run" ] && find "$run" -maxdepth 1 \\( -name 'havihub-sound.*' -o -name 'havihub-wayland.*' -o -name 'havihub-proxy.*' \\) -mmin +1440 -exec rm -rf -- {} + 2>/dev/null

${cacheDir && home ? CACHE_SH(cacheDir, home) : ''}ipc=""
shims=${shq(shims)}
if [ -n "$shims" ] && [ -d "$shims" ] && command -v xdg-open >/dev/null 2>&1; then
  ipc=$(mktemp -d "\${XDG_RUNTIME_DIR:-/tmp}/havihub-open.XXXXXX" 2>/dev/null) && mkfifo -m 600 "$ipc/open" 2>/dev/null || ipc=""
fi
if [ -n "$ipc" ]; then
${savesDir ? `  # (the files the person opens in the game: on the disk, some are big)
  handed=${shq(savesDir)}/given.$$
  rm -rf -- "$handed"
  find ${shq(savesDir)} -maxdepth 1 -name 'given.*' -mmin +1440 -exec rm -rf -- {} + 2>/dev/null
  mkdir -p -m 700 -- ${shq(savesDir)} && mkdir -m 700 -- "$ipc/answers" "$handed" 2>/dev/null
` : ''}  # this script keeps the pipe open while the game runs: when both end, the
  # reader gets to its end and cleans up
  exec 9<>"$ipc/open"
  (
    exec 9>&-
    # a few at once, then one every 3 seconds: a mod can't flood the
    # desktop with windows (what is refused doesn't count)
    tokens=5
    last=$(date +%s)
    # (a line that never ends would take the computer's memory, out of the
    # game's limits: past 1 GB, whoever reads them ends. What is opened has
    # the memory it always has)
    room=$(ulimit -S -v)
    while ulimit -S -v 1048576; IFS= read -r uri; do
      ulimit -S -v "$room"
      now=$(date +%s)
      add=$(( (now - last) / 3 ))
      if [ "$add" -gt 0 ]; then
        tokens=$((tokens + add))
        last=$((last + add * 3))
        [ "$tokens" -gt 5 ] && tokens=5 && last=$now
      fi
      [ "$tokens" -gt 0 ] || continue
      opened=""
${savesDir ? `      case "$uri" in
        save:*|pick:*)
          # (the person may take their time: links and folders still open)
          tokens=$((tokens - 1))
          dialog_for_game "$uri" &
          continue ;;
      esac
` : ''}      open_for_game "$uri"
      [ -n "$opened" ] && tokens=$((tokens - 1))
    done <"$ipc/open"
    rm -rf -- "$ipc"${savesDir ? ' "$handed"' : ''}
  ) </dev/null >/dev/null 2>&1 &
  # in the sandbox, only the pipe (not the folder it is in)
  set -- --bind "$ipc/open" /run/havihub/ipc/open "$@"
${savesDir ? `  # and the answers to a "save as", which it can only read
  [ -d "$ipc/answers" ] && [ -d "$handed" ] && set -- --ro-bind "$ipc/answers" /run/havihub/answers --ro-bind "$handed" /run/havihub/given "$@"
` : ''}fi
if [ -n "$shims" ] && [ -d "$shims" ]; then
  set -- --ro-bind "$shims" /run/havihub/bin --setenv PATH "/run/havihub/bin:$gamepath" "$@"
else
  set -- --setenv PATH "$gamepath" "$@"
fi
# copies opened for an earlier game (see open_for_game), after a while
find "\${XDG_RUNTIME_DIR:-/tmp}" -maxdepth 1 -name 'havihub-view.*' -mmin +720 -exec rm -rf -- {} + 2>/dev/null
# Files shared with other profiles (hard links to Havi Hub's store of mods,
# see contentStore.js): read-only in here, at both of the game folder's
# paths. Written to, they would change every profile's copy. (A mount can't
# be renamed, removed or linked again from inside.) That is for the files of
# those three folders; one anywhere else of the game folder (a subfolder, a
# hidden name, a folder the game renamed) gets a copy of its own first, which
# the game can change. (Folders the game closed to reading are opened, so
# that none is missed.)
find "$mreal" -type d ! -perm -u=rwx -exec chmod u+rwx {} \\; 2>/dev/null
shared=$(find "$mreal" -type f -links +1 -exec sh -c 'm=$1; shift
  for f; do
    r=\${f#"$m"/}
    case "$r" in
      */*/*|*/.*) ;;
      mods/*|resourcepacks/*|shaderpacks/*) continue ;;
    esac
    t="\${f%/*}/.havihub-own.$$"
    { rm -f -- "$t" && cp -p -- "$f" "$t" && mv -f -- "$t" "$f"; } || { rm -f -- "$t"; printf "%s\\n" "$r"; }
  done' sh "$mreal" {} + 2>/dev/null)
if [ -n "$shared" ]; then
  echo "Havi Hub: this file is shared with other profiles and could not get a copy of its own; the game was not started: $shared" >&2
  exit 1
fi
for d in mods resourcepacks shaderpacks; do
  # (one that leads out of what the game may use has nothing to protect here)
  r=$(readlink -f -- "$mreal/$d" 2>/dev/null) || continue
  ok=""
  for o in "$mreal" ${openDirs}; do inside "$r" "$o" && ok=1; done
  [ -n "$ok" ] || continue
  for f in "$mreal/$d"/*; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    n=$(stat -c %h -- "$f" 2>/dev/null) || continue
    [ "$n" -gt 1 ] 2>/dev/null || continue
    set -- --ro-bind "$f" "$f" "$@"
    g="$INST_MC_DIR/$d/\${f##*/}"
    [ "$g" = "$f" ] || set -- --ro-bind "$g" "$g" "$@"
  done
done
given=""
for p in mic camera usb disks screen identity; do
  eval "v=\\$$p"
  [ -n "$v" ] && given="$given $p"
done
if [ -n "$given" ]; then
  echo "Havi Hub: the game runs in a sandbox (bubblewrap); this profile may use:$given." >&2
else
  echo "Havi Hub: the game runs in a sandbox (bubblewrap), without microphone, camera, USB devices, disks or the computer's identity." >&2
fi
${limits ? LIMITS_SH : 'scope=""\n'}# the system calls the game never needs (seccomp, see seccomp.js), refused:
# bubblewrap reads the filter from descriptor 7 and puts it on the game
# (one digit: dash, the sh of Debian and Ubuntu, takes no more)
sc=${shq(filter)}
if [ -n "$sc" ]; then
  if ! exec 7<"$sc"; then
    echo "Havi Hub: the sandbox's system call filter ($sc) can't be read; the game was not started." >&2
    exit 1
  fi
  set -- --seccomp 7 "$@"
fi
# no network at all: a network of its own, empty
# (nor the system's names service, which would look up for it any name, with what
# it wants to say in it: a socket, and those go past a network of its own)
[ "$netmode" = none ] && set -- --unshare-net --tmpfs /run/systemd/resolve "$@"
$scope ${shq(bwrap)} \\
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
exec 9>&- 7<&-
kill $spid $wpid $prpid 2>/dev/null
for d in "$sound" "$wl" "$pdir"; do [ -n "$d" ] && rm -rf -- "$d"; done
exit $code
`;
}

// The Wayland helper the wrapper runs (see linuxScript): Python's standard
// library only, speaking Wayland's own protocol
const WAYLAND_HELPER = 'havihub-wayland.py';
// (in the sandbox's folder: what FORGE_SH reads, one file a profile, and
// Havi Hub's class for it)
const FORGE_DIR = 'forge';
const WAYLAND_PY = `# Havi Hub: a Wayland connection of the game's own, through the desktop's
# security-context-v1. The desktop knows the programs that connect through
# it are in a sandbox, and refuses them what a sandboxed program must not
# have: reading the clipboard without focus, capturing the screen, typing in
# other windows. Written by Havi Hub; changes made here are lost.
#   python3 -I -S havihub-wayland.py <desktop's socket> <new socket> <id> <ready file>
# Exits 2 when the desktop can't do it. Keeps the new socket open until the
# program that started it ends.
import os, socket, struct, sys, time

def main():
    src, dest, inst, ready = sys.argv[1:5]
    c = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    c.connect(src)
    buf = b''

    def u32(v):
        return struct.pack('=I', v)

    def string(t):
        b = t.encode('utf-8', 'replace')[:200] + b'\\0'
        return u32(len(b)) + b + b'\\0' * (-len(b) % 4)

    def send(obj, op, body=b'', fds=()):
        msg = struct.pack('=II', obj, ((8 + len(body)) << 16) | op) + body
        if fds:
            c.sendmsg([msg], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, struct.pack('=%di' % len(fds), *fds))])
        else:
            c.sendall(msg)

    def events():
        nonlocal buf
        while True:
            while len(buf) >= 8:
                obj, so = struct.unpack_from('=II', buf)
                size = so >> 16
                if size < 8:
                    sys.exit(3)
                if len(buf) < size:
                    break
                yield obj, so & 0xFFFF, buf[8:size]
                buf = buf[size:]
            data = c.recv(65536)
            if not data:
                sys.exit(3)
            buf += data

    def roundtrip(cb, found=None):
        send(1, 0, u32(cb))  # wl_display.sync
        for obj, op, body in events():
            if obj == 1 and op == 0:  # wl_display.error
                sys.exit(4)
            if obj == 2 and op == 0 and found is not None:  # wl_registry.global
                name, n = struct.unpack_from('=II', body)
                iface = body[8:8 + n - 1].decode('utf-8', 'replace')
                found[iface] = name
            if obj == cb and op == 0:  # wl_callback.done
                return

    send(1, 1, u32(2))  # wl_display.get_registry -> 2
    found = {}
    roundtrip(3, found)
    iface = 'wp_security_context_manager_v1'
    if iface not in found:
        sys.exit(2)
    send(2, 0, u32(found[iface]) + string(iface) + u32(1) + u32(4))  # wl_registry.bind -> 4
    try:
        os.unlink(dest)
    except FileNotFoundError:
        pass
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    listener.bind(dest)
    listener.listen(16)
    # the desktop stops taking new connections when the other end closes
    r, w = os.pipe()
    send(4, 1, u32(5), fds=(listener.fileno(), r))  # create_listener -> 5
    send(5, 1, string('io.github.havihub'))  # set_sandbox_engine
    send(5, 2, string('io.github.havihub.game'))  # set_app_id
    send(5, 3, string(inst))  # set_instance_id
    send(5, 4)  # commit
    send(5, 0)  # destroy (the listener stays)
    roundtrip(6)
    listener.close()
    os.close(r)
    c.close()
    open(ready, 'w').close()
    parent = os.getppid()
    while os.getppid() == parent:
        time.sleep(2)

main()
`;

// ------------------------------------------------------------ no web pages
// The game with servers and LAN but no web pages ('games'): inside the
// sandbox, Landlock (Linux 6.7 or newer) refuses it TCP connections to these
// ports, where the web is (and the usual proxies); what Minecraft itself
// needs from the web goes through PROXY_PY, to Mojang and Microsoft only.
// (UDP isn't covered by Landlock: a mod could still talk over it, to a
// server of its own; and to its own server on a port of a game server.)
const WEB_PORTS = [80, 443, 8080, 8443, 8000, 8008, 8888, 3128, 1080, 9050, 9150];
// signing in to servers, skins, the profile's keys, Realms, telemetry
const MOJANG_DOMAINS = ['mojang.com', 'minecraft.net', 'minecraftservices.com', 'minecraft-services.net'];
const SECCOMP_FILE = 'havihub-seccomp.bpf';
const GUARD_HELPER = 'havihub-guard.py';
const PROXY_HELPER = 'havihub-proxy.py';

// Runs in the sandbox, in front of the game: python3 -I -S, standard library only
const GUARD_PY = `# Havi Hub: starts the game (inside the sandbox) without access to web pages.
# Landlock (Linux 6.7 or newer) refuses it TCP connections to the web's
# ports; servers and LAN games, on their own ports, work as always. What
# Minecraft itself needs from the web (signing in to servers, skins, Realms)
# goes through Havi Hub's proxy, which reaches only Mojang and Microsoft:
# its address goes to the game as --proxyHost/--proxyPort, added to the
# launch lines the engine sends on the standard input. Written by Havi Hub;
# changes made here are lost.
#   python3 -I -S havihub-guard.py --block 80,443,... --proxy <port> -- <command>
import ctypes, os, struct, sys

def fail(msg, code=125):
    sys.stderr.write('Havi Hub: ' + msg + '\\n')
    sys.exit(code)

def main():
    args = sys.argv[1:]
    if '--' not in args:
        fail('the sandbox guard got no command.')
    cut = args.index('--')
    opts, cmd = args[:cut], args[cut + 1:]
    if not cmd:
        fail('the sandbox guard got no command.')
    block, proxy = set(), 0
    i = 0
    while i < len(opts):
        if opts[i] == '--block' and i + 1 < len(opts):
            block = {int(p) for p in opts[i + 1].split(',') if p.isdigit()}
            i += 2
        elif opts[i] == '--proxy' and i + 1 < len(opts):
            proxy = int(opts[i + 1])
            i += 2
        else:
            fail('the sandbox guard got an unknown option: ' + opts[i])
    if proxy in block:
        fail('the proxy port is a blocked one.')

    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    # landlock_create_ruleset(NULL, 0, LANDLOCK_CREATE_RULESET_VERSION)
    abi = libc.syscall(444, None, ctypes.c_size_t(0), ctypes.c_uint32(1))
    if abi < 4:
        fail("this computer can't keep the game away from web pages (it needs Linux 6.7 or newer, with Landlock on). The game was not started; choose another network option in Ajustes > Privacidad.")
    # handled: TCP connect (LANDLOCK_ACCESS_NET_CONNECT_TCP); TCP bind stays free
    attr = struct.pack('=QQ', 0, 2)
    fd = libc.syscall(444, ctypes.c_char_p(attr), ctypes.c_size_t(len(attr)), ctypes.c_uint32(0))
    if fd < 0:
        fail('Landlock refused the rules (' + os.strerror(ctypes.get_errno()) + ').')
    rule = ctypes.create_string_buffer(16)
    for port in range(65536):
        if port in block:
            continue
        struct.pack_into('=QQ', rule, 0, 2, port)
        # landlock_add_rule(fd, LANDLOCK_RULE_NET_PORT, &rule, 0)
        if libc.syscall(445, fd, 2, rule, 0) != 0:
            fail('Landlock refused a rule (' + os.strerror(ctypes.get_errno()) + ').')
    # (bubblewrap set no_new_privs already; asked again, it costs nothing)
    libc.prctl(38, 1, 0, 0, 0)
    if libc.syscall(446, fd, 0) != 0:
        fail('Landlock refused to apply the rules (' + os.strerror(ctypes.get_errno()) + ').')
    os.close(fd)

    if proxy:
        # the engine's launch lines, with the proxy for Minecraft's own web
        # requests, before "launch" (not for the old games that start
        # without Minecraft's Main: they don't know those options)
        r, w = os.pipe()
        pid = os.fork()
        if pid == 0:
            os.close(r)
            legacy = False
            added = False
            src = os.fdopen(0, 'rb', buffering=0)
            out = os.fdopen(w, 'wb', buffering=0)
            pending = b''
            try:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    pending += chunk
                    while b'\\n' in pending:
                        line, pending = pending.split(b'\\n', 1)
                        bare = line.rstrip(b'\\r')
                        if bare == b'launcher legacy':
                            legacy = True
                        if bare == b'launch' and not added and not legacy:
                            added = True
                            out.write(b'param --proxyHost\\nparam 127.0.0.1\\nparam --proxyPort\\nparam ' + str(proxy).encode() + b'\\n')
                        out.write(line + b'\\n')
                if pending:
                    out.write(pending)
            except (BrokenPipeError, OSError):
                pass
            os._exit(0)
        os.close(w)
        os.dup2(r, 0)
        os.close(r)
    try:
        os.execvp(cmd[0], cmd)
    except OSError as e:
        fail('could not start ' + cmd[0] + ': ' + e.strerror, 127)

main()
`;

// Runs outside the sandbox, started by the wrapper (see linuxScript)
const PROXY_PY = `# Havi Hub: the only way to the web for a game that may not reach web pages
# (see havihub-guard.py). A SOCKS5 proxy on this computer's own address that
# connects only to Mojang's and Microsoft's servers, on the web's ports:
# Minecraft gives it an address (it looks names up itself), so the name is
# taken from what the game sends first, the TLS server name (SNI) or the
# HTTP Host, and the proxy connects to that name itself. Written by Havi
# Hub; changes made here are lost.
# A name that isn't theirs can be asked about: the proxy writes a request in
# Havi Hub's folder (--ask), Havi Hub asks the person, and the answer comes
# back next to it; the names the person allowed for this profile for good are
# in its own list (--allow, one per line), read again when it changes.
#   python3 -I -S havihub-proxy.py <port file> [--ask <folder> --allow <file> --profile <id>] <allowed domain>...
import json, os, socket, struct, sys, threading, time

PORTS = (80, 443)
MAX_CONN = 48
IDLE = 300

ASK_WAIT = 60
MAX_ASKING = 5

def plain_host(host):
    h = (host or '').lower().rstrip('.')
    if not h or len(h) > 253 or '.' not in h or any(c not in 'abcdefghijklmnopqrstuvwxyz0123456789.-' for c in h):
        return ''
    return h

def allowed(host, domains):
    h = plain_host(host)
    return bool(h) and any(h == d or h.endswith('.' + d) for d in domains)

class Asker:
    # the person's answers: for good (their list), or for this game
    def __init__(self, askdir, allowfile, profile):
        self.askdir = askdir
        self.allowfile = allowfile
        self.profile = profile
        self.lock = threading.RLock()
        self.answers = {}
        self.cache = {'m': None, 'h': set()}

    def listed(self, host):
        try:
            m = os.stat(self.allowfile).st_mtime_ns
        except OSError:
            return False
        with self.lock:
            if self.cache['m'] != m:
                try:
                    with open(self.allowfile, encoding='utf-8') as f:
                        self.cache['h'] = set(x.strip().lower() for x in f if x.strip())
                except OSError:
                    self.cache['h'] = set()
                self.cache['m'] = m
            return host in self.cache['h']

    def may(self, host, port):
        h = plain_host(host)
        if not h:
            return False
        if self.listed(h):
            return True
        if not self.askdir or not os.path.isdir(self.askdir):
            return False
        with self.lock:
            a = self.answers.get(h)
            if a in ('allow', 'deny'):
                return a == 'allow'
            mine = a is None
            if mine:
                if sum(1 for v in self.answers.values() if isinstance(v, threading.Event)) >= MAX_ASKING:
                    return False
                a = threading.Event()
                self.answers[h] = a
        if mine:
            result = self.ask(h, port)
            with self.lock:
                self.answers[h] = result
            a.set()
        else:
            a.wait(ASK_WAIT + 5)
        with self.lock:
            ok = self.answers.get(h) == 'allow'
        return ok or self.listed(h)

    def ask(self, host, port):
        name = os.urandom(8).hex()
        req = os.path.join(self.askdir, name + '.req')
        ans = os.path.join(self.askdir, name + '.ans')
        try:
            with open(req + '.tmp', 'w', encoding='utf-8') as f:
                json.dump({'profile': self.profile, 'host': host, 'port': port, 'at': int(time.time() * 1000)}, f)
            os.rename(req + '.tmp', req)
        except OSError:
            return 'deny'
        result = 'deny'
        until = time.time() + ASK_WAIT
        while time.time() < until:
            try:
                with open(ans, encoding='utf-8') as f:
                    a = f.read().strip()
                result = 'allow' if a in ('once', 'always') else 'deny'
                break
            except OSError:
                pass
            if self.listed(host):
                result = 'allow'
                break
            time.sleep(0.25)
        for p in (req, ans):
            try:
                os.unlink(p)
            except OSError:
                pass
        return result

def recv_exact(s, n):
    b = b''
    while len(b) < n:
        c = s.recv(n - len(b))
        if not c:
            raise ConnectionError('closed')
        b += c
    return b

def sni_of(data):
    # a TLS ClientHello's server name, or None when more bytes are needed,
    # or '' when there is none
    hs = b''
    i = 0
    while True:
        if len(data) < i + 5:
            return None
        if data[i] != 0x16:
            return ''
        n = struct.unpack('>H', data[i + 3:i + 5])[0]
        if len(data) < i + 5 + n:
            return None
        hs += data[i + 5:i + 5 + n]
        i += 5 + n
        if len(hs) >= 4:
            if hs[0] != 1:
                return ''
            need = struct.unpack('>I', b'\\0' + hs[1:4])[0] + 4
            if len(hs) >= need:
                break
    try:
        p = 4 + 2 + 32
        p += 1 + hs[p]
        p += 2 + struct.unpack('>H', hs[p:p + 2])[0]
        p += 1 + hs[p]
        end = p + 2 + struct.unpack('>H', hs[p:p + 2])[0]
        p += 2
        while p + 4 <= end:
            t, n = struct.unpack('>HH', hs[p:p + 4])
            p += 4
            if t == 0:
                q = p + 2
                while q + 3 <= p + n:
                    kind, m = hs[q], struct.unpack('>H', hs[q + 1:q + 3])[0]
                    if kind == 0:
                        return hs[q + 3:q + 3 + m].decode('ascii', 'replace')
                    q += 3 + m
                return ''
            p += n
    except (IndexError, struct.error):
        return ''
    return ''

def host_of(data):
    # an HTTP request's Host, or None when more bytes are needed
    if b'\\r\\n\\r\\n' not in data:
        return None if len(data) < 16384 else ''
    for line in data.split(b'\\r\\n\\r\\n', 1)[0].split(b'\\r\\n')[1:]:
        k, _, v = line.partition(b':')
        if k.strip().lower() == b'host':
            return v.strip().decode('ascii', 'replace').rsplit(':', 1)[0] if not v.strip().startswith(b'[') else ''
    return ''

def pipe(a, b):
    try:
        while True:
            d = a.recv(65536)
            if not d:
                break
            b.sendall(d)
    except OSError:
        pass
    for s in (a, b):
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

def serve(c, domains, slots, asker):
    up = None
    try:
        c.settimeout(30)
        v, n = recv_exact(c, 2)
        if v != 5:
            return
        methods = recv_exact(c, n)
        if 0 not in methods:
            c.sendall(b'\\x05\\xff')
            return
        c.sendall(b'\\x05\\x00')
        ver, cmd, _, atyp = recv_exact(c, 4)
        if atyp == 1:
            recv_exact(c, 4)
        elif atyp == 3:
            recv_exact(c, recv_exact(c, 1)[0])
        elif atyp == 4:
            recv_exact(c, 16)
        else:
            return
        port = struct.unpack('>H', recv_exact(c, 2))[0]
        if cmd != 1 or port not in PORTS:
            c.sendall(b'\\x05\\x02\\x00\\x01' + b'\\0' * 6)
            return
        # "connected": then the game's first bytes say where it really goes
        c.sendall(b'\\x05\\x00\\x00\\x01' + b'\\0' * 6)
        data = b''
        host = None
        while host is None:
            d = c.recv(16384)
            if not d:
                return
            data += d
            if len(data) > 65536:
                return
            host = sni_of(data) if port == 443 else host_of(data)
        if not allowed(host, domains) and not (asker and asker.may(host, port)):
            sys.stderr.write('Havi Hub: refused a connection from the game to %s:%d (only Mojang, Microsoft and what you allowed)\\n' % (host or '?', port))
            return
        up = socket.create_connection((host, port), timeout=20)
        up.sendall(data)
        c.settimeout(IDLE)
        up.settimeout(IDLE)
        t = threading.Thread(target=pipe, args=(up, c), daemon=True)
        t.start()
        pipe(c, up)
        t.join(IDLE)
    except (OSError, ConnectionError, ValueError):
        pass
    finally:
        for s in (c, up):
            if s:
                try:
                    s.close()
                except OSError:
                    pass
        slots.release()

def main():
    portfile = sys.argv[1]
    args = sys.argv[2:]
    opts = {}
    while args and args[0] in ('--ask', '--allow', '--profile') and len(args) > 1:
        opts[args[0]] = args[1]
        args = args[2:]
    domains = [d.lower() for d in args]
    asker = None
    if '--allow' in opts:
        asker = Asker(opts.get('--ask', ''), opts['--allow'], opts.get('--profile', ''))
    ls = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    ls.bind(('127.0.0.1', 0))
    ls.listen(64)
    tmp = portfile + '.tmp'
    with open(tmp, 'w') as f:
        f.write(str(ls.getsockname()[1]))
    os.rename(tmp, portfile)
    slots = threading.BoundedSemaphore(MAX_CONN)
    parent = os.getppid()

    def watch():
        while os.getppid() == parent:
            time.sleep(2)
        os._exit(0)
    threading.Thread(target=watch, daemon=True).start()
    while True:
        c, _ = ls.accept()
        if not slots.acquire(blocking=False):
            c.close()
            continue
        threading.Thread(target=serve, args=(c, domains, slots, asker), daemon=True).start()

main()
`;

// The names of the variables the game doesn't get: the person's keys and
// passwords for other services (programs keep them in the environment), and
// the ways to their desktop session and agents
const SECRET_AWK = 'BEGIN { for (k in ENVIRON) { u = toupper(k); if (u ~ /TOKEN|SECRET|PASSW|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|_AUTH($|_)|^AWS_|^AZURE_|^GOOGLE_APPLICATION|^GITHUB_|^GH_|^GITLAB_|^NPM_|^OPENAI|^HF_|^HUGGING|^BW_SESSION|^OP_SESSION|^VAULT_|^KUBECONFIG$|^DOCKER_|^SSH_|^GPG_|^GNUPGHOME$|^HAVIHUB_|^DBUS_|^SESSION_MANAGER$|^PIPEWIRE_REMOTE$/ && k ~ /^[A-Za-z_][A-Za-z0-9_]*$/) print k } }';

// Whether a variable Java reads its options from (JAVA_TOOL_OPTIONS...)
// brings an agent: exits 1 if so. ok: Havi Hub's own performance meter
// ("-javaagent:<its folder>/havihub-bench-"), the only agent allowed
const AGENT_AWK = '{ s = $0; while (ok != "" && (i = index(s, ok)) > 0) { r = substr(s, i + length(ok)); if (match(r, /^[0-9a-f]+\\.jar=[0-9a-f-]+/)) s = substr(s, 1, i - 1) substr(r, RLENGTH + 1); else break } t = s; gsub("[\\"" q "]", "", t); p = "(^|[[:space:]\\"" q "])(-(javaagent|agentpath|agentlib|Xrun|Xbootclasspath|XX:OnError|XX:OnOutOfMemoryError|XX:VMOptionsFile|XX:Flags)|@[^[:space:]\\"" q "])"; if (s ~ p || t ~ p) bad = 1 } END { exit bad }';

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

// "Save as…" and "Open…" in a mod (SDL's and tinyfd's dialogs, through zenity or
// kdialog): the desktop's own dialog, shown from outside (DIALOG_SH). Without it
// (no program for it there, or turned off): in the sandbox the home folder is an
// empty one, gone with the game, and what was saved there with it, so it saves
// in the profile's own exports folder, and Havi Hub takes it from there to the
// person's Videos (app/exports.js)
const SAVE_SHIM = `#!/bin/sh
# Havi Hub: what a mod saves goes to the profile's "exports" folder
tool=\${0##*/}
out="\${INST_MC_DIR:-$PWD}/exports"
save=""
folder=""
pick=""
name=""
case "$tool" in
  zenity)
    [ "$1" = --version ] && echo 4.0.1 && exit 0
    was=""
    for a in "$@"; do
      case "$a" in
        --save) save=1 ;;
        --directory) folder=1 ;;
        --file-selection) pick=1 ;;
        --filename=*) name=\${a#--filename=} ;;
        *) [ "$was" = --filename ] && name=$a ;;
      esac
      was=$a
    done
    ;;
  kdialog)
    [ "$1" = --version ] && echo "kdialog 24.0" && exit 0
    while [ $# -gt 0 ]; do
      case "$1" in
        --getsavefilename) save=1; name=\${2:-} ;;
        --getexistingdirectory) folder=1 ;;
        --getopenfilename) pick=1; name=\${2:-} ;;
      esac
      shift
    done
    ;;
esac
ask() {
  [ -p /run/havihub/ipc/open ] && [ -d /run/havihub/answers ] || return 1
  case "$2" in *[[:cntrl:]]*) return 1 ;; esac
  id=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \\n')
  at=/run/havihub/answers/$id
  printf '%s\\n' "$1:$id $2" >/run/havihub/ipc/open
  i=0
  while [ ! -s "$at" ]; do
    [ "$i" -lt 50 ] || return 1
    sleep 0.1
    i=$((i + 1))
  done
  while :; do
    IFS= read -r said <"$at" || return 1
    case "$said" in
      wait) sleep 0.2 ;;
      no) exit 1 ;;
      none) return 1 ;;
      *) return 0 ;;
    esac
  done
}
if [ -n "$folder" ]; then
  mkdir -p "$out" && printf '%s\\n' "$out"
  exit $?
fi
if [ -n "$save" ]; then
  name=\${name##*/}
  [ -n "$name" ] || name=export
  if ask save "$name"; then
    case "$said" in 'name '*) mkdir -p "$out" && printf '%s\\n' "$out/\${said#name }"; exit $? ;; esac
  fi
  case "$name" in *.*) base=\${name%.*}; ext=.\${name##*.} ;; *) base=$name; ext="" ;; esac
  mkdir -p "$out" || exit 1
  to="$out/$base$ext"
  n=2
  while [ -e "$to" ]; do to="$out/$base ($n)$ext"; n=$((n + 1)); done
  printf '%s\\n' "$to"
  exit 0
fi
if [ -n "$pick" ] && ask pick "$name"; then
  case "$said" in
    'path '*) printf '%s\\n' "\${said#path }"; exit 0 ;;
    'given '*) printf '%s\\n' "/run/havihub/given/\${said#given }"; exit 0 ;;
  esac
fi
for p in "/usr/bin/$tool" "/usr/local/bin/$tool"; do [ -x "$p" ] && exec "$p" "$@"; done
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

// The command that installs bubblewrap on this Linux (by /etc/os-release:
// its ID and the families it belongs to)
function bwrapInstallCommand(osRelease = () => fs.readFileSync('/etc/os-release', 'utf8')) {
  let ids = [];
  try {
    const text = osRelease();
    const val = (k) => ((new RegExp(`^${k}=["']?([^"'\\n]*)`, 'm').exec(text) || [])[1] || '').toLowerCase();
    ids = [val('ID'), ...val('ID_LIKE').split(/\s+/)].filter(Boolean);
  } catch {
    /* unknown */
  }
  const is = (...names) => ids.some((i) => names.includes(i));
  if (is('arch', 'cachyos', 'manjaro', 'endeavouros', 'garuda', 'artix', 'steamos')) return 'sudo pacman -S bubblewrap';
  if (is('fedora', 'rhel', 'centos', 'rocky', 'almalinux', 'nobara', 'ultramarine')) return 'sudo dnf install bubblewrap';
  if (is('opensuse', 'opensuse-tumbleweed', 'opensuse-leap', 'suse', 'sles')) return 'sudo zypper install bubblewrap';
  if (is('gentoo')) return 'sudo emerge sys-apps/bubblewrap';
  if (is('void')) return 'sudo xbps-install bubblewrap';
  if (is('alpine')) return 'sudo apk add bubblewrap';
  if (is('solus')) return 'sudo eopkg install bubblewrap';
  if (is('nixos')) return 'environment.systemPackages = [ pkgs.bubblewrap ];';
  return 'sudo apt install bubblewrap';
}

// Whether bubblewrap can make a sandbox on this computer: installed, and
// allowed to create user namespaces (some systems turn that off).
function checkLinux({ bwrap = findBwrap() } = {}) {
  return new Promise((resolve) => {
    if (!bwrap) return resolve({ ok: false, reason: 'missing' });
    // (--perms: a bubblewrap older than 0.5 doesn't know it, and the game would only close)
    execFile(bwrap, ['--unshare-pid', '--die-with-parent', '--cap-drop', 'ALL', '--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--perms', '0700', '--dir', '/tmp/havihub', 'true'], { timeout: 10000 }, (err, _out, stderr) => {
      if (err) resolve({ ok: false, reason: 'blocked', bwrap, detail: String(stderr || err.message).trim().slice(0, 300) });
      else resolve({ ok: true, bwrap });
    });
    return undefined;
  });
}

// ------------------------------------------------------------ Windows
// The policy the helper reads: one "key<TAB>value" per line.
// netMode: the general network ('all', 'games', 'none': net 1, 2, 0);
// netOn / netGames / netOff: the profiles with a network of their own,
// different from the general one; proxies: profile id → the port of Havi
// Hub's proxy for a game without web pages (gamesproxy.js)
function windowsPolicy({ ro, rw, network, netMode, assetsDir, off = [], mic = [], camera = [], netOn = [], netGames = [], netOff = [], proxies = {}, limits = false, dialogs = false, name = APPCONTAINER }) {
  const mode = netMode || (network === false ? 'none' : 'all');
  const lines = [`name\t${name}`, `net\t${mode === 'none' ? 0 : mode === 'games' ? 2 : 1}`];
  for (const id of netOn) lines.push(`neton\t${id}`);
  for (const id of netGames) lines.push(`netgames\t${id}`);
  for (const id of netOff) lines.push(`netoff\t${id}`);
  for (const [id, port] of Object.entries(proxies)) if (Number.isInteger(port) && port > 0 && port < 65536 && !/[\t\r\n]/.test(id)) lines.push(`proxy\t${port}\t${id}`);
  // (the pages a game without web pages may still open in the browser: openLink)
  if (mode === 'games' || netGames.length) for (const d of MOJANG_DOMAINS) lines.push(`link\t${d}`);
  if (limits) lines.push('limits\t1');
  if (dialogs) lines.push('dialogs\t1');
  for (const p of ro) lines.push(`ro\t${p}`);
  if (assetsDir) lines.push(`rw\t${path.join(assetsDir, 'skins')}`);
  for (const p of rw) lines.push(`rw\t${p}`);
  for (const id of off) lines.push(`off\t${id}`);
  for (const id of mic) lines.push(`mic\t${id}`);
  for (const id of camera) lines.push(`cam\t${id}`);
  return `${lines.join('\r\n')}\r\n`;
}

// ------------------------------------------------------------ writing it
// Writes the launcher (Linux script) or the policy (Windows) into
// <dir> and returns the wrapper command prefix for the engine.
// opts: { dir, platform, helperExe (Windows), bwrap (Linux), settings, paths: { ro, rw }, assetsDir, protect (Linux: folders never given), mic (the profiles that get the microphone) }
async function writeSandbox({ dir, cacheDir = '', platform = process.platform, helperExe, bwrap, settings, paths, assetsDir, env, home, protect = [], mic = [], grants = {}, benchDir = '', proxies = {}, profiles = [] }) {
  // grants: profile id → the permissions its game gets (app/sandbox-perms.js)
  const given = (perm) => [...new Set([...(perm === 'mic' ? mic : []), ...Object.keys(grants).filter((id) => (grants[id] || []).includes(perm))])].sort();
  await fsp.mkdir(dir, { recursive: true });
  if (platform === 'linux') {
    const script = path.join(dir, `${SANDBOX_NAME}.sh`);
    const user = os.userInfo();
    const files = await sandboxFiles(dir, { user, groupName: groupNameOf(user.gid) });
    await writeIfChanged(path.join(dir, WAYLAND_HELPER), WAYLAND_PY, 0o644);
    await writeIfChanged(path.join(dir, FRONT_HELPER), FRONT_PY, 0o644);
    // (the network is chosen in the script, by profile: netmode)
    const args = linuxArgs({ ro: paths.ro, rw: paths.rw, network: true, assetsDir, env, home, protect: [...protect, path.dirname(dir)], files });
    const shims = path.join(dir, 'bin');
    await fsp.mkdir(shims, { recursive: true });
    await writeIfChanged(path.join(shims, 'xdg-open'), OPEN_SHIM, 0o755);
    for (const n of ['zenity', 'kdialog']) await writeIfChanged(path.join(shims, n), SAVE_SHIM, 0o755);
    const open = [...paths.ro, ...paths.rw].filter((p) => !(assetsDir && (p === path.dirname(assetsDir) || isInside(p, path.dirname(assetsDir)) || isInside(assetsDir, p))) || settings.folders.some((f) => f.path === p));
    const extra = Object.keys(grants).length ? grantArgs() : {};
    // the system call filter (seccomp.js), and what keeps the game off web pages
    let filter = '';
    if (seccomp.supported()) {
      filter = path.join(dir, SECCOMP_FILE);
      await writeBinaryIfChanged(filter, seccomp.filter(), 0o444);
    }
    await writeIfChanged(path.join(dir, GUARD_HELPER), GUARD_PY, 0o644);
    await writeIfChanged(path.join(dir, PROXY_HELPER), PROXY_PY, 0o644);
    // where the proxy asks Havi Hub about a site, and each profile's allowed
    // sites (app/firewall.js)
    const netDir = path.join(dir, 'net');
    for (const d of ['ask', 'allow']) await fsp.mkdir(path.join(netDir, d), { recursive: true, mode: 0o700 });
    // each Forge profile's install step (FORGE_SH, app/sandbox.js forgeBeforeLaunch)
    const forgeDir = path.join(dir, FORGE_DIR);
    await fsp.mkdir(forgeDir, { recursive: true, mode: 0o700 });
    await writeIfChanged(
      script,
      linuxScript({
        bwrap: bwrap || 'bwrap',
        args,
        off: settings.off,
        shims,
        open: open.concat(paths.rw).filter((p, i, a) => a.indexOf(p) === i),
        mic,
        grants,
        extra,
        wayland: path.join(dir, WAYLAND_HELPER),
        front: path.join(dir, FRONT_HELPER),
        seccomp: filter,
        netMode: settings.networkMode,
        netProfile: settings.netProfile || {},
        guard: path.join(dir, GUARD_HELPER),
        proxy: path.join(dir, PROXY_HELPER),
        limits: settings.limits,
        benchDir,
        netDir,
        savesDir: settings.exports === false ? '' : path.join(dir, 'saves'),
        forgeDir,
        profiles,
        cacheDir,
        home: home || os.homedir(),
        path: (env || process.env).PATH || '',
        pulse: (env || process.env).PULSE_SERVER || '',
        session: env || process.env,
      }),
      0o755,
    );
    return wrapperPrefix({ launcher: script, platform });
  }
  if (platform === 'win32') {
    if (!helperExe) return '';
    const policy = path.join(dir, `${SANDBOX_NAME}.txt`);
    const own = settings.netProfile || {};
    const netOn = Object.keys(own).filter((id) => own[id] === 'all').sort();
    const netGames = Object.keys(own).filter((id) => own[id] === 'games').sort();
    const netOff = Object.keys(own).filter((id) => own[id] === 'none').sort();
    await writeIfChanged(policy, windowsPolicy({ ro: paths.ro, rw: paths.rw, netMode: settings.networkMode, assetsDir, off: settings.off, mic: given('mic'), camera: given('camera'), netOn, netGames, netOff, proxies, limits: settings.limits, dialogs: settings.exports !== false }));
    return wrapperPrefix({ launcher: helperExe, policy, platform });
  }
  return '';
}

async function writeBinaryIfChanged(file, buf, mode) {
  const old = await fsp.readFile(file).catch(() => null);
  if (!old || !old.equals(buf)) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.rm(tmp, { force: true });
    await fsp.writeFile(tmp, buf, { mode: 0o644 });
    await fsp.rename(tmp, file);
  }
  if (mode) await fsp.chmod(file, mode).catch(() => {});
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
  NET_MODES,
  WEB_PORTS,
  MOJANG_DOMAINS,
  GUARD_PY,
  PROXY_PY,
  SECRET_AWK,
  AGENT_AWK,
  SAVE_SHIM,
  hiddenHardware,
  hiddenHardwareByKind,
  controllers,
  grantArgs,
  sandboxFiles,
  groupNameOf,
  APPCONTAINER,
  supported,
  quoteForEngine,
  wrapperPrefix,
  stripSandbox,
  hasSandbox,
  prefixOf,
  withSandbox,
  settingsOf,
  netModeOf,
  allowedPaths,
  isInside,
  linuxArgs,
  linuxScript,
  OPEN_SHIM,
  findBwrap,
  checkLinux,
  bwrapInstallCommand,
  windowsPolicy,
  writeSandbox,
  FORGE_DIR,
  FORGE_SH,
};
