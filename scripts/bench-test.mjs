// Measures the real Minecraft with Havi Hub's benchmark agent (build/agent,
// src/main/bench.js), in the game sandbox, in a real singleplayer world: the
// agent must find the game's FPS and the integrated server's tick times, and
// write them second by second. The world is made once by Mojang's dedicated
// server (its EULA is the same one every Minecraft player accepts; this
// writes eula.txt for that local, temporary server only).
//   Linux:   needs bubblewrap, a display (xvfb-run) and Java 21 or newer
//   node scripts/bench-test.mjs [download folder]
// JAVA_HOME picks the Java (to compare, run it with each); HH_VERSION the game.
// HH_STANDARD=1 measures in the standard test's world instead (made as Havi
// Hub makes it, opened by quick play), 10 s warm-up and HH_LENGTH seconds;
// HH_SHOT=folder keeps pictures of the screen while it measures.
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sandbox = require('../src/main/sandbox.js');
const bench = require('../src/main/bench.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
const VERSION = process.env.HH_VERSION || '1.21.1';
const WAIT = 300_000;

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
const indexFile = await get(index.url, path.join(cache, 'assets', 'indexes', `${index.id}.json`), index.sha1);
// the assets that aren't sounds (fonts, languages, shaders...): 26.x won't
// start without them
for (const [name, o] of Object.entries(JSON.parse(fs.readFileSync(indexFile, 'utf8')).objects)) {
  if (name.startsWith('minecraft/sounds/') || name.startsWith('minecraft/music/')) continue;
  const rel = path.join(o.hash.slice(0, 2), o.hash);
  await get(`https://resources.download.minecraft.net/${o.hash.slice(0, 2)}/${o.hash}`, path.join(cache, 'assets', 'objects', rel), o.hash);
}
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
// the agent, where every game may read it (as Havi Hub puts it)
const agentJar = path.join(root, 'dist', 'bench', 'havihub-bench.jar');
if (!fs.existsSync(agentJar)) execFileSync(process.execPath, [path.join(root, 'scripts', 'build-agent.mjs'), agentJar], { stdio: 'inherit' });
const jarIn = path.join(libs, 'havihub', 'havihub-bench.jar');
fs.mkdirSync(path.dirname(jarIn), { recursive: true });
fs.copyFileSync(agentJar, jarIn);

// a world, made once by the dedicated server
const worldCache = path.join(cache, `world-${VERSION}`);
if (!fs.existsSync(path.join(worldCache, 'level.dat'))) {
  const serverJar = await get(version.downloads.server.url, path.join(cache, `server-${VERSION}.jar`), version.downloads.server.sha1);
  const srv = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-server-'));
  fs.writeFileSync(path.join(srv, 'eula.txt'), 'eula=true\n');
  fs.writeFileSync(path.join(srv, 'server.properties'), 'level-name=world\nonline-mode=false\nserver-port=0\nspawn-protection=0\nlevel-seed=havihub\n');
  console.log('making a world with the dedicated server');
  const s = spawn(java, ['-Xmx2G', '-jar', serverJar, '--nogui'], { cwd: srv, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  s.stdout.on('data', (d) => {
    out += d;
    if (/Done \(/.test(out) && !s.stopping) {
      s.stopping = true;
      s.stdin.write('stop\n');
    }
  });
  await new Promise((r) => s.on('exit', r));
  if (!fs.existsSync(path.join(srv, 'world', 'level.dat'))) throw new Error('the server made no world:\n' + out.slice(-2000));
  fs.cpSync(path.join(srv, 'world'), worldCache, { recursive: true });
  fs.rmSync(srv, { recursive: true, force: true });
}
fs.cpSync(worldCache, path.join(mc, 'saves', 'Bench'), { recursive: true });
// HH_STANDARD=1: the standard test's own world instead (src/main/benchworld.js),
// made as Havi Hub makes it; quick play must open it with no screen between
const standard = process.env.HH_STANDARD === '1';
const benchworld = require('../src/main/benchworld.js');
// a profile that has been opened before: no first-start screens (they come
// before the world); the same settings every run
fs.writeFileSync(path.join(mc, 'options.txt'), 'version:3955\nonboardAccessibility:false\njoinedFirstServer:true\nrenderDistance:8\nsimulationDistance:8\nmaxFps:260\nenableVsync:false\ntutorialStep:none\nskipMultiplayerWarning:true\n');

const run = bench.newRunId();
const worldName = standard ? await benchworld.writeWorld(mc, run, VERSION) : 'Bench';
fs.mkdirSync(path.join(mc, 'havihub-benchmark'), { recursive: true });
fs.writeFileSync(path.join(mc, 'havihub-benchmark', `${run}.control`), bench.controlText(standard ? { mode: 'auto', warmup: 10, length: Number(process.env.HH_LENGTH) || 5 } : { mode: 'auto', warmup: 0, length: 5 }));
env.JDK_JAVA_OPTIONS = bench.toolOptions(jarIn, run, process.env.JDK_JAVA_OPTIONS);

const args = [
  ...parts.slice(1),
  java,
  '-Xmx3G',
  '-cp',
  cp.map(inLibs).join(path.delimiter),
  version.mainClass,
  '--username', 'Havi', '--version', VERSION, '--gameDir', mc, '--assetsDir', assets, '--assetIndex', index.id,
  '--uuid', '00000000000000000000000000000000', '--accessToken', '0', '--userType', 'legacy', '--versionType', 'release',
  '--width', '854', '--height', '480', '--quickPlaySingleplayer', worldName,
];

console.log(`measuring Minecraft ${VERSION} in ${standard ? 'the standard test world' : 'a singleplayer world'}, in the sandbox (${run})`);
const child = spawn(parts[0], args, { cwd: mc, env, stdio: ['pipe', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));
child.stdin.end();
const exited = new Promise((r) => child.on('exit', (code) => r(code)));
const statusFile = path.join(mc, 'havihub-benchmark', `${run}.status.json`);
const phases = new Set();
let shots = 0;
let status = null;
const done = await Promise.race([
  new Promise((r) => {
    const t = setInterval(() => {
      try {
        status = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
        phases.add(status.phase);
        // HH_SHOT=folder: a picture of the screen once a second while measuring
        if (process.env.HH_SHOT && status.phase === 'measuring') {
          shots++;
          spawn('import', ['-window', 'root', path.join(process.env.HH_SHOT, `shot-${shots}.png`)], { stdio: 'ignore' }).on('error', () => {});
        }
        if (status.phase === 'done' || status.phase === 'error') {
          clearInterval(t);
          r(true);
        }
      } catch {
        /* not yet */
      }
    }, 500);
  }),
  exited.then(() => false),
  new Promise((r) => setTimeout(() => r(false), WAIT)),
]);
const alive = child.exitCode === null;
child.kill();
await Promise.race([exited, new Promise((r) => setTimeout(r, 15000))]);

let failed = 0;
const expect = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
const parsed = bench.parseSamples(fs.existsSync(path.join(mc, 'havihub-benchmark', `${run}.jsonl`)) ? fs.readFileSync(path.join(mc, 'havihub-benchmark', `${run}.jsonl`), 'utf8') : '');
const stats = bench.stats(parsed.samples);
expect(/sandbox/.test(log), 'the game started through the sandbox');
expect(done && status && status.phase === 'done' && status.note === 'complete', `the agent measured to the end (${[...phases].join(' → ')}${status && status.note ? `: ${status.note}` : ''})`);
expect(alive, 'the game kept running while it was measured');
expect(parsed.header && parsed.header['java.vm.name'], `the header tells the Java (${parsed.header ? `${parsed.header['java.vm.name']} ${parsed.header['java.runtime.version']}` : 'none'})`);
expect(parsed.samples.length >= 4, `a sample every second (${parsed.samples.length})`);
expect(stats.fps && stats.fps.avg > 0, `FPS read from the game (avg ${stats.fps ? stats.fps.avg : '-'}, 1% low ${stats.fps ? stats.fps.low1 : '-'})`);
expect(stats.mspt && stats.mspt.avg > 0, `the integrated server's tick time read (avg ${stats.mspt ? stats.mspt.avg : '-'} ms, TPS ${stats.tps ? stats.tps.avg : '-'})`);
expect(stats.heap && stats.heap.max > 0 && stats.cpu, `memory and CPU (${stats.heap ? stats.heap.max : '-'} MB peak, CPU ${stats.cpu ? stats.cpu.avg : '-'}%)`);
if (standard) {
  expect(!/Failed to (load|parse) function|Couldn't load function|Unknown function/i.test(log), 'the datapack\'s functions load');
  expect(!/Failed to load datapacks|Couldn't load data ?pack/i.test(log), 'the datapack loads');
}
console.log(JSON.stringify({ java: bench.javaLabel(parsed.header), glDriver: parsed.header && parsed.header.glDriver, ...stats }, null, 1).slice(0, 1500));
if (failed) console.log('--- game output (end)\n' + log.slice(-5000));
try {
  if (process.env.HH_KEEP) console.log(`kept ${work}`);
  else fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
} catch (e) {
  console.log(`note: could not remove ${work}: ${e.code || e.message}`);
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
