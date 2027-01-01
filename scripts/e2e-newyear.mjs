// New Year with a theme of the person's own: none of the season's village
// behind, and the fireworks at midnight by the clock of any time zone, also in
// a window that isn't the one in use.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-newyear.mjs <layout> [outDir] [zone,theme zone,theme…]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const layout = process.argv[2] === 'modrinth' ? 'modrinth' : 'curseforge';
const out = process.argv[3] || '';
if (out) fs.mkdirSync(out, { recursive: true });
const runs = process.argv.slice(4).length ? process.argv.slice(4) : ['America/Santiago,light', 'Asia/Kathmandu,ocean'];
const THEMES = ['forge', 'oled', 'light', 'emerald', 'amethyst', 'modrinth', 'modrinthOled', 'modrinthLight', 'ocean', 'crimson'];

async function open(zone, theme, date) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-newyear-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, themePreset: theme, seasonColorsOff: { newyear: '2026' }, seasonNotices: { 'newyear-2026': true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, TZ: zone, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_FAKE_DATE: date, HAVIHUB_MC_ASSETS: process.env.HAVIHUB_MC_ASSETS || '' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.waitForSelector('.ny-chip');
  return { app, page, work };
}
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const close = async (r) => {
  await r.app.close();
  fs.rmSync(r.work, { recursive: true, force: true });
};

for (const [i, one] of runs.entries()) {
  const [zone, theme] = one.split(',');
  const r = await open(zone, theme, '2026-12-31T23:59:50');
  try {
    must((await r.page.locator('.season-backdrop').count()) === 0, 'the village is still behind');
    const offset = Number(execFileSync(process.execPath, ['-p', 'new Date(2027, 0, 1).getTimezoneOffset()'], { env: { ...process.env, TZ: zone } }));
    must((await r.page.evaluate(() => new Date(2027, 0, 1).getTimezoneOffset())) === offset, 'the page is not in that zone');
    const before = await r.page.locator('.ny-chip').textContent();
    must(/^2027 en 00:00:\d\d$/.test(before), `the countdown says ${before}`);
    // not the window in use: it is quiet, and the show goes on all the same
    await r.page.evaluate(() => {
      document.documentElement.toggleAttribute('data-quiet', true);
    });
    await r.page.waitForSelector('.fx-canvas', { timeout: 20000 });
    must(/2027/.test(await r.page.locator('.ny-hello').textContent()), 'no greeting');
    const lit = async () =>
      r.page.evaluate(() => {
        const c = document.querySelector('.fx-canvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let k = 3; k < d.length; k += 4) if (d[k] > 40) n++;
        return n;
      });
    let most = 0;
    for (let k = 0; k < 14; k++) {
      await r.page.waitForTimeout(300);
      most = Math.max(most, await lit());
      if (k === 9 && out) await r.page.screenshot({ path: path.join(out, `midnight-${layout}-${theme}.png`) });
    }
    must(most > 200, `the sky stays empty (${most})`);
    // Escape closes first what is open: the settings, which are a window in this layout
    if (layout === 'modrinth') {
      await r.page.locator('[aria-label="Ajustes"]').first().click();
      await r.page.waitForSelector('.mr-settings-backdrop');
      await r.page.keyboard.press('Escape');
      await r.page.waitForSelector('.mr-settings-backdrop', { state: 'detached', timeout: 3000 });
      must((await r.page.locator('.fx-canvas').count()) === 1, 'Escape closed the settings and the show');
    }
    // once: closed with Escape, it doesn't start again
    await r.page.keyboard.press('Escape');
    await r.page.waitForSelector('.fx-canvas', { state: 'detached' });
    await r.page.waitForTimeout(1500);
    must((await r.page.locator('.fx-canvas').count()) === 0, 'it started again');
    must(JSON.parse(fs.readFileSync(path.join(r.work, 'userdata', 'config.json'), 'utf8')).newYearShown === 2027, 'the year is not kept');
    if (i === 0 && out) {
      for (const th of THEMES) {
        await r.page.evaluate((x) => window.havihub.call('app.updateConfig', { themePreset: x }), th);
        await r.page.waitForTimeout(250);
        await r.page.screenshot({ path: path.join(out, `theme-${layout}-${th}.png`) });
      }
    }
    console.log(`ok ${layout} ${zone} ${theme}`);
  } catch (e) {
    console.error(`FAILED ${layout} ${zone} ${theme}: ${e.message}`);
    process.exitCode = 1;
  } finally {
    await close(r);
  }
}
