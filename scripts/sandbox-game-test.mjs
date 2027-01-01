// Runs the real Minecraft in the game sandbox (src/main/sandbox.js) and waits
// for it to reach the title screen: graphics (OpenGL), sound, its own folder
// and the shared libraries all have to work from inside. Downloads the game
// from Mojang (once, into the folder given), like the engine would.
//   Linux:   needs bubblewrap, a display (xvfb-run) and Java 21
//   Windows: needs build/helper/havihub-sandbox.exe and Java 21; with no
//            graphics card, Mesa's DLLs next to java.exe (GLFW loads
//            opengl32.dll from there first)
//   node scripts/sandbox-game-test.mjs [download folder]
// HH_GAME_MODS: mods of Modrinth by their names there, separated by commas (with
// Fabric, and what they need): the game goes into a world with them, and
// nothing of theirs may have been refused by the sandbox
// HH_GAME_VERSION: another Minecraft than 1.21.1 (26.1 and later need Java 25)
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sandbox = require('../src/main/sandbox.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
// (since 26.3 the game draws, sounds and opens its folders through SDL)
const VERSION = process.env.HH_GAME_VERSION || '1.21.1';
// what the person left in the game's own options
const OPTIONS = process.env.HH_GAME_OPTIONS || '';
// (the same game out of the sandbox: only to see whether something that was
// refused in it is refused out of it too)
const BARE = process.env.HH_GAME_BARE === '1';
const MODS = (process.env.HH_GAME_MODS || '').split(',').filter(Boolean);
const WAIT = MODS.length ? 540_000 : 240_000;

if (!sandbox.supported()) {
  console.log('the sandbox is for Windows and Linux only');
  process.exit(0);
}

// first, the engine that opens the game: with no window of its own (once)
if (!process.env.HH_GAME_VERSION && !MODS.length) {
  // (it needs a package of npm, which CI doesn't install for these checks)
  if (process.env.CI && !fs.existsSync(path.join(root, 'node_modules', 'yauzl'))) {
    const npm = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit', shell: win });
    if (npm.status !== 0) process.exit(1);
  }
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'engine-hidden-test.mjs')], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}

const cache = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'hh-minecraft'));
const javaHome = process.env.JAVA_HOME || '';
const java = javaHome ? path.join(javaHome, 'bin', win ? 'javaw.exe' : 'java') : win ? 'javaw' : 'java';

async function get(url, file, sha1) {
  if (file && fs.existsSync(file) && (!sha1 || hash(file) === sha1)) return file;
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!file) return buf;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
      if (sha1 && hash(file) !== sha1) throw new Error(`checksum of ${url}`);
      return file;
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
}
const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');

const osName = win ? 'windows' : 'linux';
function allowed(rules) {
  if (!rules) return true;
  let ok = false;
  for (const r of rules) {
    if (r.features) continue;
    if (!r.os || r.os.name === osName) ok = r.action === 'allow';
  }
  return ok;
}

// the profile, the shared libraries and assets, as the engine lays them out
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-game '));
const userData = path.join(work, 'userdata');
const dataDir = path.join(userData, 'launcher');
const inst = path.join(dataDir, 'instances', 'Mi perfil');
const mc = path.join(inst, 'minecraft');
const libs = path.join(dataDir, 'libraries');
const assets = path.join(dataDir, 'assets');
fs.mkdirSync(mc, { recursive: true });
fs.mkdirSync(path.join(assets, 'skins'), { recursive: true });
fs.writeFileSync(path.join(inst, 'instance.cfg'), '[General]\nname=Mi perfil\n');
// (with mods it goes straight into a world: the welcome screen would wait for a click)
const lines = [...(MODS.length ? ['onboardAccessibility:false', 'renderDistance:4'] : []), ...OPTIONS.split(',').filter(Boolean)];
if (lines.length) fs.writeFileSync(path.join(mc, 'options.txt'), `${lines.join('\n')}\n`);
fs.writeFileSync(path.join(dataDir, 'accounts.json'), '{"accounts":[{"token":"SECRET"}]}');
// the libraries are downloaded once, then linked into this computer's "data folder"
const store = path.join(cache, 'libraries');

