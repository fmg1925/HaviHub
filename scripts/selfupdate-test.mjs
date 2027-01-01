// Havi Hub updates itself, for real: the program that was just built, installed
// (or as the portable .exe, or the AppImage), finds a newer version, downloads
// it, checks it, closes, and the newer one opens, with the person's things and
// settings as they were. The newer version is built here with another number,
// and github.com is a server of this computer, for that program only.
//   node scripts/selfupdate-test.mjs release
// On Windows it installs and uninstalls Havi Hub: only where CI is set.
// (setup-test.mjs runs it at its end, on GitHub)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { NAMES } = require('../src/main/updateways.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
if (win && !process.env.CI) {
  console.error('It installs and uninstalls Havi Hub: only where CI is set.');
  process.exit(1);
}
const release = path.resolve(process.argv[2] || 'release');
const NEXT = '1.7.90000';
let failed = 0;
const check = (name, ok, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? `  ${more}` : ''}`);
  if (!ok) failed++;
  return ok;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
  }
  return null;
};
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-selfupdate-'));

// ---- the newer version: the same program, with another number
function buildNext() {
  const out = path.join(work, 'next');
  const dist = path.join(root, 'dist');
  const kept = path.join(work, 'dist');
  fs.cpSync(dist, kept, { recursive: true });
  const env = { ...process.env, GITHUB_REF: `refs/tags/v${NEXT}`, HAVIHUB_DIST_OUT: out };
  const run = (...args) => {
    const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
    if (r.status !== 0) throw new Error(`${args.join(' ')}: code ${r.status}`);
  };
  try {
    run(path.join(root, 'scripts', 'build.mjs'));
    if (win) run(path.join(root, 'scripts', 'dist-win.cjs'), 'nsis', 'portable');
    else run(path.join(root, 'scripts', 'dist-linux.cjs'), 'AppImage');
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
    fs.cpSync(kept, dist, { recursive: true });
  }
  return out;
}

// ---- github.com, here
async function github(dir) {
  const key = path.join(work, 'key.pem');
  const cert = path.join(work, 'cert.pem');
  const made = ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe'].some(
    (exe) => spawnSync(exe, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=github.com'], { stdio: 'ignore' }).status === 0,
  );
  if (!made) throw new Error('no openssl');
  const names = fs.readdirSync(dir).filter((n) => /^HaviHub-.*\.(exe|AppImage)$/.test(n));
  const sums = names.map((n) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex')}  ${n}\n`).join('');
  const asked = [];
  const base = '/havihub/HaviHub/releases';
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    asked.push(url);
    if (url === `${base}/latest`) return res.writeHead(302, { location: `https://github.com${base}/tag/v${NEXT}` }).end();
    const name = url.startsWith(`${base}/download/v${NEXT}/`) ? path.posix.basename(url) : '';
    if (name === 'SHA256SUMS.txt') return res.writeHead(200, { 'content-type': 'text/plain' }).end(sums);
    if (!names.includes(name)) return res.writeHead(404).end();
    const file = path.join(dir, name);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(file).size });
    return fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, asked, close: () => (server.closeAllConnections(), server.close()) };
}

