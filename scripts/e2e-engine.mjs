// The engine's updates in Ajustes → Launcher, with stand-ins for Prism
// Launcher's releases: turned off, nothing is asked of GitHub at start nor when
// playing; looked for by hand; back to an older version (which turns them off),
// and to the one before without internet.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-engine.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-engine'));
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-engine-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

if (process.platform !== 'linux' || process.arch !== 'x64') {
  console.log('Linux x64 only (its stand-in engines are shell scripts)');
  process.exit(0);
}
// the releases: programs that only note how they were started
const releases = path.join(work, 'releases');
const started = path.join(work, 'started.log');
fs.mkdirSync(releases);
const publish = (v) => {
  const dir = path.join(work, `build-${v}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'PrismLauncher'), `#!/bin/sh\necho "${v} $*" >> '${started}'\n${'#'.repeat(2048)}\n`, { mode: 0o755 });
  execFileSync('tar', ['-czf', path.join(releases, `PrismLauncher-Linux-Qt6-Portable-${v}.tar.gz`), '-C', dir, '.']);
};
publish('11.1.0');
publish('11.1.1');
publish('12.0.0'); // the one Havi Hub is tested with (src/main/engine.js TESTED_VERSION)

const userData = path.join(work, 'userdata');
const engine = path.join(work, 'engine');
const log = path.join(work, 'net.log');
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, minimizeOnLaunch: false, importPromptDone: true, welcomeDone: true, tourDone: true, layout: 'curseforge', themePreset: 'forge', seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
const configOf = () => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
const stateOf = () => JSON.parse(fs.readFileSync(path.join(engine, 'engine.json'), 'utf8'));
const asked = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => /PrismLauncher\/PrismLauncher/.test(l)) : []);
const until = async (fn, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    try {
      if (await fn()) return true;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

let app;
let page;
async function open() {
  const env = { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_ENGINE_DIR: engine, HAVIHUB_MOCK_ENGINE_DIR: releases, HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_MOCK_LOG: log, HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_IMPORT_DIRS: '' };
  delete env.HAVIHUB_PRISM_EXE;
  app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 864));
  await page.locator('[aria-label="Ajustes"]').first().click();
  await page.waitForSelector('.engine-card');
}
const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
const card = () => page.locator('.engine-card');
const toggle = () => page.locator('.field', { hasText: 'Actualizar el motor automáticamente' }).locator('[role="switch"]');
const pick = async (version) => {
  await page.locator('.engine-version .select').click();
  await page.locator('.select-menu').getByText(version).click();
  await page.locator('.engine-version .btn-primary').click();
};

try {
  await open();
  check('on, as it comes: the engine installs itself at start', await until(() => stateOf().version === '12.0.0'));
  check('…and the setting says so', (await toggle().getAttribute('aria-checked')) === 'true');

  await toggle().click();
  check('turned off, and saved', await until(() => configOf().engineAutoUpdate === false));
  // (an older one, for there to be a newer one)
  await page.getByText('Cambiar versión…').click();
  await page.locator('.engine-version').waitFor();
  await pick('11.1.1');
  await until(() => stateOf().version === '11.1.1');
  await app.close();
  fs.rmSync(log, { force: true });
  await open();
  await page.waitForTimeout(5000); // the check at start would run 2.5 s after it
  check('off: nothing is asked at start, with a newer one out', asked().length === 0 && stateOf().version === '11.1.1', asked().join(', '));
  await shot('1-off');

  await card().getByText('Buscar actualización').click();
  const update = card().getByText('Actualizar a 12.0.0');
  await update.waitFor();
  check('looked for by hand: it is offered, not installed', stateOf().version === '11.1.1');
  await shot('2-found');
  await update.click();
  check('…and installed when asked to', await until(() => stateOf().version === '12.0.0'));

  await toggle().click();
  await until(() => configOf().engineAutoUpdate === true);
  await page.getByText('Cambiar versión…').click();
  await page.locator('.engine-version .select').click();
  await page.waitForTimeout(300);
  const items = await page.locator('.select-menu [role="option"], .select-menu .menu-item, .select-menu button').allTextContents();
  check('every version is listed, newest first', items.length === 3 && ['12.0.0', '11.1.1', '11.1.0'].every((v, i) => items[i].startsWith(v)), items.join(' | '));
  await shot('3-versions');
  await page.keyboard.press('Escape');
  await pick('11.1.0');
  check('back to an older version', await until(() => stateOf().version === '11.1.0'));
  check('…which turns automatic updates off', await until(async () => configOf().engineAutoUpdate === false && (await toggle().getAttribute('aria-checked')) === 'false'));
  await app.close();

  // no internet at all from here
  fs.writeFileSync(path.join(releases, 'down'), '');
  fs.rmSync(log, { force: true });
  await open();
  await page.waitForTimeout(4000);
  check('it stays after a restart, without internet', stateOf().version === '11.1.0' && asked().length === 0);
  fs.rmSync(started, { force: true });
  const r = await page.evaluate(() => window.havihub.call('instances.launch', '26.2 Vanilla', { offline: true, offlineName: 'Ana' }));
  check('a game starts on it, without internet', await until(() => /^11\.1\.0 .*--launch 26\.2 Vanilla --offline Ana/m.test(fs.readFileSync(started, 'utf8'))), JSON.stringify(r).slice(0, 200));
  check('…and nothing was asked of GitHub', asked().length === 0, asked().join(', '));
  await until(async () => !(await page.evaluate(() => window.havihub.call('instances.running'))).value.length);
  await page.getByText('Cambiar versión…').click();
  await page.locator('.engine-version').waitFor();
  await pick('12.0.0');
  check('…and the version before it is back, without internet', await until(() => stateOf().version === '12.0.0'));
  await shot('4-offline');
} catch (e) {
  check(e.message.split('\n')[0], false);
  await shot('failure').catch(() => {});
} finally {
  await app.close().catch(() => {});
}
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