const manifest = JSON.parse(await get('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'));
const entry = manifest.versions.find((v) => v.id === VERSION);
const version = JSON.parse(await get(entry.url));
const cp = [];
for (const lib of version.libraries) {
  if (!allowed(lib.rules) || !lib.downloads || !lib.downloads.artifact) continue;
  const a = lib.downloads.artifact;
  cp.push(await get(a.url, path.join(store, a.path), a.sha1));
}
const client = await get(version.downloads.client.url, path.join(store, 'com', 'mojang', 'minecraft', VERSION, `minecraft-${VERSION}-client.jar`), version.downloads.client.sha1);
cp.push(client);
const index = version.assetIndex;
const indexFile = await get(index.url, path.join(cache, 'assets', 'indexes', `${index.id}.json`), index.sha1);
// what a newer game doesn't start without (its fonts, its icon…): all but the sounds
if (Number(VERSION.split('.')[0]) > 1) {
  const objects = Object.entries(JSON.parse(fs.readFileSync(indexFile, 'utf8')).objects).filter(([name]) => !/\/sounds\//.test(name));
  const queue = [...new Set(objects.map(([, o]) => o.hash))];
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (let h = queue.pop(); h; h = queue.pop()) await get(`https://resources.download.minecraft.net/${h.slice(0, 2)}/${h}`, path.join(cache, 'assets', 'objects', h.slice(0, 2), h), h);
    }),
  );
}
let { mainClass } = version;
let world = '';
if (MODS.length) {
  if (process.env.CI && !(await fetch('https://api.modrinth.com/').then((r) => r.ok, () => false))) {
    console.log('Modrinth does not answer: the mods were not tried');
    process.exit(0);
  }
  // Fabric, as the engine installs it
  const meta = async (uid, v) => JSON.parse(await get(`https://meta.prismlauncher.org/v1/${uid}/${v}.json`));
  const loader = (await meta('net.fabricmc.fabric-loader', 'index')).versions.find((v) => v.recommended) || (await meta('net.fabricmc.fabric-loader', 'index')).versions[0];
  const fabric = await meta('net.fabricmc.fabric-loader', loader.version);
  const has = new Set(version.libraries.map((l) => l.name.split(':').slice(0, 2).join(':')));
  for (const lib of [...fabric.libraries, ...(await meta('net.fabricmc.intermediary', VERSION)).libraries]) {
    const [g, a, v] = lib.name.split(':');
    if (has.has(`${g}:${a}`)) for (const f of cp.filter((x) => x.includes(path.join(...g.split('.'), a) + path.sep))) cp.splice(cp.indexOf(f), 1);
    const rel = `${g.replaceAll('.', '/')}/${a}/${v}/${a}-${v}.jar`;
    cp.push(await get(`${lib.url.replace(/\/?$/, '/')}${rel}`, path.join(store, rel)));
  }
  ({ mainClass } = fabric);
  // its mods, and the ones they need
  const wanted = [...MODS];
  const seen = new Set();
  const names = [];
  while (wanted.length) {
    const id = wanted.pop();
    const project = JSON.parse(await get(`https://api.modrinth.com/v2/project/${id}`));
    if (seen.has(project.id)) continue;
    seen.add(project.id);
    const q = new URLSearchParams({ loaders: '["fabric"]', game_versions: JSON.stringify([VERSION]) });
    const list = JSON.parse(await get(`https://api.modrinth.com/v2/project/${id}/version?${q}`));
    const v = list.find((x) => x.version_type === 'release') || list[0];
    if (!v) throw new Error(`${id} has nothing for ${VERSION}`);
    const f = v.files.find((x) => x.primary) || v.files[0];
    fs.mkdirSync(path.join(mc, 'mods'), { recursive: true });
    fs.copyFileSync(await get(f.url, path.join(cache, 'mods', path.basename(f.filename)), f.hashes.sha1), path.join(mc, 'mods', path.basename(f.filename)));
    names.push(`${project.slug} ${v.version_number}`);
    wanted.push(...v.dependencies.filter((d) => d.dependency_type === 'required' && d.project_id).map((d) => d.project_id));
  }
  console.log(`with Fabric ${loader.version}: ${names.join(', ')}`);
  world = await require('../src/main/benchworld.js').writeWorld(mc, { id: 'mods', seconds: 5 }, VERSION);
  world = typeof world === 'string' ? path.basename(world) : fs.readdirSync(path.join(mc, 'saves'))[0];
}
fs.cpSync(store, libs, { recursive: true });
fs.cpSync(path.join(cache, 'assets'), assets, { recursive: true });
const inLibs = (f) => path.join(libs, path.relative(store, f));

