// Runs the real Minecraft in the game sandbox (src/main/sandbox.js) and waits
// for it to reach the title screen: graphics (OpenGL), sound, its own folder
// and the shared libraries all have to work from inside. Downloads the game
// from Mojang (once, into the folder given), like the engine would.
//   Linux:   needs bubblewrap, a display (xvfb-run) and Java 21
//   Windows: needs build/helper/havihub-sandbox.exe and Java 21; with no
//            graphics card, Mesa's DLLs next to java.exe (GLFW loads
//            opengl32.dll from there first)
//   node scripts/sandbox-game-test.mjs [download folder]
import { spawn } from 'node:child_process';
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
const VERSION = '1.21.1';
const WAIT = 240_000;

if (!sandbox.supported()) {
  console.log('the sandbox is for Windows and Linux only');
  process.exit(0);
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
await get(index.url, path.join(cache, 'assets', 'indexes', `${index.id}.json`), index.sha1);
fs.cpSync(store, libs, { recursive: true });
fs.cpSync(path.join(cache, 'assets'), assets, { recursive: true });
const inLibs = (f) => path.join(libs, path.relative(store, f));

const env = { ...process.env, INST_ID: 'Mi perfil', INST_DIR: inst, INST_MC_DIR: mc, INST_JAVA: java, GALLIUM_DRIVER: 'llvmpipe' };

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
  ...parts.slice(1),
  java,
  '-Xmx2G',
  '-cp',
  cp.map(inLibs).join(path.delimiter),
  version.mainClass,
  '--username', 'Havi', '--version', VERSION, '--gameDir', mc, '--assetsDir', assets, '--assetIndex', index.id,
  '--uuid', '00000000000000000000000000000000', '--accessToken', '0', '--userType', 'legacy', '--versionType', 'release',
  '--width', '854', '--height', '480',
];

console.log(`starting Minecraft ${VERSION} in the sandbox`);
const child = spawn(parts[0], args, {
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
      if (/Created: \d+x\d+x\d+ minecraft:textures\/atlas\/blocks\.png-atlas/.test(log)) {
        clearInterval(t);
        r(true);
      }
    }, 1000);
  }),
  exited.then(() => false),
  new Promise((r) => setTimeout(() => r(false), WAIT)),
]);
await new Promise((r) => setTimeout(r, ready ? 5000 : 0));
const alive = child.exitCode === null;
child.kill();
await Promise.race([exited, new Promise((r) => setTimeout(r, 15000))]);

let failed = 0;
const expect = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
expect(/sandbox/.test(log), 'the game started through the sandbox');
expect(ready, 'Minecraft loaded its textures: the title screen is up');
expect(alive, 'and kept running until it was closed');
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
process.exit(failed ? 1 : 0);
