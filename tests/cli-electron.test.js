// What the terminal gives the core in Electron's place (src/cli/electron.js):
// the same folders, the trash, and a clear error for everything it has not
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-stand-'));
const bin = path.join(home, 'bin');
fs.mkdirSync(bin);
for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'HAVIHUB_USER_DATA', 'LC_ALL', 'LC_MESSAGES', 'LANGUAGE']) delete process.env[k];
Object.assign(process.env, { HOME: home, PATH: `${bin}:${process.env.PATH}`, LANG: 'es_CL.UTF-8' });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const program = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

const electron = require('../src/cli/electron');
const { app, shell, Notification } = electron;

const skip = process.platform !== 'linux' && 'the terminal is only for Linux';
test('the same folders as the window', { skip }, () => {
  assert.equal(app.getPath('appData'), path.join(home, '.config'));
  assert.equal(app.getPath('home'), home);
  app.setPath('userData', '/x');
  assert.equal(app.getPath('userData'), '/x');
  assert.equal(app.getPath('downloads'), path.join(home, 'Downloads'));
  fs.mkdirSync(path.join(home, '.config'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'user-dirs.dirs'), '# x\nXDG_DOWNLOAD_DIR="$HOME/Descargas"\nXDG_DESKTOP_DIR="/mnt/Escritorio"\n');
  assert.equal(app.getPath('downloads'), path.join(home, 'Descargas'));
  assert.equal(app.getPath('desktop'), '/mnt/Escritorio');
  assert.throws(() => app.getPath('nowhere'), { code: 'NOT_IN_TERMINAL' });
});

test('its language, as Electron says it', () => {
  assert.equal(app.getPreferredSystemLanguages()[0], 'es-CL');
  assert.equal(app.getLocale(), 'es-CL');
});

test('what a terminal has not: loading it is fine, using it says which', () => {
  const { BrowserWindow, dialog, session } = electron;
  assert.throws(() => new BrowserWindow(), { code: 'NOT_IN_TERMINAL', message: /BrowserWindow/ });
  assert.throws(() => dialog.showOpenDialog(), { message: /dialog\.showOpenDialog/ });
  assert.throws(() => session.fromPartition('x'), /session\.fromPartition/);
  assert.throws(() => app.relaunch(), /app\.relaunch/);
  assert.equal(electron.net, undefined); // (util/http.js goes on with Node's)
});

test("the trash: the system's, and an error with nothing deleted when it fails", { skip }, async () => {
  const file = path.join(home, '-a mod.jar');
  fs.writeFileSync(file, 'x');
  program('gio', 'echo "no trash here" >&2; exit 1');
  await assert.rejects(shell.trashItem(file), /no trash here/);
  assert.ok(fs.existsSync(file));
  program('gio', '[ "$1" = trash ] && [ "$2" = -- ] && rm "$3"');
  await shell.trashItem(file);
  assert.ok(!fs.existsSync(file));
});

test('a notice on the desktop, where there is a way to give it', { skip }, async () => {
  const said = path.join(home, 'said');
  program('notify-send', `printf '%s|' "$@" > "${said}"`);
  assert.equal(Notification.isSupported(), true);
  const n = new Notification({ title: '-t', body: 'b' });
  n.on('click', () => {});
  n.show();
  for (let i = 0; i < 100 && !fs.existsSync(said); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 50));
  assert.match(fs.readFileSync(said, 'utf8'), /--\|-t\|b\|$/);
});
