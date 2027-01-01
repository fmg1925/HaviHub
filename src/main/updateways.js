// How a downloaded version of Havi Hub takes the place of this one: one way for
// each kind of copy (appupdate.js downloads it, checks it and says when).
//   appimage  the file itself, replaced in one step
//   portable  the .exe, which Windows doesn't let anyone touch while it is
//             open: a small program of Havi Hub's waits until it has closed,
//             replaces it and opens it (build/helper/havihub-windows.c)
//   setup     the installer, run without questions once Havi Hub has closed;
//             it opens the new version when it ends
//   deb       the package, installed by the system (it asks for the password)
const path = require('node:path');
const fsp = require('node:fs/promises');
const { spawn, execFile } = require('node:child_process');
const { UserError } = require('../shared/usertext');

// (package.json, build: the artifact names)
const NAMES = {
  appimage: (v) => `HaviHub-${v}-linux-x86_64.AppImage`,
  portable: (v) => `HaviHub-${v}-portable.exe`,
  setup: (v) => `HaviHub-${v}-Setup.exe`,
  deb: (v) => `HaviHub-${v}-linux-amd64.deb`,
};
const EXT = { appimage: 'AppImage', portable: 'exe', setup: 'exe', deb: 'deb' };

const PACKAGE = 'havihub';
const PKEXEC = '/usr/bin/pkexec';
// As the administrator: a copy that nobody else can change is made first, and
// that one is checked and installed.
const DEB_SCRIPT = [
  'set -e',
  'd=$(mktemp -d /var/tmp/havihub-update-XXXXXXXX)',
  'trap \'rm -rf "$d"\' EXIT',
  'cp -- "$1" "$d/havihub.deb"',
  '[ "$(sha256sum "$d/havihub.deb" | cut -d" " -f1)" = "$2" ] || exit 65',
  `[ "$(dpkg-deb -f "$d/havihub.deb" Package)" = ${PACKAGE} ] || exit 65`,
  'chmod 755 "$d"',
  'chmod 644 "$d/havihub.deb"',
  'DEBIAN_FRONTEND=noninteractive apt-get install -y "$d/havihub.deb"',
].join('\n');

const run = (file, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 15000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? -1) : 0, out: String(stdout || ''), err: String(stderr || '') }));
  });

// Whether this program is the package's, on a system that can install another
// (not one that some other distribution made from it)
async function canInstallDeb(execPath = process.execPath, { exec = run } = {}) {
  if (process.platform !== 'linux') return false;
  const there = (p) => fsp.access(p, fsp.constants.X_OK).then(() => true, () => false);
  if (!(await there(PKEXEC)) || !(await there('/usr/bin/apt-get'))) return false;
  const real = await fsp.realpath(execPath).catch(() => execPath);
  const r = await exec('/usr/bin/dpkg-query', ['-S', real]);
  return r.code === 0 && r.out.split('\n').some((l) => l.startsWith(`${PACKAGE}: `));
}

async function installDeb(file, sha256, { exec = run } = {}) {
  const r = await exec(PKEXEC, ['/bin/sh', '-c', DEB_SCRIPT, 'havihub', file, sha256], { timeout: 15 * 60 * 1000 });
  if (r.code === 0) return;
  // (126: the person closed the question; 127: nobody could ask it)
  if (r.code === 126 || /dismissed/i.test(r.err)) throw new UserError('Se canceló: hace falta la contraseña de administrador.');
  if (r.code === 65) throw Object.assign(new Error('changed on the disk'), { code: 'HASH_MISMATCH' });
  console.error('update .deb', r.code, r.err.slice(-2000));
  throw new UserError('El sistema no pudo instalar el paquete nuevo. Sigues con la versión que tenías.');
}

// The portable .exe unpacks what it carries in a temporary folder that goes
// when it closes: the program that replaces it is run from a folder of Havi Hub's
const SWAPPER = 'havihub-windows.exe';
async function swapHelper(dir, resources = process.resourcesPath) {
  await fsp.mkdir(dir, { recursive: true });
  const helper = path.join(dir, SWAPPER);
  await fsp.copyFile(path.join(resources, SWAPPER), helper);
  return helper;
}
function startSwap(helper, from, file, { start = spawn } = {}) {
  const child = start(helper, ['--replace', from, file], { detached: true, stdio: 'ignore', cwd: path.dirname(helper) });
  child.on('error', (e) => console.error('update portable', e.message));
  child.unref();
}

// The installer, by itself: /S without questions, in the folder of the last
// install; --updated keeps the shortcuts and everything of the person's;
// --force-run opens Havi Hub at the end (electron-builder's NSIS)
const SETUP_ARGS = ['/S', '--updated', '--force-run'];
function startSetup(file, { start = spawn } = {}) {
  const child = start(file, SETUP_ARGS, { detached: true, stdio: 'ignore' });
  child.on('error', (e) => console.error('update setup', e.message));
  child.unref();
}

module.exports = { NAMES, EXT, SWAPPER, canInstallDeb, installDeb, swapHelper, startSwap, startSetup, SETUP_ARGS, DEB_SCRIPT };
