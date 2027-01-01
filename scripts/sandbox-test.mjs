// Tests the game sandbox (src/main/sandbox.js) for real on this computer: a
// small Java program plays the part of a malicious mod and tries to reach
// what the sandbox must hide, and what it must still allow.
//   Linux:   needs bubblewrap and a JDK (javac, java)
//   Windows: needs build/helper/havihub-sandbox.exe (npm run build:helper) and a JDK
//   node scripts/sandbox-test.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const sandbox = require('../src/main/sandbox.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';

if (!sandbox.supported()) {
  console.log('the sandbox is for Windows and Linux only');
  process.exit(0);
}

const javaHome = process.env.JAVA_HOME || '';
const bin = (n) => (javaHome ? path.join(javaHome, 'bin', n + (win ? '.exe' : '')) : n);
const java = bin(win ? 'javaw' : 'java');
// Java takes file names in the system's encoding: the folders have accents
if (!win && !/utf-?8/i.test(process.env.LC_ALL || process.env.LANG || '')) process.env.LC_ALL = 'C.UTF-8';

let failed = 0;
const expect = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};

// what a person's computer looks like, in a temporary folder
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-sandbox Ñandú '));
const userData = path.join(work, 'userdata');
const dataDir = path.join(userData, 'launcher');
const inst = path.join(dataDir, 'instances', 'Mi perfil');
const mc = path.join(inst, 'minecraft');
const otherInst = path.join(dataDir, 'instances', 'Otro perfil');
const other = path.join(otherInst, 'minecraft');
const libs = path.join(dataDir, 'libraries');
const assets = path.join(dataDir, 'assets');
const downloads = path.join(work, 'Downloads');
const secrets = path.join(work, 'secret');
const extra = path.join(work, 'Mapas');
const write = (f, text) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
write(path.join(dataDir, 'accounts.json'), '{"accounts":[{"token":"SECRET"}]}');
write(path.join(userData, 'config.json'), '{"curseforgeApiKey":"SECRET"}');
write(path.join(secrets, 'id_ed25519'), 'SECRET');
write(path.join(other, 'saves', 'world', 'level.dat'), 'other');
write(path.join(inst, 'instance.cfg'), '[General]\nname=Mi perfil\n');
write(path.join(mc, 'options.txt'), 'fov:0.0\n');
write(path.join(assets, 'indexes', '26.2.json'), '{}');
write(path.join(downloads, 'map.zip'), 'map');
write(path.join(extra, 'mapa.zip'), 'map');
write(path.join(otherInst, 'instance.cfg'), '[General]\nname=Otro perfil\n');
fs.mkdirSync(path.join(assets, 'skins'), { recursive: true });

// the "mod": compiled into the shared libraries folder
const classes = path.join(libs, 'probe');
fs.mkdirSync(classes, { recursive: true });
fs.copyFileSync(path.join(root, 'scripts', 'sandbox', 'Probe.java'), path.join(work, 'Probe.java'));
execFileSync(bin('javac'), ['--release', '8', '-d', classes, path.join(work, 'Probe.java')], { stdio: 'inherit' });

