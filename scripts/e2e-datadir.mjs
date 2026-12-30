// The data folder's disk isn't connected when Havi Hub opens, in both layouts:
// it says which folder is missing instead of looking newly installed, makes
// nothing in its place, and "Reintentar" brings the profiles back once it is
// there. A folder that is no good isn't kept in the settings.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-datadir.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-datadir'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-datadir-'));
  const ud = path.join(work, 'userdata');
  const disk = path.join(work, 'disk');
  const data = path.join(disk, 'HaviHub');
  const away = path.join(work, 'unplugged');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.renameSync(disk, away);
  fs.mkdirSync(ud, { recursive: true });
  const config = path.join(ud, 'config.json');
  const saved = () => JSON.parse(fs.readFileSync(config, 'utf8')).dataDir;
  fs.writeFileSync(config, JSON.stringify({ dataDir: data, closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: { 'christmas-2026': true, 'newyear-2027': true }, privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: ud, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  const pick = (dir) =>
    app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, dir);
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    const notice = page.locator('.data-missing');
    await notice.waitFor({ timeout: 30000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    check(`${layout}: the folder that is missing is said`, (await notice.locator('code').innerText()) === data && /No se encontró/.test(await notice.locator('h1').innerText()));
    check(`${layout}: it doesn't look newly installed`, (await page.locator('.start, .mr-steps, .mr-navbar, .sidebar').count()) === 0);
    for (const [w, h] of [[1440, 900], [820, 600]]) {
      await size(w, h);
      await page.waitForTimeout(250);
      const fit = await page.evaluate(() => {
        const btns = [...document.querySelectorAll('.data-missing .btn')].map((b) => b.getBoundingClientRect());
        return btns.length === 3 && btns.every((r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height === btns[0].height);
      });
      check(`${layout} @${w}: the buttons are all in sight`, fit);
      await page.screenshot({ path: path.join(out, `${layout}-${w}.png`) });
    }
    await size(1440, 900);

    await notice.locator('.btn', { hasText: 'Reintentar' }).click();
    await notice.locator('[role=status]').waitFor();
    check(`${layout}: still not there, and nothing made in its place`, !fs.existsSync(disk));

    // a folder that can't be used: said, and not kept in the settings
    const bad = path.join(work, 'bad');
    fs.mkdirSync(bad);
    fs.writeFileSync(path.join(bad, 'instances'), 'a file');
    await pick(bad);
    await notice.locator('.btn', { hasText: 'Elegir otra carpeta' }).click();
    await page.locator('.toast.error', { hasText: 'No se puede escribir' }).waitFor();
    check(`${layout}: a folder that is no good isn't kept`, saved() === data && (await notice.count()) === 1);

    // connected
    fs.renameSync(away, disk);
    await notice.locator('.btn', { hasText: 'Reintentar' }).click();
    await page.waitForSelector('.mr-inst, .inst-card, .group-card');
    check(`${layout}: with the disk back, the profiles are there`, (await notice.count()) === 0);

    // Ajustes → Avanzado, with everything open: the same check
    const r = await page.evaluate(async (dir) => {
      await window.havihub.call('app.pickFolder', {});
      return JSON.stringify(await window.havihub.call('app.setDataDir', dir));
    }, bad);
    const list = await page.evaluate(async () => JSON.stringify(await window.havihub.call('instances.list')));
    check(`${layout}: from the settings too, and the profiles stay`, /No se puede escribir/.test(r) && saved() === data && /Vanilla/.test(list), r.slice(0, 120));
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