const env = { ...process.env, INST_ID: 'Mi perfil', INST_DIR: inst, INST_MC_DIR: mc, INST_JAVA: java, GALLIUM_DRIVER: 'llvmpipe', ...(win ? {} : { SDL_VIDEO_FORCE_EGL: '1' }) }; // (the virtual screen has no GLX visual SDL takes)

const settings = sandbox.settingsOf({ sandbox: { enabled: true, network: true, downloads: false } });
const paths = sandbox.allowedPaths({ dataDir, engineExe: '', downloadsDir: '', settings });
const prefix = await sandbox.writeSandbox({
  dir: path.join(userData, 'sandbox'),
  settings,
  paths,
  assetsDir: assets,
  helperExe: win ? path.join(root, 'build', 'helper', 'havihub-sandbox.exe') : undefined,
  bwrap: win ? undefined : sandbox.findBwrap(),
  home: win ? undefined : os.homedir(),
});
const parts = prefix.match(/"(?:[^"\\]|\\.)*"|\S+/g).map((p) => (p.startsWith('"') ? p.slice(1, -1).replace(/\\(.)/g, '$1') : p));
const args = [
  ...(BARE ? [] : [...parts.slice(1), java]),
  '-Xmx2G',
  '-cp',
  cp.map(inLibs).join(path.delimiter),
  mainClass,
  '--username', 'Havi', '--version', VERSION, '--gameDir', mc, '--assetsDir', assets, '--assetIndex', index.id,
  '--uuid', '00000000000000000000000000000000', '--accessToken', '0', '--userType', 'legacy', '--versionType', 'release',
  '--width', '854', '--height', '480',
  ...(world ? ['--quickPlaySingleplayer', world] : []),
];

// the key, to the game's window, from another program (the scan code too: it is
// the one SDL and GLFW go by)
const PRESS = `
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class K {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32")] public static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] public static extern void keybd_event(byte k, byte s, int f, IntPtr x);
  [DllImport("user32")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32")] public static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  public struct PT { public int x, y; }
  public struct R { public int l, t, r, b; }
  [DllImport("user32")] public static extern bool IsHungAppWindow(IntPtr h);
  static IntPtr Find(ref string name) {
    IntPtr w = IntPtr.Zero; string n = "";
    EnumWindows((h, l) => { var s = new StringBuilder(200); GetWindowText(h, s, 200); if (IsWindowVisible(h) && s.ToString().StartsWith("Minecraft")) { w = h; n = s.ToString(); return false; } return true; }, IntPtr.Zero);
    name = n;
    return w;
  }
  // (a game busy with its mods can take a while to answer, and its window is looked for
  // again each time: what counts is how it ends, in 15 seconds)
  public static string Go() {
    string name = "", said = "", last = "";
    IntPtr w = IntPtr.Zero;
    for (int i = 0; i < 20 && (w = Find(ref name)) == IntPtr.Zero; i++) System.Threading.Thread.Sleep(500);
    if (w == IntPtr.Zero) return "no window";
    keybd_event(0x12, 0, 0, IntPtr.Zero); SetForegroundWindow(w); keybd_event(0x12, 0, 2, IntPtr.Zero);
    System.Threading.Thread.Sleep(700);
    keybd_event(KEY, 0, IntPtr.Zero); System.Threading.Thread.Sleep(80); keybd_event(KEY, 2, IntPtr.Zero);
    System.Threading.Thread.Sleep(2500);
    for (int i = 0; ; i++) {
      R r = new R();
      w = Find(ref name);
      bool there = w != IntPtr.Zero && GetWindowRect(w, out r);
      int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
      bool all = there && r.l <= 0 && r.t <= 0 && r.r >= sw && r.b >= sh;
      foreach (int x in new[] { 40, sw / 2, sw - 40 }) all = all && GetAncestor(WindowFromPoint(new PT { x = x, y = sh - 6 }), 2) == w;
      string now = there ? (all ? "covers " : "") + name + (IsHungAppWindow(w) ? " (busy)" : "") + (GetForegroundWindow() == w ? " in front " : " NOT in front ") + (r.r - r.l) + "x" + (r.b - r.t) : "no window";
      if (now != last) said += (said == "" ? "" : " -> ") + now;
      last = now;
      if (i >= 25 || (there && all == WANT && r.r - r.l >= 200 && r.b - r.t >= 200)) return said;
      System.Threading.Thread.Sleep(500);
    }
  }
}
'@
[K]::Go()`;