// ---- the program, and its page through the debugging port
const DEBUG = 9333;
const tasks = (name) => (win ? execFileSync('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split(/\r?\n/).filter((l) => l.startsWith('"')).length : 0);
function env(user) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(https?|all|no)_proxy$/i.test(k) || /^(GITHUB_REF|ELECTRON_RUN_AS_NODE)$/.test(k)) delete e[k];
  // (Linux: a home of its own, and no FUSE needed)
  return win ? e : { ...e, HOME: user, XDG_CONFIG_HOME: path.join(user, '.config'), XDG_DATA_HOME: path.join(user, '.local', 'share'), XDG_CACHE_HOME: path.join(user, '.cache'), APPIMAGE_EXTRACT_AND_RUN: '1', TMPDIR: work };
}
const ROOT = !win && process.getuid() === 0 ? ['--no-sandbox'] : [];
const start = (file, user, more = []) => spawn(file, [...ROOT, ...more], { detached: true, stdio: 'ignore', env: env(user) }).unref();
async function call(method, ...args) {
  const list = await fetch(`http://127.0.0.1:${DEBUG}/json`).then((r) => r.json());
  const page = list.find((t) => t.type === 'page' && t.url.startsWith('havihub://app/'));
  if (!page) throw new Error('no page yet');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('no socket')))));
  try {
    const said = new Promise((ok) => (ws.onmessage = (m) => ok(JSON.parse(m.data))));
    const late = new Promise((_, no) => setTimeout(() => no(new Error(`${method}: no answer`)), 240000).unref());
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `window.havihub.call(${JSON.stringify(method)}, ...${JSON.stringify(args)})` } }));
    const { result } = (await Promise.race([said, late])) || {};
    const r = result && result.result && result.result.value;
    if (!r || !r.ok) throw new Error(`${method}: ${JSON.stringify((r && r.error) || result)}`);
    return r.value;
  } finally {
    ws.close();
  }
}
const updates = async () => (await call('app.state')).update;
function stop() {
  if (win) for (const n of ['Havi Hub.exe', 'HaviHub.exe']) spawnSync('taskkill.exe', ['/F', '/T', '/IM', n], { stdio: 'ignore' });
  else for (const pid of ours()) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
}
// (Linux: the ones that run from this test's folder)
function ours() {
  return fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid).map(Number).filter((pid) => {
    try {
      return fs.readlinkSync(`/proc/${pid}/exe`).startsWith(work + path.sep);
    } catch {
      return false;
    }
  });
}

// What a person has. → whatever is not as it was
function leave(data, launcher) {
  const mine = {
    [path.join(launcher, 'instances', 'Mi perfil ñ', 'instance.cfg')]: '[General]\nConfigVersion=1.3\nInstanceType=OneSix\nname=Mi perfil ñ\n',
    [path.join(launcher, 'instances', 'Mi perfil ñ', 'mmc-pack.json')]: '{"components":[{"uid":"net.minecraft","version":"1.21.1","important":true}],"formatVersion":1}',
    [path.join(launcher, 'instances', 'Mi perfil ñ', 'minecraft', 'saves', 'Casa', 'level.dat')]: crypto.randomBytes(3000),
    [path.join(launcher, 'instances', 'Mi perfil ñ', 'minecraft', 'saves', 'Casa', 'region', 'r.0.0.mca')]: crypto.randomBytes(4 << 20),
    [path.join(launcher, 'instances', 'Mi perfil ñ', 'minecraft', 'mods', 'uno.jar')]: crypto.randomBytes(90000),
    [path.join(launcher, 'skins', 'mia.png')]: crypto.randomBytes(900),
    [path.join(data, 'playlog.json')]: JSON.stringify({ games: [{ id: 'Mi perfil ñ', name: 'Mi perfil ñ', mc: '1.21.1', start: 1e12, end: 1e12 + 3600000 }], logs: {} }),
  };
  for (const [f, what] of Object.entries(mine)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, what);
  }
  return () => Object.entries(mine).filter(([f, what]) => !fs.existsSync(f) || !fs.readFileSync(f).equals(Buffer.from(what))).map(([f]) => path.basename(f));
}

