// A resource pack dropped on the game's window (main/app/gamedrops.js), in both
// layouts: the isolated game says in its log that it can't read it, Havi Hub
// asks, and only "Agregar a este perfil" copies it.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-gamedrop.mjs [outDir] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const { writeZip } = require('../src/main/util/zip');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-gamedrop'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-lw-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // the stand-in game: what the real one logs when it can't read what was dropped on it
  const downloads = path.join(work, 'Descargas');
  fs.mkdirSync(downloads);
  const pack = path.join(downloads, 'mi pack.zip');
  await writeZip(pack, [{ name: 'pack.mcmeta', buffer: Buffer.from('{}') }, { name: 'assets/minecraft/a.json', buffer: Buffer.from('{}') }]);
  fs.writeFileSync(path.join(data, 'prismlauncher'), `#!/bin/sh\nlog="$(dirname "$0")/instances/26.2 Vanilla/minecraft/logs/latest.log"\nmkdir -p "$(dirname "$log")"\nsleep 2\necho "[12:00:00] [Render thread/WARN]: Path ${pack} does not seem like pack" >> "$log"\ni=0; while [ ! -f "$(dirname "$0")/go-end" ] && [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done\n`);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_NO_MIN: '1' },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(20000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector(layout === 'modrinth' ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');

    const placed = path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'resourcepacks', 'mi pack.zip');
    const r = await page.evaluate(() => window.havihub.call('instances.launch', '26.2 Vanilla'));
    if (!r.ok) throw new Error(`launch: ${r.error && r.error.message}`);
    const dlg = page.locator('.modal', { hasText: 'El juego no puede leer ese archivo' });
    await dlg.waitFor({ timeout: 25000 });
    check(`${layout}: it says which file, whole`, (await dlg.innerText()).includes(pack));
    check(`${layout}: nothing is copied before the answer`, !fs.existsSync(placed));
    for (const w of [1440, 820]) {
      await app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].setContentSize(x, 800), w);
      await page.waitForTimeout(300);
      const box = await dlg.evaluate((m) => ({ over: [...m.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible'), right: m.getBoundingClientRect().right, w: innerWidth }));
      check(`${layout}: it fits at ${w}`, !box.over && box.right <= box.w, JSON.stringify(box));
      await page.screenshot({ path: path.join(out, `${layout}-${w}.png`) });
    }
    await dlg.locator('.btn', { hasText: 'Agregar a este perfil' }).click();
    await page.locator('.toast', { hasText: 'Resource pack agregado' }).waitFor();
    check(`${layout}: and then it is in the profile`, fs.existsSync(placed));
    check(`${layout}: no errors on the page`, !errors.length, errors.join(' | '));
  } catch (e) {
    check(`${layout}: ${String(e.message).split('\n')[0]}`, false);
    await (await app.firstWindow()).screenshot({ path: path.join(out, `${layout}-fail.png`) }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(data, 'go-end'), '');
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
