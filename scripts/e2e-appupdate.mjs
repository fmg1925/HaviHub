// Havi Hub's own updates in Ajustes → Launcher, with stand-ins for its
// releases and for the AppImage: the window that asks at start, in both layouts,
// "Ahora no" and yes, looked for by hand with that turned off, a version that
// doesn't start, and an AppImage in a folder that can't be written to.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-appupdate.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-appupdate'));
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-appupdate-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
if (process.platform !== 'linux' || process.arch !== 'x64') {
  console.log('Linux x64 only (the AppImage)');
  process.exit(0);
}

const releases = path.join(work, 'releases');
const home = path.join(work, 'apps');
const file = path.join(home, 'HaviHub.AppImage');
fs.mkdirSync(releases);
fs.mkdirSync(home);
const image = (v, code = 0) => `#!/bin/sh\necho "havihub ${v}"\nexit ${code}\n${'#'.repeat(2048)}\n`;
const publish = (v, code) => fs.writeFileSync(path.join(releases, `HaviHub-${v}-linux-x86_64.AppImage`), image(v, code));
const installed = () => /havihub ([^"]+)/.exec(fs.readFileSync(file, 'utf8'))[1];
fs.writeFileSync(file, image('old'), { mode: 0o755 });

const userData = path.join(work, 'userdata');
fs.mkdirSync(userData);
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, tourDone: true, layout: 'curseforge', themePreset: 'forge', seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
const configOf = () => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
const until = async (fn, ms = 20000) => {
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
async function open(settings = true) {
  const env = { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_ENGINE_DIR: path.join(work, 'engine'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_MOCK_UPDATES: releases, HAVIHUB_MOCK_APPIMAGE: file, HAVIHUB_IMPORT_DIRS: '' };
  app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 864));
  if (!settings) return;
  await page.locator('[aria-label="Ajustes"]').first().click();
  await card().waitFor();
}
const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
const card = () => page.locator('.app-update');
const toggle = () => page.locator('.field', { hasText: /Avisarme de las versiones nuevas/ }).locator('[role="switch"]');

const ask = () => page.locator('.modal', { hasText: 'Versión nueva de Havi Hub' });
// the button that restarts closes this copy for real: only noted
const restarts = () => app.evaluate(() => global.__restarts || 0);
// (and this copy ended from outside: closed, it would open the new one)
const end = async () => {
  const p = app.process();
  const gone = new Promise((ok) => p.once('exit', ok));
  p.kill('SIGKILL');
  await gone;
};
const noteRestart = () =>
  app.evaluate(({ app: a }) => {
    global.__restarts = 0;
    a.quit = () => (global.__restarts += 1);
  });

try {
  await open();
  // (again if it did nothing: pressed just as Havi Hub began to look by itself, the button is off)
  const none = () => until(async () => (await page.locator('.toast', { hasText: 'Todavía no hay versiones publicadas' }).count()) > 0, 5000);
  let said = false;
  for (let i = 0; i < 3 && !said; i++) {
    await card().getByText('Buscar actualización').click();
    said = await none();
  }
  check('nothing published yet: it says so', said);
  await shot('1-none');
  await app.close();

  for (const layout of ['curseforge', 'modrinth']) {
    const cfg = configOf();
    fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ ...cfg, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge' }));
    fs.rmSync(path.join(userData, 'update.json'), { force: true });
    if (layout === 'curseforge') publish('9.0.0');
    await open(false);
    await ask().waitFor({ timeout: 20000 });
    check(`${layout}: a window asks at start, and nothing is installed yet`, installed() === 'old' && /Salió la 9\.0\.0/.test(await ask().textContent()));
    for (const w of [1536, 1050, 820]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 864), w);
      await page.waitForTimeout(300);
      const m = await ask().evaluate((el) => {
        const b = [...el.querySelectorAll('button')].filter((x) => /Ahora no|Actualizar/.test(x.textContent)).map((x) => x.getBoundingClientRect());
        const r = el.getBoundingClientRect();
        return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, line: Math.abs(b[0].top - b[1].top) < 1 && Math.abs(b[0].height - b[1].height) < 1 };
      });
      check(`${layout} at ${w}: whole on the screen, its buttons in line`, m.inside && m.line, JSON.stringify(m));
      await shot(`2-${layout}-${w}`);
    }
    await ask().getByText('Ahora no').click();
    check(`${layout}: "Ahora no" closes it`, await until(async () => (await ask().count()) === 0));
    await app.close();
    await open(false);
    await page.waitForTimeout(3500); // (the look is 1.5 s after the start, here)
    check(`${layout}: and it isn't asked again the next time`, (await ask().count()) === 0 && installed() === 'old');
    await app.close();
  }

  publish('9.0.1');
  await open(false);
  await noteRestart();
  await ask().waitFor({ timeout: 20000 });
  await ask().getByText('Actualizar', { exact: true }).click();
  check('a newer one is asked about; yes: it takes its place', await until(() => installed() === '9.0.1'));
  check('…and Havi Hub restarts by itself', await until(async () => (await restarts()) === 1));
  await end();

  // (the stand-in changed, but not this program, which still says it is the old
  // version: not asked about that one again, over what comes next)
  fs.writeFileSync(path.join(userData, 'update.json'), JSON.stringify({ later: { version: '9.0.1', until: Date.now() + 24 * 3600 * 1000 } }));
  await open();
  await page.waitForTimeout(2500);
  await toggle().click();
  check('turned off, and saved', await until(() => configOf().appUpdateCheck === false));
  publish('9.0.2');
  await app.close();
  await open();
  await noteRestart();
  await page.waitForTimeout(3500);
  const update = () => card().getByText('Actualizar a 9.0.2');
  check('off: it does not look at start', (await ask().count()) === 0 && (await update().count()) === 0);
  await card().getByText('Buscar actualización').click();
  await update().waitFor();
  check('looked for by hand: offered on the page, not installed', installed() === '9.0.1' && (await ask().count()) === 0);
  await shot('3-offered');
  await update().click();
  check('…and installed when asked to', (await until(() => installed() === '9.0.2')) && (await until(async () => (await restarts()) === 1)));
  await end();

  publish('9.0.3', 1);
  await open();
  await card().getByText('Buscar actualización').click();
  await card().getByText('Actualizar a 9.0.3').click();
  check('one that does not start is not installed, and it says why', (await until(async () => /no pudo abrirse en este equipo/.test(await page.locator('.modal').textContent()))) && installed() === '9.0.2');
  await shot('4-refused');
  await app.close();

  if (process.getuid() !== 0) {
    fs.chmodSync(home, 0o555);
    await open();
    check('in a folder it cannot write to: it says what to do', await page.getByText('Muévelo a una carpeta tuya').isVisible());
    await card().getByText('Buscar actualización').click();
    check('…and leads to the download', await until(() => card().getByText('Ver la descarga').isVisible()));
    await shot('5-locked');
  }
} catch (e) {
  check(e.message.split('\n')[0], false);
  await shot('failure').catch(() => {});
} finally {
  fs.chmodSync(home, 0o755);
  await app.close().catch(() => {});
}
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