async function one(kind, next, hub) {
  console.log(`---- ${kind}`);
  const file = { setup: () => fs.readdirSync(release).find((n) => /-Setup\.exe$/.test(n)), portable: () => fs.readdirSync(release).find((n) => /-portable\.exe$/.test(n)), appimage: () => fs.readdirSync(release).find((n) => /\.AppImage$/.test(n)) }[kind]();
  const was = /^HaviHub-(\d+\.\d+\.\d+)-/.exec(file)[1];
  const user = path.join(work, 'home');
  const data = win ? path.join(process.env.APPDATA, 'havihub') : path.join(user, '.config', 'havihub');
  const launcher = win ? path.join(data, 'launcher') : path.join(user, '.local', 'share', 'havihub', 'launcher');
  let exe;
  if (kind === 'setup') {
    check('installed', spawnSync(path.join(release, file), ['/S'], { timeout: 240000 }).status === 0);
    exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'havihub', 'Havi Hub.exe');
  } else {
    exe = path.join(work, win ? 'Mi Havi Hub.exe' : 'Mi Havi Hub.AppImage');
    fs.copyFileSync(path.join(release, file), exe);
    fs.chmodSync(exe, 0o755);
  }
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ welcomeDone: true, tourDone: true, importPromptDone: true, language: 'pt', layout: 'modrinth', themePreset: 'modrinth' }));
  const changed = leave(data, launcher);
  const TEST = ['--remote-allow-origins=*', `--remote-debugging-port=${DEBUG}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP github.com:443 127.0.0.1:${hub.port}`];
  start(exe, user, TEST);
  const first = await until(() => updates(), 120000);
  if (!check(`${was} opens, and can update itself`, Boolean(first) && first.version === was && first.mode === 'auto', JSON.stringify(first && { v: first.version, mode: first.mode, channel: first.channel }))) return stop();
  const found = await call('update.check');
  check('it finds the newer one', found.newer && found.latest === NEXT, found.latest || JSON.stringify(found.error));
  const got = await call('update.install');
  if (!check('downloaded and checked', got.ready === NEXT, got.error ? JSON.stringify(got.error) : '')) return stop();
  check('the one that is open goes on until they say so', (await updates()).version === was);
  await call('update.restart').catch(() => {}); // (it closes before it answers)
  // it opens by itself, and says its version in its log
  const log = path.join(data, 'logs', 'havihub.log');
  const opened = await until(() => fs.readFileSync(log, 'utf8').includes(`Havi Hub ${NEXT} `), 180000);
  check('it closes, and the newer one opens by itself', Boolean(opened));
  await wait(8000);
  check('nothing of the person changed', !changed().length, changed().join(', '));
  stop();
  await wait(4000);
  start(exe, user, TEST);
  const now = await until(() => updates(), 120000);
  check('opened again, it is the newer one', Boolean(now) && now.version === NEXT, now ? now.version : 'it did not open');
  if (now) {
    const kept = (await call('app.state')).config;
    check('with its language and its layout', kept.language === 'pt' && kept.layout === 'modrinth', `${kept.language} ${kept.layout}`);
    const list = await call('instances.list');
    const names = (Array.isArray(list) ? list : list.instances).map((i) => i.name);
    check('its profiles', names.includes('Mi perfil ñ'), names.join(', '));
    check('and no update left to do', !now.newer && !now.ready);
  }
  const left = fs.readdirSync(kind === 'setup' ? path.join(data, 'updates') : path.dirname(exe)).filter((n) => /havihub-update-/.test(n));
  check('the download does not stay', !left.length, left.join(', '));
  stop();
  await wait(3000);
  if (kind === 'setup') {
    const home = path.dirname(exe);
    spawnSync(path.join(home, 'Uninstall Havi Hub.exe'), ['/S', `_?=${home}`], { timeout: 180000 });
    check('uninstalled, and their things stay', !fs.existsSync(exe) && !changed().length, changed().join(', '));
  }
}

let hub = null;
try {
  const next = process.env.HH_NEXT_DIR || buildNext();
  console.log(`built: ${fs.readdirSync(next).filter((n) => n.startsWith('HaviHub-')).join(', ')}`);
  const wanted = (win ? ['setup', 'portable'] : ['appimage']).filter((k) => fs.existsSync(path.join(next, NAMES[k](NEXT))));
  check('there is something to try', wanted.length > 0);
  hub = await github(next);
  for (const kind of wanted) await one(kind, next, hub);
} catch (e) {
  check('no error', false, e.stack);
} finally {
  stop();
  if (hub) hub.close();
  if (!process.env.HH_KEEP) fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  else console.log(work);
}
console.log(failed ? `${failed} FAILED` : 'all ok', tasks('Havi Hub.exe') ? '(still open)' : '');
process.exit(failed ? 1 : 0);
