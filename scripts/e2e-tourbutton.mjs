// Ayuda → Ver el tutorial starts the tour, in both layouts, also for someone
// whose settings come from before the welcome existed (no welcomeDone), and
// it can be started again once finished.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-tourbutton.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-tourbutton'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout, old) {
  const label = `${layout}${old ? ' (settings from before the welcome)' : ''}`;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-tb-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  const cfg = { closeToTray: false, importPromptDone: true, layout, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } };
  if (!old) Object.assign(cfg, { welcomeDone: true, tourDone: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify(cfg));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  let page;
  const openHelp = async () => {
    await page.locator('[aria-label="Ayuda"], [data-tour="help"]').first().click();
    await page.waitForSelector('.help-reach-card.tour');
  };
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    check(`${label}: no tour on its own`, (await page.locator('.tour[role="dialog"]').count()) === 0);
    await openHelp();
    await page.locator('.help-reach-card.tour').click();
    await page.waitForSelector('.tour-card', { timeout: 5000 }).catch(() => {});
    const shown = await page.locator('.tour-card').count();
    check(`${label}: Ver el tutorial shows it`, shown === 1);
    if (shown) {
      check(`${label}: from the first step`, (await page.locator('.tour-count').textContent()).startsWith('1 de'));
      await page.screenshot({ path: path.join(out, `${layout}${old ? '-old' : ''}-tour.png`) });
      // to the end with Siguiente, then once more from Ayuda
      for (let n = 0; n < 20 && (await page.locator('.tour-card').count()); n++) {
        await page.locator('.tour-btn.primary').click();
        await page.waitForTimeout(350);
      }
      await page.waitForTimeout(800);
      check(`${label}: it ends`, (await page.locator('.tour[role="dialog"]').count()) === 0, String(await page.locator('.tour[role="dialog"]').evaluateAll((e) => e.map((x) => x.className + ' ' + x.textContent.slice(0, 80)))));
      await openHelp();
      await page.locator('.help-reach-card.tour').click();
      await page.waitForSelector('.tour-card', { timeout: 5000 }).catch(() => {});
      check(`${label}: and starts again`, (await page.locator('.tour-card').count()) === 1 && (await page.locator('.tour-count').textContent()).startsWith('1 de'));
      await page.locator('.tour-skip').click();
      await page.waitForTimeout(400);
      check(`${label}: Saltar tutorial closes it`, (await page.locator('.tour[role="dialog"]').count()) === 0);
    }
    check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    check(`${label}: ran without throwing`, false, String(e && e.stack ? e.stack : e).slice(0, 500));
    if (page) await page.screenshot({ path: path.join(out, `${layout}-error.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) for (const old of [true, false]) await run(layout, old);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
