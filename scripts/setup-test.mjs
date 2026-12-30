// The Windows installer and the portable .exe, as an update uses them
// (src/main/updateways.js): installed without questions, updated with the
// program open, opened again by itself with everything in its place, and
// uninstalled; and the portable .exe replaced while it is open. On a computer
// that is only for this (it installs and uninstalls Havi Hub):
//   node scripts/setup-test.mjs release
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SETUP_ARGS, startSwap } = require('../src/main/updateways.js');

if (process.platform !== 'win32') {
  console.log('Windows only');
  process.exit(0);
}
if (!process.env.CI) {
  console.error('It installs and uninstalls Havi Hub: only where CI is set.');
  process.exit(1);
}
const dir = path.resolve(process.argv[2] || 'release');
const find = (re) => path.join(dir, fs.readdirSync(dir).find((n) => re.test(n)));
const setup = find(/-Setup\.exe$/);
const portable = find(/-portable\.exe$/);
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'havihub');
const exe = path.join(home, 'Havi Hub.exe');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) if (fn()) return true;
  return false;
};
// the programs open now with that file name: their process numbers
const open = (name) =>
  execFileSync('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((l) => /^"[^"]+","(\d+)"/.exec(l))
    .filter(Boolean)
    .map((m) => Number(m[1]));
const kill = (name) => spawnSync('taskkill.exe', ['/F', '/T', '/IM', name], { stdio: 'ignore' });
const data = path.join(process.env.APPDATA, 'havihub');

try {
  const first = spawnSync(setup, ['/S'], { timeout: 180000 });
  check('installed without questions', first.status === 0 && fs.existsSync(exe), `code ${first.status}`);
  spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  check('it opens', await until(() => open('Havi Hub.exe').length > 1 && fs.existsSync(path.join(data, 'config.json')), 60000));
  await wait(3000);
  fs.writeFileSync(path.join(data, 'mine.txt'), 'kept');
  const before = new Set(open('Havi Hub.exe'));
  const was = fs.statSync(path.join(home, 'resources', 'app.asar'));

  // an update, with the program still open
  const again = spawnSync(setup, SETUP_ARGS, { timeout: 180000 });
  check('updated without questions, with it open', again.status === 0 && fs.existsSync(exe), `code ${again.status}`);
  check('it opened again by itself', await until(() => open('Havi Hub.exe').some((p) => !before.has(p)), 60000));
  check('the one before is closed', !open('Havi Hub.exe').some((p) => before.has(p)));
  check('its files are new, and whole', fs.statSync(path.join(home, 'resources', 'app.asar')).ino !== was.ino && fs.existsSync(path.join(home, 'resources', 'havihub-sandbox.exe')));
  check("the person's data stays", fs.readFileSync(path.join(data, 'mine.txt'), 'utf8') === 'kept');
  const links = [path.join(os.homedir(), 'Desktop', 'Havi Hub.lnk'), path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Havi Hub.lnk')];
  check('and so do its shortcuts', links.every((f) => fs.existsSync(f)), links.filter((f) => !fs.existsSync(f)).join(', '));
  await wait(3000);
  kill('Havi Hub.exe');
  await wait(2000);
  const gone = spawnSync(path.join(home, 'Uninstall Havi Hub.exe'), ['/S', `_?=${home}`], { timeout: 180000 });
  check('uninstalled', gone.status === 0 && !fs.existsSync(exe), `code ${gone.status}`);

  // the portable .exe
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-portable-'));
  const file = path.join(work, 'HaviHub.exe');
  const next = path.join(work, '.havihub-update-9.9.9-1-ab.exe');
  fs.copyFileSync(portable, file);
  spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
  check('the portable one opens', await until(() => open('HaviHub.exe').length > 0 && open('Havi Hub.exe').length > 1, 90000));
  // downloaded with it open (one that was there before is taken for what a
  // download cut half way left, and removed at the start)
  await wait(6000);
  // (the same program with something more at its end: another file)
  fs.copyFileSync(portable, next);
  fs.appendFileSync(next, 'x'.repeat(1000));
  const { size } = fs.statSync(next);
  // (the program that waits is the one of the build that was just made)
  startSwap(path.resolve('build', 'helper', 'havihub-windows.exe'), next, file);
  await wait(4000);
  check('it is not touched while it is open', fs.existsSync(next));
  const first1 = new Set(open('HaviHub.exe'));
  // (as a quit does: its window closes, and the .exe that unpacked it ends after it)
  spawnSync('taskkill.exe', ['/F', '/IM', 'Havi Hub.exe'], { stdio: 'ignore' });
  check('closed, it is replaced', await until(() => !fs.existsSync(next) && fs.statSync(file).size === size, 60000));
  check('and the new one opens by itself', await until(() => open('HaviHub.exe').some((p) => !first1.has(p)) && open('Havi Hub.exe').length > 1, 90000));
} catch (e) {
  check(e.message, false);
} finally {
  kill('Havi Hub.exe');
  kill('HaviHub.exe');
}
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
