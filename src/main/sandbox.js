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
const DEFAULTS = { enabled: true, network: true, downloads: true, folders: [], off: [] };

function settingsOf(config) {
  const s = (config && config.sandbox) || {};
  const folders = Array.isArray(s.folders) ? s.folders.filter((f) => f && typeof f.path === 'string' && path.isAbsolute(f.path)).map((f) => ({ path: f.path, write: f.write === true })) : [];
  const off = Array.isArray(s.off) ? s.off.filter((id) => typeof id === 'string' && id) : [];
  // on unless the person turned it off, past the warning (optedOut): a
  // setting saved as off by an earlier version doesn't count
  const enabled = !(s.enabled === false && s.optedOut === true);
  return { ...DEFAULTS, ...s, enabled, network: s.network !== false, downloads: s.downloads !== false, folders, off };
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
// sockets a game needs (screen, sound, Discord's Rich Presence), the
// folders allowed for every game, and nothing of the home folder.
// env/fsInfo are injectable for the tests.
function linuxArgs({ ro, rw, network, assetsDir, env = process.env, home = os.homedir(), lstat = safeLstat, readdir = safeReaddir }) {
  const a = [];
  const add = (...x) => a.push(...x);
  add('--die-with-parent', '--new-session', '--unshare-pid', '--unshare-uts', '--unshare-cgroup-try');
  if (!network) add('--unshare-net');
  // the system, read-only
  add('--ro-bind', '/usr', '/usr');
  for (const d of ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']) {
    const st = lstat(d);
    if (!st) continue;
    if (st.isSymbolicLink()) add('--symlink', fs.readlinkSync(d), d);
    else if (st.isDirectory()) add('--ro-bind', d, d);
  }
  add('--ro-bind', '/etc', '/etc');
  for (const d of ['/opt', '/nix', '/gnu', '/run/current-system', '/run/opengl-driver', '/run/opengl-driver-32', '/run/systemd/resolve', '/run/NetworkManager', '/run/resolvconf', '/var/lib/alternatives', '/etc/alternatives']) add('--ro-bind-try', d, d);
  add('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/dev/shm');
  // graphics, sound and game controllers
  add('--dev-bind-try', '/dev/dri', '/dev/dri');
  for (const n of readdir('/dev').filter((n) => /^nvidia/.test(n)).sort()) add('--dev-bind-try', `/dev/${n}`, `/dev/${n}`);
  add('--dev-bind-try', '/dev/snd', '/dev/snd', '--dev-bind-try', '/dev/input', '/dev/input');
  for (const d of ['/sys/dev', '/sys/devices', '/sys/bus', '/sys/class', '/sys/block']) add('--ro-bind-try', d, d);
  // a private, empty /tmp and home folder
  add('--tmpfs', '/tmp');
  if (home && home !== '/') add('--tmpfs', home);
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
  if (home) {
    // sound server cookie and the person's own fonts
    for (const f of ['.config/pulse/cookie', '.local/share/fonts', '.fonts']) add('--ro-bind-try', px.join(home, f), px.join(home, f));
  }
  for (const p of ro) add('--ro-bind-try', p, p);
  // Minecraft keeps the skins it downloads next to the assets: a private
  // folder for each game (the shared one stays read-only)
  if (assetsDir) add('--tmpfs', px.join(assetsDir, 'skins'));
  for (const p of rw) add('--bind-try', p, p);
  // no way to talk to the desktop session or the person's keys
  for (const v of ['DBUS_SESSION_BUS_ADDRESS', 'DBUS_SYSTEM_BUS_ADDRESS', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GPG_AGENT_INFO', 'SESSION_MANAGER', 'TMPDIR', 'GNOME_KEYRING_CONTROL']) add('--unsetenv', v);
  return a;
}

function safeLstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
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
function linuxScript({ bwrap = 'bwrap', args, off = [] }) {
  const fixed = args.map(shq).join(' \\\n  ');
  const skip = off.length ? `case "\${INST_ID:-}" in\n  ${off.map(shq).join('|')}) exec "$@" ;;\nesac\n` : '';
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
echo "Havi Hub: the game runs in a sandbox (bubblewrap)." >&2
exec ${shq(bwrap)} \\
  ${fixed} \\
  --ro-bind "$INST_DIR" "$INST_DIR" \\
  --bind "$INST_MC_DIR" "$INST_MC_DIR" \\
  --ro-bind-try "$jreal" "$jreal" \\
  --ro-bind-try "$jhreal" "$jhreal" \\
  --chdir "$INST_MC_DIR" \\
  "$@"
`;
}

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
// opts: { dir, platform, helperExe (Windows), bwrap (Linux), settings, paths: { ro, rw }, assetsDir }
async function writeSandbox({ dir, platform = process.platform, helperExe, bwrap, settings, paths, assetsDir, env, home }) {
  await fsp.mkdir(dir, { recursive: true });
  if (platform === 'linux') {
    const script = path.join(dir, `${SANDBOX_NAME}.sh`);
    const args = linuxArgs({ ro: paths.ro, rw: paths.rw, network: settings.network, assetsDir, env, home });
    await writeIfChanged(script, linuxScript({ bwrap: bwrap || 'bwrap', args, off: settings.off }), 0o755);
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
  findBwrap,
  checkLinux,
  windowsPolicy,
  writeSandbox,
};