console.log(`starting Minecraft ${VERSION} in the sandbox`);
const child = spawn(BARE ? java : parts[0], args, {
  cwd: mc,
  env,
  stdio: ['pipe', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));
child.stdin.end();
const exited = new Promise((r) => child.on('exit', (code) => r(code)));
// the title screen is drawn once the textures are loaded into atlases
const ready = await Promise.race([
  new Promise((r) => {
    const t = setInterval(() => {
      if (world ? /joined the game/.test(log) : /Created: \d+x\d+x\d+ minecraft:textures\/atlas\/blocks\.png-atlas/.test(log)) {
        clearInterval(t);
        r(true);
      }
    }, 1000);
  }),
  exited.then(() => false),
  new Promise((r) => setTimeout(() => r(false), WAIT)),
]);
await new Promise((r) => setTimeout(r, ready ? (world ? 25000 : 5000) : 0));
// F11 and F2, as the person presses them
const full = ready ? await fullScreen() : null;
const alive = child.exitCode === null;
child.kill();
await Promise.race([exited, new Promise((r) => setTimeout(r, 15000))]);

// → { on, off, picture }: whether F11 takes its window to the whole screen and
// back (looked at on the screen: not every version writes it in its options),
// and F2 leaves a screenshot in its folder, in full screen; or null where there
// is no way to press a key (Linux without xdotool)
async function fullScreen() {
  if (!win && spawnSync('xdotool', ['version']).error) return null;
  const x = (...a) => String(spawnSync('xdotool', a, { encoding: 'utf8', timeout: 20000 }).stdout || '').trim();
  // presses the key and says { covers, size } a moment later
  const press = async (key, want) => {
    if (win) {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PRESS.replaceAll('KEY', key === 'F2' ? '0x71, 0x3C' : '0x7A, 0x57').replace('WANT', String(want)), 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60000 });
      console.log(`${key}: ${(r.stdout || '').trim()}`);
      const end = (r.stdout || '').trim().split(' -> ').pop();
      return { covers: /^covers\b/.test(end), size: (/(\d+x\d+)$/.exec(end) || [])[1] || '' };
    }
    const w = x('search', '--onlyvisible', '--name', 'Minecraft').split('\n')[0];
    x('windowfocus', '--sync', w);
    x('key', key);
    await new Promise((r) => setTimeout(r, 2500));
    const size = x('getwindowgeometry', w).match(/Geometry: (\d+x\d+)/)?.[1] || '';
    console.log(`${key}: ${size} of ${x('getdisplaygeometry')}`);
    return { covers: size === x('getdisplaygeometry').replace(' ', 'x'), size };
  };
  const on = await press('F11', true);
  const shots = path.join(mc, 'screenshots');
  const count = () => (fs.existsSync(shots) ? fs.readdirSync(shots).filter((n) => n.endsWith('.png')).length : 0);
  const before = count();
  await press('F2', true);
  for (let i = 0; i < 40 && count() === before; i++) await new Promise((r) => setTimeout(r, 250));
  const picture = count() > before;
  const off = await press('F11', false);
  return { on: on.covers, off: /^\d{3,}x\d{3,}$/.test(off.size) && !off.covers && off.size !== on.size, picture };
}

