// The encrypted accounts with a real keyring: what the window encrypts, the
// terminal opens, and the other way round (src/cli/keyring.js). In a session
// and a home of its own (dbus-run-session, gnome-keyring-daemon): the
// person's keyring is never reached. After npm run build:
//   node scripts/keyring-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const self = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(self));
const electron = path.join(root, 'node_modules/electron/dist/electron');

if (!process.env.HAVIHUB_KEYRING_HOME) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-keyring-'));
  for (const d of ['run', '.config', '.local/share', '.cache']) fs.mkdirSync(path.join(home, d), { recursive: true, mode: 0o700 });
  // nothing of the person's session goes in
  const env = {
    PATH: process.env.PATH,
    LANG: 'C.UTF-8',
    HOME: home,
    XDG_RUNTIME_DIR: path.join(home, 'run'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_CURRENT_DESKTOP: 'GNOME',
    HAVIHUB_KEYRING_HOME: home,
  };
  // a bus that starts nothing by itself: the desktop's portals would come up in it, and mount things here
  const bus = path.join(home, 'bus.conf');
  fs.writeFileSync(
    bus,
    `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:dir=${home}/run</listen><auth>EXTERNAL</auth>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`,
  );
  const r = spawnSync('dbus-run-session', [`--config-file=${bus}`, '--', process.execPath, self], { env, stdio: 'inherit', timeout: 120000, killSignal: 'SIGKILL' });
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  process.exit(r.status === 0 ? 0 : 1);
}

const home = process.env.HAVIHUB_KEYRING_HOME;
let failed = 0;
const check = (name, ok, more = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${more}`}`);
};
// in the background until this session's D-Bus ends
execFileSync('gnome-keyring-daemon', ['--unlock', '--components=secrets', '--daemonize'], { input: 'test', stdio: ['pipe', 'ignore', 'inherit'] });

// the window's side: Electron as any app uses it, with Havi Hub's name and a data folder of its own
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const app = path.join(home, 'app');
fs.mkdirSync(app);
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: 'main.js' }));
fs.writeFileSync(
  path.join(app, 'main.js'),
  `const { app, safeStorage } = require('electron'); const fs = require('fs');
const [what, from, to] = process.argv.slice(-3);
app.whenReady().then(() => {
  const data = fs.readFileSync(from);
  fs.writeFileSync(to, what === 'encrypt' ? safeStorage.encryptString(data.toString('utf8')) : safeStorage.decryptString(data));
  app.exit(0);
}).catch((e) => { console.error(e.message); app.exit(1); });`,
);
function window(what, data) {
  const [from, to] = ['in', 'out'].map((x) => path.join(home, x));
  fs.writeFileSync(from, data);
  fs.rmSync(to, { force: true });
  const r = spawnSync(electron, ['--ozone-platform=headless', '--no-sandbox', '--disable-gpu', app, what, from, to], { encoding: 'utf8', timeout: 30000 });
  if (!fs.existsSync(to)) throw new Error(`the window's side: ${r.status} ${r.stderr}`);
  return fs.readFileSync(to);
}

const { makeSafeStorage } = require('../src/cli/keyring.js');
const cacheFile = path.join(home, 'cache.json');
const terminal = () => makeSafeStorage({ exe: electron, args: [root], cacheFile: () => cacheFile, version: 'test' });
const text = '{"accounts":[{"token":"ñandú 名"}]}';
try {
  const s = terminal();
  check('the terminal finds the keyring', s.isEncryptionAvailable() && s.getSelectedStorageBackend() === 'gnome_libsecret', JSON.stringify([s.isEncryptionAvailable(), s.getSelectedStorageBackend()]));
  const byWindow = window('encrypt', text);
  check('the window encrypts with a real key', byWindow.subarray(0, 3).toString() === 'v11' && !byWindow.includes('token'), byWindow.subarray(0, 3).toString());
  const start = Date.now();
  check("the terminal opens the window's", s.decryptString(byWindow) === text);
  console.log(`     (${Date.now() - start} ms)`);
  check("the window opens the terminal's", window('decrypt', s.encryptString(text)).toString('utf8') === text);
  let wrong = null;
  try {
    wrong = terminal().decryptString(Buffer.concat([byWindow.subarray(0, 3), Buffer.alloc(32, 7)]));
  } catch {
    /* as it should */
  }
  check('one with another key is not taken for good', wrong === null || !wrong.startsWith('{'));
} catch (e) {
  check('to its end', false, e.stack);
}
process.exit(failed ? 1 : 0);