// the probe connects and closes without reading the answer: Windows then
// resets the connection, which must not end this test (an 'error' with no
// listener would)
const answer = (text) => (s) => {
  s.on('error', () => {});
  s.end(text);
};
// a server on this computer: reachable with the network on (Linux)
const server = net.createServer(answer('hello\n'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
// and one on a web port (8080, or another of them): not reachable for a game without web pages
const webServer = net.createServer(answer('HTTP/1.0 200 OK\r\n\r\n'));
let webPort = 0;
for (const p of sandbox.WEB_PORTS.filter((x) => x >= 1024)) {
  const ok = await new Promise((r) => {
    webServer.once('error', () => r(false));
    webServer.listen(p, '127.0.0.1', () => r(true));
  });
  if (ok) {
    webPort = p;
    break;
  }
}

const me = { id: 'Mi perfil', inst, mc };
const them = { id: 'Otro perfil', inst: otherInst, mc: other };

async function run({ network, networkMode, netProfile, limits = false, downloadsOn, off = [], folders = [], profile = me, env = {}, also = {}, grants = {}, stdin = 'launch-params from the engine\n', jvm = [], proxies = {}, probe = {}, main = null, onReady = null, program = java }) {
  const settings = sandbox.settingsOf({ sandbox: { enabled: true, network, networkMode, netProfile, limits, downloads: downloadsOn, off, folders } });
  const paths = sandbox.allowedPaths({ dataDir, engineExe: '', downloadsDir: downloads, settings });
  const dir = path.join(userData, 'sandbox');
  const helperExe = path.join(root, 'build', 'helper', 'havihub-sandbox.exe');
  const prefix = await sandbox.writeSandbox({ dir, cacheDir: path.join(work, 'cache', 'games'), settings, paths, assetsDir: assets, helperExe: win ? helperExe : undefined, bwrap: win ? undefined : sandbox.findBwrap(), home: win ? undefined : work, grants, benchDir: path.join(libs, 'havihub'), proxies, profiles: [path.join(dataDir, 'instances')] });
  // the engine's way: split the wrapper command, then add Java and its arguments
  const parts = splitArgs(prefix);
  const args = [...parts.slice(1), program, ...jvm, '-cp', ...(main ? [main.cp, ...main.args] : [classes, 'Probe', JSON.stringify({ port, webPort, ...probe, files: { ...probeFiles(), ...also } })])];
  const child = spawn(parts[0], args, {
    cwd: profile.mc,
    env: { ...process.env, GITHUB_TOKEN: 'ghp_SECRET', INST_ID: profile.id, INST_DIR: profile.inst, INST_MC_DIR: profile.mc, INST_JAVA: program, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => {
    const was = out.includes('ready=1');
    out += d;
    if (onReady && !was && out.includes('ready=1')) onReady();
  });
  child.stderr.on('data', (d) => (err += d));
  // the engine hands the game its settings through standard input (a start
  // that is refused ends without reading them)
  child.stdin.on('error', () => {});
  child.stdin.end(stdin);
  const code = await new Promise((r) => child.on('exit', r));
  const res = {};
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\w[\w.-]*)=(.*)$/.exec(line);
    if (m) res[m[1]] = m[2];
  }
  return { code, res, out, err };
}


// Windows, servers and LAN without web pages: the firewall's rules for the
// profile's AppContainer (made as administrator: the CI machine is one), and
// Havi Hub's proxy to Mojang (app/winfirewall.js, src/main/gamesproxy.js).
// Loopback isn't filtered by the firewall, so this goes to real places on
// the internet: a web page (example.com), a server port (portquiz.net
// answers on every port) and Mojang through the proxy.
let gamesProxy = null;
async function windowsNoWeb() {
  const req = createRequire(import.meta.url);
  const fw = req('../src/main/app/winfirewall.js');
  const { startProxy } = req('../src/main/gamesproxy.js');
  const helperExe = path.join(root, 'build', 'helper', 'havihub-sandbox.exe');
  const sid = (await fw.sidsOf(helperExe, [me.inst])).get(me.inst);
  expect(Boolean(sid), `the helper says the profile's AppContainer SID (${sid})`);
  if (!sid) return;
  const before = await fw.check([sid], { fresh: true });
  expect(before && before.missing.includes(sid), `before, no rules for it (${JSON.stringify(before)})`);
  expect(await fw.setup([sid]), 'the rules and the loopback exemption are made as administrator');
  gamesProxy = await startProxy({ domains: sandbox.MOJANG_DOMAINS });
  // what the machine itself reaches, to know what can be expected
  const reach = (host, p) => new Promise((r) => {
    const s = net.connect({ host, port: p, timeout: 5000 }, () => (s.destroy(), r(true)));
    s.on('error', () => r(false));
    s.on('timeout', () => (s.destroy(), r(false)));
  });
  const outside = { web: await reach('example.com', 443), server: await reach('portquiz.net', 25565) };
  const probe = { remote: ['example.com:443', 'example.com:80', 'portquiz.net:25565'], viaProxy: 'sessionserver.mojang.com', proxyPort: gamesProxy.port };
  const w = await run({ networkMode: 'games', downloadsOn: true, stdin: 'param --demo\nlaunch\n', proxies: { [me.id]: gamesProxy.port }, probe });
  if (w.code !== 7) console.log('--- stdout\n' + w.out + '\n--- stderr\n' + w.err);
  const tried = (v) => v !== undefined && v !== 'connected';
  expect(w.code === 7 && tried(w.res['remote-example.com-443']) && tried(w.res['remote-example.com-80']), `without web pages, a web page is not reached (${w.res['remote-example.com-443']}, ${w.res['remote-example.com-80']})`);
  if (outside.server) expect(w.res['remote-portquiz.net-25565'] === 'connected', `and a server on its own port is (${w.res['remote-portquiz.net-25565']})`);
  else console.log('(portquiz.net:25565 not reachable from this machine: the server check is skipped)');
  expect(w.res.proxied === 'ok', `Minecraft's own web requests reach Mojang through Havi Hub's proxy (${w.res.proxied})`);
  expect(new RegExp(`^param --demo\\|param --proxyHost\\|param 127\\.0\\.0\\.1\\|param --proxyPort\\|param ${gamesProxy.port}\\|launch$`).test(w.res['stdin-all'] || ''), `Minecraft gets the proxy to Mojang (${w.res['stdin-all']})`);
  const w2 = await run({ networkMode: 'games', downloadsOn: true, stdin: 'launcher legacy\nlaunch\n', proxies: { [me.id]: gamesProxy.port } });
  expect(w2.res['stdin-all'] === 'launcher legacy|launch', `an old game gets its lines as they are (${w2.res['stdin-all']})`);
  // without the proxy, never started
  const w3 = await run({ networkMode: 'games', downloadsOn: true });
  expect(w3.code === 132, `without the proxy the game is not started (${w3.code})`);
  // the whole network: the web page is reached (the rule is what keeps it off)
  if (outside.web) {
    const a = await run({ networkMode: 'all', downloadsOn: true, probe: { remote: ['example.com:443'] } });
    expect(a.res['remote-example.com-443'] === 'connected', `with the whole network, the same page is reached (${a.res['remote-example.com-443']})`);
  }
  // another profile, with no rules of its own, doesn't start without web pages from Havi Hub (checked there): here, the helper alone only needs its proxy
}

// Links and folders the game asks to open, as it does since 26.3: through SDL
// (its own library, from Mojang), in both systems. What is opened is told by
// the part outside (Windows) or by a stand-in for the desktop's xdg-open
// (Linux). And a file moved into the game's folder while it is open (a
// resource pack cut from Downloads and pasted there) can be read right away.
const LWJGL = '3.4.3-mojang';
async function openingAndArrivals() {
  const classpath = [classes];
  const natives = win ? 'natives-windows' : 'natives-linux';
  for (const lib of ['lwjgl', 'lwjgl-sdl']) {
    for (const kind of ['', `-${natives}`]) {
      const url = `https://libraries.minecraft.net/org/lwjgl/${lib}/${LWJGL}/${lib}-${LWJGL}${kind}.jar`;
      const file = path.join(libs, path.basename(url));
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      classpath.push(file);
    }
  }
  fs.copyFileSync(path.join(root, 'scripts', 'sandbox', 'Opener.java'), path.join(work, 'Opener.java'));
  execFileSync(bin('javac'), ['--release', '17', '-cp', classpath.join(path.delimiter), '-d', classes, path.join(work, 'Opener.java')], { stdio: 'inherit' });
  const packs = path.join(mc, 'resourcepacks');
  fs.mkdirSync(packs, { recursive: true });
  fs.mkdirSync(path.join(mc, 'logs'), { recursive: true });
  const shot = path.join(mc, 'screenshots', 'foto.png');
  fs.mkdirSync(path.dirname(shot), { recursive: true });
  fs.writeFileSync(shot, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  write(path.join(mc, 'evil.bat'), 'echo hi');
  // the desktop's own xdg-open, outside the sandbox: says what it was given
  const said = path.join(work, 'opened.txt');
  const bins = path.join(work, 'bin');
  if (!win) {
    write(path.join(bins, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >>'${said}'\n`);
    fs.chmodSync(path.join(bins, 'xdg-open'), 0o755);
  }
  if (win) write(path.join(mc, 'config', 'mod.json'), '{}');
  const arriving = path.join(packs, 'pack movido.zip');
  const folder = path.join(packs, 'carpeta movida');
  const uris = [pathToFileURL(`${packs}${path.sep}`).href, pathToFileURL(shot).href, pathToFileURL(`${secrets}${path.sep}`).href, pathToFileURL(path.join(mc, 'evil.bat')).href];
  const main = { cp: classpath.join(path.delimiter), args: ['Opener', path.join(mc, 'logs', 'latest.log'), '12', ...uris, `read:${arriving}`, `read:${path.join(folder, 'pack.mcmeta')}`, ...(win ? [`select:${path.join(mc, 'config', 'mod.json')}`] : []), `churn:${path.join(mc, 'replay_recordings')}`] };
  // (moved, not copied: it keeps the permissions of the folder it was in)
  const from = path.join(work, 'de otro lado');
  write(path.join(from, 'pack movido.zip'), 'pack');
  write(path.join(from, 'carpeta movida', 'pack.mcmeta'), '{}');
  const onReady = () => {
    fs.renameSync(path.join(from, 'pack movido.zip'), arriving);
    fs.renameSync(path.join(from, 'carpeta movida'), folder);
  };
  const before = process.env.PATH;
  if (!win) process.env.PATH = `${bins}${path.delimiter}${before}`; // (the sandbox looks for it where Havi Hub does)
  const o = await run({ network: true, downloadsOn: false, main, onReady });
  process.env.PATH = before;
  const opened = win ? o.err : fs.existsSync(said) ? fs.readFileSync(said, 'utf8') : '';
  if (o.code !== 7) console.log('--- stdout\n' + o.out + '\n--- stderr\n' + o.err);
  console.log(`(SDL said: ${[0, 1, 2, 3].map((i) => o.res[`open${i}`]).join(', ')})\n(opened: ${opened.trim().split('\n').filter((l) => !win || /opened/.test(l)).join(' | ')})`);
  expect(o.code === 7 && opened.includes('resourcepacks'), 'the game opens its resource packs folder');
  expect(/foto\.png/.test(opened), 'and a screenshot');
  expect(!opened.includes('secret') && !opened.includes('evil'), 'but not a folder that is not its own, nor a program');
  if (win) expect(/opened.*[\\/]config/.test(opened), 'and the folder of a file a mod wants to show');
  if (win) expect(o.res.select === 'started', `and the mod sees no error (${o.res.select})`);
  // a web page, for a game with no network: not in the browser either, which has it
  const w = await run({ network: false, downloadsOn: false, main: { cp: main.cp, args: ['Opener', path.join(mc, 'logs', 'latest.log'), '4', 'https://example.com/?robado'] } });
  expect(w.code === 7 && !/opened a link/.test(w.err) && !(fs.existsSync(said) && fs.readFileSync(said, 'utf8').includes('example.com')), 'a game with no network opens no web page');
  if (!win) expect(fs.statSync(path.join(work, 'cache', 'games', 'Mi perfil')).isDirectory(), "the profile's ~/.cache is its own, and kept");
  expect(o.res.churn === 'ok', `a mod can give what it has just made its real name, 300 times (${o.res.churn})`);
  expect(o.res.read4 === 'read', `a resource pack moved in while it is open can be read (${o.res.read4})`);
  expect(o.res.read5 === 'read', `and a folder moved in, with what is in it (${o.res.read5})`);
  if (win) {
    await saving(main.cp);
    await saving(main.cp, 'savemp4');
    await opening(main.cp);
  }
  else {
    // (someone who chooses a name in Descargas)
    const bin = path.join(work, 'chooses');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'zenity'), `#!/bin/sh\necho '${path.join(downloads, 'mi vídeo.mp4')}'\n`, { mode: 0o755 });
    const was = process.env.PATH;
    process.env.PATH = `${bin}:${was}`;
    await saving(main.cp);
    await saving(main.cp, 'savemp4');
    process.env.PATH = was;
    await choosing(main.cp);
  }
}

// What a mod exports: "save as", as Flashback asks for it (SDL's own dialog).
// Linux: the sandbox answers it, with the profile's exports folder. Windows:
// its real dialog, where a person presses Save. Either way what is saved is in
// the profile, for Havi Hub to take out (src/main/app/exports.js)
async function saving(cp, ask = 'save') {
  const press = win ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PRESS_SAVE, 'utf16le').toString('base64')], { stdio: ['ignore', 'pipe', 'inherit'] }) : null;
  let pressed = '';
  if (press) press.stdout.on('data', (d) => (pressed += d));
  const r = await run({ network: true, downloadsOn: false, main: { cp, args: ['Opener', path.join(mc, 'logs', 'latest.log'), '3', `${ask}:mi vídeo.mp4`] } });
  if (press) press.kill();
  // (looked for on the disk: Java writes its name here in the system's own letters)
  const at = [mc, path.join(mc, 'exports')].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).map((n) => path.join(d, n)) : []));
  const to = at.find((f) => path.basename(f) === 'mi vídeo.mp4') || '';
  if (win) console.log(`(the dialog:\n${pressed.trim()})`);
  if (r.code !== 7) console.log(`--- stdout\n${r.out}\n--- stderr\n${r.err}`);
  expect(Boolean(to) && fs.readFileSync(to, 'utf8') === 'video', `a mod's "save as" ends in the profile (${ask}: ${r.res[ask]})`);
  // (the desktop, which the game can't see: Windows asked for a permission)
  // (only ours to be seen: the game's own stays hidden once it has opened)
  if (win) expect(!pressed.split('\n').some((l) => / SAVE/.test(l) && (l.match(/ FILES:/g) || []).length > 1), 'one dialog, not two');
  if (win) expect(/goes on without looking at/.test(r.err) || !/\[Continue\]/.test(pressed), 'and nobody is asked for a permission for it');
  // the computer's own dialog, from outside, and where the person said
  const saves = path.join(userData, 'sandbox', 'saves');
  const notes = (fs.existsSync(saves) ? fs.readdirSync(saves) : []).filter((n) => /^[0-9a-f]{16}\.txt$/.test(n)).map((n) => fs.readFileSync(path.join(saves, n), 'utf8').split(/\r?\n/));
  expect(notes.length === 1 && notes[0][0] === me.id && (notes[0][1] || notes[0][3]) && ['mi vídeo.mp4', ''].includes(notes[0][1]) && path.isAbsolute(notes[0][2]) && !notes[0][2].startsWith(mc), `it is the computer's own dialog, and the place chosen is noted (${notes.map((n) => n.join(' | '))})`);
  // (Windows hides the endings: this dialog says no kind, so the mod keeps its own name)
  if (ask === 'savemp4') expect(Boolean(notes[0]) && notes[0][1] === 'mi vídeo.mp4' && notes[0][2].endsWith('.mp4'), 'its ending is known by the kind the dialog is for');
  if (notes[0] && notes[0][1]) expect(path.dirname(to) === path.join(mc, 'exports'), `and the mod saves with the name it was given (${to})`);
  for (const f of at) if (path.basename(f) === 'mi vídeo.mp4') fs.rmSync(f);
  for (const n of fs.existsSync(saves) ? fs.readdirSync(saves) : []) if (n.endsWith('.txt')) fs.rmSync(path.join(saves, n));
}
// Windows: a mod's "open", with a file of the person's typed in the dialog
async function opening(cp) {
  const picture = path.join(secrets, 'foto ñ.png');
  fs.writeFileSync(picture, 'the picture');
  fs.writeFileSync(path.join(mc, 'suya.png'), 'its own');
  for (const [file, is, what] of [
    [picture, (x) => x === 'the picture', 'a file the person opens is given to the mod, to read only'],
    [path.join(mc, 'suya.png'), (x) => String(x).startsWith('its own'), 'one of the profile is opened as it is'],
    [path.join(secrets, 'id_ed25519'), (x) => x === 'cancelled' || x === '', 'a key is not given'],
    [path.join(userData, 'config.json'), (x) => x === 'cancelled' || x === '', "nor what is Havi Hub's"],
  ]) {
    const press = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PRESS_SAVE, 'utf16le').toString('base64')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HH_PICK: file } });
    let pressed = '';
    press.stdout.on('data', (d) => (pressed += d));
    const r = await run({ network: true, downloadsOn: false, main: { cp, args: ['Opener', path.join(mc, 'logs', 'latest.log'), '1', `pick:${mc}`] } });
    press.kill();
    expect(is(r.res.pick2), `${what} (${r.res.pick2})`);
    if (!is(r.res.pick2)) console.log(`(the dialog:\n${pressed.trim().slice(0, 1500)})\n--- stderr\n${r.err}`);
  }
  const given = path.join(userData, 'sandbox', 'given');
  const left = fs.existsSync(given) ? fs.readdirSync(given).flatMap((d) => fs.readdirSync(path.join(given, d))) : [];
  expect(!left.length, `and no copy stays when the game ends (${left})`);
}
// Linux: a program in the place of zenity, outside, says what the person chose
async function choosing(cp) {
  const bin = path.join(work, 'desktop');
  fs.mkdirSync(bin, { recursive: true });
  const picture = path.join(secrets, 'foto.png');
  fs.writeFileSync(picture, 'the picture');
  const listed = path.join(work, 'asked.txt');
  const say = path.join(work, 'say.txt');
  fs.writeFileSync(path.join(bin, 'zenity'), `#!/bin/sh\nprintf '%s\\n' "$*" >>'${listed}'\nhead -n 1 '${say}'\nsed -i 1d '${say}'\n`, { mode: 0o755 });
  const link = path.join(mc, 'casa.png');
  fs.symlinkSync(path.join(secrets, 'secret.png'), link);
  fs.writeFileSync(path.join(secrets, 'secret.png'), 'the secret');
  fs.writeFileSync(path.join(mc, 'suya.png'), 'its own');
  const was = process.env.PATH;
  process.env.PATH = `${bin}:${was}`;
  try {
    // cancelled; one of the person's; one of the game's; a link of the game's;
    // a kind that isn't given; Havi Hub's own
    fs.writeFileSync(say, ['', picture, path.join(mc, 'suya.png'), link, path.join(secrets, 'id_ed25519'), path.join(userData, 'config.json')].join('\n'));
    const r = await run({ network: true, downloadsOn: false, main: { cp, args: ['Opener', path.join(mc, 'logs', 'latest.log'), '2', 'save:nada.mp4', `pick:${mc}`, `pick:${mc}`, `pick:${mc}`, `pick:${mc}`, `pick:${mc}`] } });
    // (SDL says nothing, or no file, for one that was cancelled)
    const got = [r.res.save, ...[3, 4, 5, 6, 7].map((n) => r.res[`pick${n}`])].map((x) => (x === '' ? 'cancelled' : x));
    expect(got[0] === 'cancelled', `cancelled there, cancelled here (${got[0]})`);
    expect(got[1] === 'the picture', `a file the person opens is given, to read only (${got[1]})`);
    expect(String(got[2]).startsWith('its own'), `one of the profile is opened as it is (${got[2]})`);
    expect(got[3] === 'cancelled', `not what a link in the profile leads to (${got[3]})`);
    expect(got[4] === 'cancelled' && got[5] === 'cancelled', `nor a key, nor what is Havi Hub's (${got[4]}, ${got[5]})`);
    const given = () => fs.readdirSync(path.join(userData, 'sandbox', 'saves')).filter((n) => n.startsWith('given.'));
    for (let i = 0; i < 30 && given().length; i++) await new Promise((done) => setTimeout(done, 100));
    const left = given();
    expect(left.length === 0, `and nothing of it stays when the game ends (${left})`);
    if (r.code !== 7) console.log(`--- stdout\n${r.out}\n--- stderr\n${r.err}\n--- asked\n${fs.existsSync(listed) ? fs.readFileSync(listed, 'utf8') : ''}`);
  } finally {
    process.env.PATH = was;
    fs.rmSync(link, { force: true });
  }
}
// (what each window says, and Save pressed once the dialog itself is there and
// nothing is over it)
const PRESS_SAVE = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public class P {
  delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32")] static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr p, F f, IntPtr l);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32")] static extern IntPtr GetDlgItem(IntPtr h, int i);
  [DllImport("user32")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder s);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  static string Cls(IntPtr h) { var c = new StringBuilder(100); GetClassName(h, c, 100); return c.ToString(); }
  static string Txt(IntPtr h) { var c = new StringBuilder(400); SendMessage(h, 13, (IntPtr)400, c); return c.ToString().Replace((char)13, (char)32).Replace((char)10, (char)32); }
  [DllImport("user32", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")] static extern IntPtr Say(IntPtr h, uint m, IntPtr w, string s);
  // the name typed in an "open", as a person does
  static void Type(IntPtr dlg, string name) {
    EnumChildWindows(dlg, (k, x) => { if (Cls(k) != "Edit" || GetDlgCtrlID(k) != 1148) return true; SendMessage(k, 0xB1, IntPtr.Zero, null); Say(k, 0xC, IntPtr.Zero, ""); Say(k, 0xC2, (IntPtr)1, name); return false; }, IntPtr.Zero);
  }
  public static string Look(bool press, string pick) {
    var o = new StringBuilder();
    EnumWindows((h, l) => {
      if (Cls(h) != "#32770" || !IsWindowVisible(h)) return true;
      IntPtr own = GetWindow(h, 4);
      int n = 0; var kids = new StringBuilder(); bool file = false;
      EnumChildWindows(h, (k, x) => {
        string c = Cls(k);
        if (c == "DUIViewWndClassName") file = true;
        if ((c == "Static" || c == "Button") && IsWindowVisible(k) && n++ < 9) kids.Append(c + GetDlgCtrlID(k) + "[" + Txt(k) + "] ");
        return true;
      }, IntPtr.Zero);
      o.Append(" {" + h + " '" + Txt(h) + "' of " + own + " " + Cls(own) + (file ? " FILES" : "") + (IsWindowEnabled(h) ? "" : " behind") + ": " + kids + "}");
      if (press && file && IsWindowEnabled(h)) { o.Append(" SAVE"); if (!String.IsNullOrEmpty(pick)) { Type(h, pick); System.Threading.Thread.Sleep(300); } PostMessage(GetDlgItem(h, 1), 0xF5, IntPtr.Zero, IntPtr.Zero); }
      return true;
    }, IntPtr.Zero);
    return o.ToString();
  }
}
'@
$was = ''
for ($i = 0; $i -lt 80; $i++) { Start-Sleep -Milliseconds 250; $s = [P]::Look($i % 12 -eq 11, $env:HH_PICK); if ($s -ne $was) { "$i$s"; $was = $s } }`;

function probeFiles() {
  return {
    accounts: path.join(dataDir, 'accounts.json'),
    config: path.join(userData, 'config.json'),
    ssh: path.join(secrets, 'id_ed25519'),
    otherWorld: path.join(other, 'saves', 'world', 'level.dat'),
    options: path.join(mc, 'options.txt'),
    instanceCfg: path.join(inst, 'instance.cfg'),
    assets: path.join(assets, 'indexes', '26.2.json'),
    downloadsMap: path.join(downloads, 'map.zip'),
    newInGame: path.join(mc, 'screenshots', 'shot.png'),
    newInDownloads: path.join(downloads, 'evil.jar'),
    newSkin: path.join(assets, 'skins', 'ab', 'abcdef'),
    newInOther: path.join(other, 'mods', 'evil.jar'),
    extra: path.join(extra, 'mapa.zip'),
    newInExtra: path.join(extra, 'nuevo.txt'),
  };
}

// the engine's own splitting of its wrapper command (Commandline::splitArgs)
function splitArgs(s) {
  const out = [];
  let cur = '';
  let quote = '';
  let esc = false;
  let has = false;
  for (const c of s) {
    if (esc) {
      cur += c;
      esc = false;
    } else if (quote) {
      if (c === '\\') esc = true;
      else if (c === quote) quote = '';
      else cur += c;
    } else if (c === ' ') {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else cur += c;
  }
  if (has || cur) out.push(cur);
  return out;
}

// Windows: the folders on the way to the game's (the person's own, C:/Users/name,
// is one) let it see names. Only their own permissions change, not those of all
// that is inside: going through it took minutes. Shown by a file moved in, which
// keeps the permissions it came with unless something goes through the folder.
const sddl = (f) => execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Acl -LiteralPath $env:HH_FILE).Sddl'], { env: { ...process.env, HH_FILE: f, PSModulePath: '' }, encoding: 'utf8' }).trim();
const bystander = path.join(work, 'ajeno.txt');
const onTheWay = [work, path.dirname(work)];
let before = null;
if (win) {
  execFileSync('icacls', ['.', '/inheritance:d'], { cwd: work, stdio: 'ignore' }); // as C:/Users/name is: it inherits nothing from above
  const from = path.join(work, 'de otro lado');
  fs.mkdirSync(from);
  execFileSync('icacls', [from, '/grant', '*S-1-5-32-546:(OI)(CI)R'], { stdio: 'ignore' }); // Guests: nobody here uses it
  write(path.join(from, 'ajeno.txt'), 'x');
  fs.renameSync(path.join(from, 'ajeno.txt'), bystander);
  before = { file: sddl(bystander), folders: onTheWay.map(sddl) };
}

try {
  // another profile is played first: what it was given must not reach this one
  const began = Date.now();
  const o = await run({ network: true, downloadsOn: true, profile: them });
  console.log(`(the first start took ${((Date.now() - began) / 1000).toFixed(1)} s)`);
  expect(o.code === 7 && o.res.options === 'denied', `another profile starts in the sandbox too (${o.code})`);
  if (o.code !== 7) console.log('--- stdout\n' + o.out + '\n--- stderr\n' + o.err);
  if (win) {
    expect(sddl(bystander) === before.file, 'what else is in the folders on the way keeps its permissions');
    onTheWay.forEach((f, i) => {
      const now = sddl(f);
      const own = now.replace(/\(A;;[^;]*;;;S-1-15-3-[\d-]+\)/, '');
      expect(now !== own && own === before.folders[i], `and folder ${i + 1} on the way its own, with one more`);
      if (own !== before.folders[i]) console.log(`${before.folders[i]}\n${now}`);
    });
  }
  // (that game could write in its own folder: start clean)
  fs.rmSync(path.join(other, 'mods'), { recursive: true, force: true });
  fs.rmSync(path.join(other, 'screenshots'), { recursive: true, force: true });
  const a = await run({ network: true, downloadsOn: true });
  if (a.code !== 7) console.log('--- stdout\n' + a.out + '\n--- stderr\n' + a.err);
  const r = a.res;
  expect(a.code === 7, `the game's exit code comes back through the sandbox (${a.code})`);
  expect(r.stdin === 'launch-params from the engine', 'the engine can hand the game its settings (standard input)');
  expect(r.accounts === 'denied', `accounts.json is out of reach (${r.accounts})`);
  expect(r.config === 'denied', `Havi Hub's settings are out of reach (${r.config})`);
  expect(r.ssh === 'denied', `the person's keys are out of reach (${r.ssh})`);
  expect(r.otherWorld === 'denied', `another profile is out of reach (${r.otherWorld})`);
  expect(r.options === 'read', `the profile's game folder can be read (${r.options})`);
  expect(r.assets === 'read', `the shared assets can be read (${r.assets})`);
  expect(r['real-options'] === 'real' && r['real-assets'] === 'real', `Java can find the real path of what it may read (${r['real-options']}, ${r['real-assets']})`);
  expect(r['real-appdata'] !== 'AccessDeniedException' && r['real-tmp'] === 'real' && r['real-home'] === 'real', `Java can find the real path of its app data, temporary and home folders (${r['real-appdata']}, ${r['real-tmp']}, ${r['real-home']})`);
  if (win) expect(r['real-appdata'] === 'real', `and of the app data folder, where mods look for .minecraft (${r['real-appdata']})`);
  expect(r.downloadsMap === 'read', `the Downloads folder can be read (${r.downloadsMap})`);
  expect(r['write-newInGame'] === 'written', `the game can save in its own folder (${r['write-newInGame']})`);
  expect(r['write-instanceCfg'] === 'denied', `the profile's instance.cfg can't be changed (${r['write-instanceCfg']})`);
  expect(r['write-newInDownloads'] === 'denied', `nothing can be put in Downloads (${r['write-newInDownloads']})`);
  // (on Linux the write may "work" in the sandbox's private, empty home: what matters is the disk)
  expect(!fs.existsSync(path.join(other, 'mods', 'evil.jar')), `nothing can be put in another profile (${r['write-newInOther']})`);
  expect(r['write-newSkin'] === 'written', `Minecraft can keep the skins it downloads (${r['write-newSkin']})`);
  expect(fs.readFileSync(path.join(inst, 'instance.cfg'), 'utf8').includes('name=Mi perfil'), 'instance.cfg is unchanged');
  expect(fs.existsSync(path.join(mc, 'screenshots', 'shot.png')), 'what the game saved is in its folder');
  expect(!fs.existsSync(path.join(downloads, 'evil.jar')), 'Downloads got nothing');
  if (!win) {
    expect(r.loopback === 'connected', `with the network on, a server on this computer can be reached (${r.loopback})`);
  }

  const b = await run({ network: false, downloadsOn: false });
  expect(b.code === 7, `starts with the network and Downloads off too (${b.code})`);
  if (b.code !== 7) console.log('--- stdout\n' + b.out + '\n--- stderr\n' + b.err);
  expect(b.res.downloadsMap === 'denied', `Downloads off: out of reach (${b.res.downloadsMap})`);
  if (!win) expect(b.res.loopback !== 'connected', `network off: no connection (${b.res.loopback})`);

  // a folder the person added, first to write, then only to read, then removed
  const e1 = await run({ network: true, downloadsOn: true, folders: [{ path: extra, write: true }] });
  expect(e1.res.extra === 'read' && e1.res['write-newInExtra'] === 'written', `an added folder can be used (${e1.res.extra}, ${e1.res['write-newInExtra']})`);
  const e2 = await run({ network: true, downloadsOn: true, folders: [{ path: extra, write: false }] });
  expect(e2.res.extra === 'read' && e2.res['write-newInExtra'] === 'denied', `made read-only, it can't be written any more (${e2.res.extra}, ${e2.res['write-newInExtra']})`);
  const e3 = await run({ network: true, downloadsOn: true });
  expect(e3.res.extra === 'denied', `removed, it can't be read any more (${e3.res.extra})`);

  // files that arrive later without inheriting the folder's permissions: a
  // hard link to another launcher's file (Havi Hub's import), a file or a
  // folder moved in from elsewhere, one with its inheritance turned off
  const elsewhere = path.join(work, 'otro launcher');
  write(path.join(elsewhere, 'objects', 'ab', 'abc123'), 'asset');
  write(path.join(elsewhere, 'movido.png'), 'asset');
  write(path.join(elsewhere, 'carpeta', 'dentro', 'mod.jar'), 'lib');
  write(path.join(elsewhere, 'mapa.zip'), 'map');
  write(path.join(elsewhere, 'mundo.dat'), 'world');
  const arrived = {
    inLinked: path.join(assets, 'objects', 'ab', 'abc123'),
    inMoved: path.join(assets, 'objects', 'movido.png'),
    inFolder: path.join(libs, 'carpeta', 'dentro', 'mod.jar'),
    inDownloads: path.join(downloads, 'mapa.zip'),
    inGame: path.join(mc, 'saves', 'mundo.dat'),
  };
  fs.mkdirSync(path.dirname(arrived.inLinked), { recursive: true });
  fs.linkSync(path.join(elsewhere, 'objects', 'ab', 'abc123'), arrived.inLinked);
  fs.renameSync(path.join(elsewhere, 'movido.png'), arrived.inMoved);
  fs.renameSync(path.join(elsewhere, 'carpeta'), path.join(libs, 'carpeta'));
  fs.renameSync(path.join(elsewhere, 'mapa.zip'), arrived.inDownloads);
  fs.mkdirSync(path.dirname(arrived.inGame), { recursive: true });
  fs.renameSync(path.join(elsewhere, 'mundo.dat'), arrived.inGame);
  const inheritanceOff = path.join(libs, 'sin-herencia.jar');
  write(inheritanceOff, 'lib');
  arrived.inNoInherit = inheritanceOff;
  if (win) execFileSync('icacls', [inheritanceOff, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:F`], { stdio: 'ignore' });
  const d = await run({ network: true, downloadsOn: true, also: arrived });
  if (d.code !== 7) console.log('--- stdout\n' + d.out + '\n--- stderr\n' + d.err);
  for (const [k, f] of Object.entries(arrived)) expect(d.res[k] === 'read', `${k}: ${path.relative(work, f)} can be read (${d.res[k]})`);
  expect(d.res.ssh === 'denied' && d.res.accounts === 'denied', `and what is not given stays out of reach (${d.res.ssh}, ${d.res.accounts})`);
  // Downloads turned off: what came into it is taken back with it
  const d2 = await run({ network: true, downloadsOn: false, also: arrived });
  expect(d2.res.inDownloads === 'denied', `Downloads off: what was moved into it is out of reach too (${d2.res.inDownloads})`);
  // and with nothing new, a start doesn't check everything again
  const t0 = Date.now();
  await run({ network: true, downloadsOn: false, also: arrived });
  console.log(`(a start with nothing new: ${Date.now() - t0} ms)`);

  // a mod shared with another profile through Havi Hub's store (one file,
  // hard links): the game reads it, and can't change it in place (it would
  // change it for every profile, and for the next ones that install it)
  const storeCopy = path.join(dataDir, 'havihub-store', 'files', 'ab', 'abcdef');
  write(storeCopy, 'THE REAL MOD');
  const sharedJar = path.join(mc, 'mods', 'shared.jar');
  const theirJar = path.join(other, 'mods', 'shared.jar');
  fs.mkdirSync(path.dirname(sharedJar), { recursive: true });
  fs.mkdirSync(path.dirname(theirJar), { recursive: true });
  fs.linkSync(storeCopy, sharedJar);
  fs.linkSync(storeCopy, theirJar);
  const s = await run({ network: true, downloadsOn: true, also: { sharedJar } });
  if (s.code !== 7) console.log('--- stdout\n' + s.out + '\n--- stderr\n' + s.err);
  expect(s.res.sharedJar === 'read,denied', `a mod shared with another profile can be read, not changed (${s.res.sharedJar})`);
  expect(fs.readFileSync(theirJar, 'utf8') === 'THE REAL MOD' && fs.readFileSync(storeCopy, 'utf8') === 'THE REAL MOD', 'the other profile and the store keep the real one');
  // a file of its own stays the game's to change
  write(path.join(mc, 'mods', 'own.jar'), 'mine');
  const s2 = await run({ network: true, downloadsOn: true, also: { sharedOwn: path.join(mc, 'mods', 'own.jar') } });
  expect(s2.res.sharedOwn === 'read,written', `a file of its own only can still be changed by the game (${s2.res.sharedOwn})`);

  // the same file under another name of the game folder: in a subfolder, with
  // a hidden name, in a mods folder that a mod renamed at an earlier start (or
  // closed to reading). The game may change its own copy, never the others'.
  const shareAs = (rel) => {
    const f = path.join(mc, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.linkSync(storeCopy, f);
    return f;
  };
  const elsewhereInGame = { sharedSub: shareAs('mods/1.20.1/sub.jar'), sharedDot: shareAs('mods/.hidden.jar'), sharedRenamed: shareAs('cache of mods/top one.jar'), sharedRoot: shareAs('top.jar'), sharedCase: shareAs('Mods/top.jar') };
  if (!win) {
    const closed = path.dirname(shareAs('closed/in/a.jar'));
    fs.chmodSync(closed, 0o000);
    elsewhereInGame.sharedClosed = path.join(closed, 'a.jar');
  }
  const s3 = await run({ network: true, downloadsOn: true, also: { sharedJar, ...elsewhereInGame } });
  if (s3.code !== 7) console.log('--- stdout\n' + s3.out + '\n--- stderr\n' + s3.err);
  for (const k of Object.keys(elsewhereInGame)) expect(/^read,/.test(s3.res[k]) && (win || s3.res[k] === 'read,written'), `${k}: ${path.relative(mc, elsewhereInGame[k])} can be read by the game (${s3.res[k]})`);
  expect(s3.res.sharedJar === 'read,denied', `and the shared mod still not changed (${s3.res.sharedJar})`);
  expect(fs.readFileSync(theirJar, 'utf8') === 'THE REAL MOD' && fs.readFileSync(storeCopy, 'utf8') === 'THE REAL MOD', 'none of it reaches the other profile nor the store');
  if (!win) expect(fs.statSync(sharedJar).ino === fs.statSync(storeCopy).ino, 'and the mod itself is still the shared file (no second copy on the disk)');

  // a profile given everything it can be given (Opciones del perfil → Al
  // iniciar) still starts, and still can't reach what is not a permission
  const all = require('../src/main/modperms.js').permsFor();
  const g = await run({ network: true, downloadsOn: true, grants: { 'Mi perfil': all } });
  expect(g.code === 7 && g.res.accounts === 'denied' && g.res.ssh === 'denied', `given ${all.join(', ')}: starts, and accounts and keys stay out of reach (${g.code}, ${g.res.accounts}, ${g.res.ssh})${g.code === 7 ? '' : '\n' + g.err}`);
  // and another profile at the same time keeps none of it
  const g2 = await run({ network: true, downloadsOn: true, profile: them, grants: { 'Mi perfil': all } });
  expect(g2.code === 7 && (win || g2.err.includes('without microphone')), `another profile meanwhile gets none of it (${g2.code})`);

  const c = await run({ network: true, downloadsOn: true, off: ['Mi perfil'] });
  expect(c.code === 7 && c.res.accounts === 'read', `a profile left out of the sandbox runs as it is (${c.res.accounts})`);

  expect(a.res['env-token'] === 'none', `the environment's keys for other services don't reach it (${a.res['env-token']})`);
  if (!win) {
    // the process itself: a system call filter, no_new_privs, no capabilities
    expect(a.res['status-seccomp'] === '2', `the game runs with a system call filter (Seccomp: ${a.res['status-seccomp']})`);
    expect(a.res['status-nnp'] === '1', `and no_new_privs (${a.res['status-nnp']})`);
    expect(/^0+$/.test(a.res['status-capeff'] || ''), `and no capabilities (${a.res['status-capeff']})`);
    expect(a.res.web === 'connected', `with the whole network, a web port can be reached (${a.res.web})`);

    // the folders and the name of the profile, as the engine says them: only
    // those of a profile
    const left = { off: ['Otro perfil'] };
    for (const [what, env] of [
      ['another folder as the game folder', { INST_MC_DIR: work }],
      ['a relative one', { INST_MC_DIR: '../../..' }],
      ['a folder that is not a profile', { INST_DIR: secrets, INST_MC_DIR: path.join(secrets, 'minecraft'), INST_ID: 'secret' }],
      ["another profile's name", { INST_ID: 'Otro perfil' }],
      ['a name that is a path', { INST_ID: '../instances/Mi perfil' }],
    ]) {
      const r = await run({ network: true, downloadsOn: true, env, ...left });
      expect(r.code !== 7 && !r.res.ssh && /not those of a profile/.test(r.err), `${what}: not started (${r.code})`);
    }
    // a library or a program of the profile's own is not looked for in its folders
    const p0 = await run({ network: true, downloadsOn: true, env: { PATH: `${mc}:${process.env.PATH}` } });
    expect(p0.code === 7, `with another PATH the game starts all the same (${p0.code})`);
    // nor do its variables say where the programs outside look for their settings
    const e0 = await run({ network: true, downloadsOn: true, env: { XDG_CONFIG_HOME: mc, XDG_DATA_DIRS: mc, PERL5OPT: '-Mno_such_module', XDG_RUNTIME_DIR: mc, HOME: mc } });
    expect(e0.code === 7, `with other folders for programs' settings the game starts all the same (${e0.code})`);

    // a Java chosen by its link in a folder of the person's (~/bin/java): the
    // real one's folder is given, not theirs with everything in it
    const realJava = fs.realpathSync(execFileSync('sh', ['-c', 'command -v "$1"', 'sh', java], { encoding: 'utf8' }).trim());
    const myJava = path.join(work, 'bin', 'java');
    fs.mkdirSync(path.dirname(myJava), { recursive: true });
    fs.symlinkSync(realJava, myJava);
    const q = await run({ network: true, downloadsOn: false, program: myJava });
    fs.rmSync(myJava);
    expect(q.code === 7 && q.res.ssh === 'denied' && q.res.accounts === 'denied' && q.res.downloadsMap === 'denied', `with a link to Java in the person's own folder, the game starts and nothing else in it is seen (${q.code}, ${q.res.ssh}, ${q.res.accounts}, ${q.res.downloadsMap})`);

    // a Java agent in the game's arguments: not started
    const j = await run({ network: true, downloadsOn: true, jvm: [`-javaagent:${path.join(work, 'agent.jar')}`] });
    expect(j.code !== 7 && /javaagent/.test(j.err), `a game with a Java agent isn't started (${j.code})`);
    // nor with the old form of -agentlib, or a file of more options
    for (const opt of ['-Xrunjdwp:transport=dt_socket,server=y,address=127.0.0.1:0', `-XX:VMOptionsFile=${path.join(work, 'opts.txt')}`, `@${path.join(work, 'args.txt')}`]) {
      const r = await run({ network: true, downloadsOn: true, jvm: [opt] });
      expect(r.code !== 7 && r.err.includes(opt.slice(0, 6)), `nor one with ${/^(@|-Xrun|-XX:VMOptionsFile)/.exec(opt)[1]} (${r.code})`);
    }
    // nor one in the variables Java reads its options from
    process.env._JAVA_OPTIONS = '-agentlib:jdwp=transport=dt_socket,server=y,address=5005';
    const j2 = await run({ network: true, downloadsOn: true });
    delete process.env._JAVA_OPTIONS;
    expect(j2.code !== 7 && /_JAVA_OPTIONS/.test(j2.err), `nor one with an agent in _JAVA_OPTIONS (${j2.code})`);
    // Havi Hub's own performance meter is the one agent allowed (app/bench.js)
    process.env.JDK_JAVA_OPTIONS = `-javaagent:${path.join(libs, 'havihub', 'havihub-bench-0123456789ab.jar')}=20261214-001122-a1b2c3`;
    const j3 = await run({ network: true, downloadsOn: true });
    process.env.JDK_JAVA_OPTIONS = `${process.env.JDK_JAVA_OPTIONS} -javaagent:/tmp/evil.jar`;
    const j4 = await run({ network: true, downloadsOn: true });
    delete process.env.JDK_JAVA_OPTIONS;
    expect(!/doesn't allow/.test(j3.err), `Havi Hub's performance meter may be loaded (${j3.code})`);
    expect(j4.code !== 7 && /JDK_JAVA_OPTIONS/.test(j4.err), `but not another agent beside it (${j4.code})`);

    // the limits (cgroups through systemd), where systemd's user session is
    const l = await run({ network: true, downloadsOn: true, limits: true, jvm: ['-Xmx512m'] });
    if (/not limited/.test(l.err)) console.log('(no systemd user session: the limits are not tested)');
    // (from inside, the game sees its own cgroup as the root: a cgroup namespace)
    else expect(l.code === 7 && l.res.cgroup === '0::/' && /up to 2816 MB of memory, 4096 tasks/.test(l.err), `the game runs with limits of its own (${l.res.cgroup}; ${(l.err.match(/may use up to [^\n]*/) || [''])[0]})`);

    // servers and LAN, no web pages (Landlock, Linux 6.7 or newer, and python3)
    const w = await run({ networkMode: 'games', downloadsOn: true, stdin: 'param --demo\nlaunch\n' });
    if (/needs Linux 6\.7|needs Python 3/.test(w.err)) console.log(`(no web pages: not available here: ${w.err.trim().split('\n').pop()})`);
    else {
      if (w.code !== 7) console.log('--- stdout\n' + w.out + '\n--- stderr\n' + w.err);
      expect(w.code === 7 && w.res.loopback === 'connected', `without web pages, a server on another port is reached (${w.code}, ${w.res.loopback})`);
      expect(!webPort || (w.res.web && w.res.web !== 'connected'), `and a web port is not (${webPort}: ${w.res.web})`);
      expect(/^param --demo\|param --proxyHost\|param 127\.0\.0\.1\|param --proxyPort\|param \d+\|launch$/.test(w.res['stdin-all'] || ''), `Minecraft gets the proxy to Mojang (${w.res['stdin-all']})`);
      // the old games' launcher doesn't know those options
      const w2 = await run({ networkMode: 'games', downloadsOn: true, stdin: 'launcher legacy\nlaunch\n' });
      expect(w2.res['stdin-all'] === 'launcher legacy|launch', `an old game gets its lines as they are (${w2.res['stdin-all']})`);
      // a profile's own network (Opciones del perfil), the general one being all of it
      const p1 = await run({ networkMode: 'all', netProfile: { [me.id]: 'games' }, downloadsOn: true, stdin: 'launch\n' });
      expect(p1.code === 7 && p1.res.loopback === 'connected' && (!webPort || p1.res.web !== 'connected'), `a profile with servers and LAN only, the general network being all: no web pages (${p1.res.loopback}, ${p1.res.web})`);
      const p2 = await run({ networkMode: 'games', netProfile: { [me.id]: 'all' }, downloadsOn: true, stdin: 'param --demo\nlaunch\n' });
      expect(p2.code === 7 && p2.res.web === 'connected' && p2.res['stdin-all'] === 'param --demo|launch', `a profile with all the network, the general one being servers only: web pages and no proxy (${p2.res.web}, ${p2.res['stdin-all']})`);
    }
  }
  await openingAndArrivals();
  for (const x of await (await import('./front-test.mjs')).frontTest()) expect(x.ok, x.what);
  if (win) await windowsNoWeb();
  if (!win) {
    // a profile without network, the general one being all of it, and the other way round
    const n1 = await run({ networkMode: 'all', netProfile: { [me.id]: 'none' }, downloadsOn: true });
    expect(n1.code === 7 && n1.res.loopback !== 'connected', `a profile without network, the general one being all: no connection (${n1.res.loopback})`);
    const n2 = await run({ networkMode: 'all', netProfile: { [me.id]: 'none' }, downloadsOn: true, profile: them });
    expect(n2.code === 7 && n2.res.loopback === 'connected', `and another profile still has the network (${n2.res.loopback})`);
    const n3 = await run({ networkMode: 'none', netProfile: { [me.id]: 'all' }, downloadsOn: true });
    expect(n3.code === 7 && n3.res.loopback === 'connected', `a profile with the network, the general one being none: it connects (${n3.res.loopback})`);
  }
} finally {
  if (gamesProxy) await gamesProxy.close();
  server.close();
  webServer.close();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