let failed = 0;
const expect = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
if (!BARE) expect(/sandbox/.test(log), 'the game started through the sandbox');
expect(ready, world ? 'with its mods, it went into a world' : 'Minecraft loaded its textures: the title screen is up');
if (MODS.length) {
  const text = `${log}\n${fs.existsSync(path.join(mc, 'logs', 'latest.log')) ? fs.readFileSync(path.join(mc, 'logs', 'latest.log'), 'utf8') : ''}`;
  // (not the computer's parts, which Minecraft itself asks Windows for, for its crash reports: the sandbox doesn't tell)
  const refused = [...new Set(text.split(/\r?\n/).filter((l) => !/COM exception querying Win32_/.test(l) && /AccessDenied|Permission denied|Operation not permitted|Read-only file system|UnsatisfiedLinkError|Access is denied|acceso denegado/i.test(l)))];
  // what was refused, without its paths nor its time: to be compared
  const kind = (l) => l.replace(/^\[[^\]]*\]\s*/, '').replace(/[A-Z]:\\[^>]*|\/\S+/g, 'PATH').replace(/\d+/g, 'N').trim();
  const kinds = [...new Set(refused.map(kind))];
  if (BARE) console.log(`BARE ${JSON.stringify(kinds)}`);
  else if (kinds.length) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, HH_GAME_BARE: '1' } });
    const out = JSON.parse((/^BARE (.*)$/m.exec(r.stdout || '') || [])[1] || 'null');
    console.log(`out of the sandbox, the same mods: ${out ? JSON.stringify(out).slice(0, 600) : `no answer (code ${r.status})`}`);
    expect(Boolean(out) && kinds.every((k) => out.includes(k)), 'what was refused is refused out of the sandbox too');
  } else expect(true, 'and nothing of theirs was refused');
  for (const l of refused.slice(0, 15)) console.log(`     ${l.slice(0, 260)}`);
}
expect(alive, 'and kept running until it was closed');
if (full) expect(full.on && full.off, 'F11 takes it to the whole screen (over the taskbar), and back');
if (full) expect(full.picture, 'and F2 there leaves a screenshot in its folder');
expect(fs.existsSync(path.join(mc, 'logs', 'latest.log')), 'the game wrote its log in its own folder');
// sound through the game's own sound server (or, with no sound server at
// all, as Minecraft falls back to: none)
const openal = /OpenAL initialized on device (.*)/.exec(log) || [];
// (a machine with no sound server, like CI's, has a runtime folder but no socket in it)
const run = process.env.XDG_RUNTIME_DIR || '';
const soundServer = Boolean(run) && ['pulse/native', 'pipewire-0'].some((f) => fs.existsSync(path.join(run, f)));
expect(Boolean(openal[0]) || !soundServer, `the game opened a sound device (${(openal[1] || 'none').trim()})`);
expect(fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8').includes('SECRET'), 'accounts.json is as it was');
if (failed) {
  console.log('--- game output (end)\n' + log.slice(-4000));
  // the game's own log: its warnings and errors, with what follows each
  const game = path.join(mc, 'logs', 'latest.log');
  if (fs.existsSync(game)) {
    const lines = fs.readFileSync(game, 'utf8').split(/\r?\n/);
    const keep = lines.flatMap((l, i) => (/\/(WARN|ERROR|FATAL)\]/.test(l) ? lines.slice(i, i + 4) : []));
    console.log('--- logs/latest.log (warnings and errors)\n' + keep.join('\n').slice(0, 12000));
  }
}
// on Windows the game's Java can hold its jars a moment after it exits
try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.log(`note: could not remove ${work}: ${e.code || e.message}`); }
console.log(failed ? `${failed} failed` : 'all passed');
if (BARE) process.exit(0);
// then, on GitHub's Windows, the same with the mods people use the most (not the
// voice chat in the newest: with no sound card, as there, it ends the game)
if (!failed && win && process.env.CI && !MODS.length) {
  const sets = process.env.HH_GAME_VERSION
    ? ['fabric-api,sodium,iris,lithium,modmenu']
    : ['fabric-api,sodium,iris,lithium,flashback,simple-voice-chat,modmenu,litematica,xaeros-minimap', 'fabric-api,replaymod,distanthorizons,worldedit,jei,journeymap,fancymenu,emotecraft,essential'];
  for (const mods of sets) if (spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, HH_GAME_MODS: mods } }).status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
