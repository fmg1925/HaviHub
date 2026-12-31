// The 3D view of Skins in New Year's week: leaving the page and coming back,
// with the fireworks in the air and with a frame whose time is a little before
// the last one, never breaks the page.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-skinscene.mjs [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUTS = process.argv[2] ? [process.argv[2]] : ['curseforge', 'modrinth'];

for (const layout of LAYOUTS) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-skinscene-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, seasonNotices: { 'newyear-2026': true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_FAKE_DATE: '2026-12-30T15:00:00', HAVIHUB_MC_ASSETS: process.env.HAVIHUB_MC_ASSETS || '' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && /UI error|sky|TypeError/.test(m.text()) && errors.push(m.text().slice(0, 300)));
  try {
    await page.waitForSelector('.page, .mr-page', { timeout: 30000 });
    await page.getByRole('button', { name: 'Entendido' }).click({ timeout: 1500 }).catch(() => {});
    // now and then a frame comes with a time before the last one's, as it
    // happens when the page is busy
    await page.evaluate(() => {
      const raf = window.requestAnimationFrame.bind(window);
      let n = 0;
      window.requestAnimationFrame = (fn) => raf((ts) => fn(++n % 7 === 0 ? ts - 40 : ts));
    });
    const go = (n) => (layout === 'curseforge' ? page.locator('.top-tabs').getByText(n, { exact: true }) : page.getByRole('button', { name: n, exact: true })).first().click();
    for (let i = 0; i < 3; i++) {
      await go('Skins');
      await page.waitForFunction(() => document.querySelector('.page canvas') || document.body.innerText.includes('Algo salió mal'), null, { timeout: 25000 });
      await page.waitForTimeout(3500);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${layout}-${i}.png` });
      const broken = await page.getByText('Algo salió mal en esta sección').count();
      if (broken) throw new Error(`Skins broke on visit ${i + 1}: ${errors[0] || ''}`);
      await go('Servidores');
      await page.waitForTimeout(300);
    }
    if (errors.length) throw new Error(errors[0]);
    console.log(`ok ${layout}: Skins stands three visits`);
  } catch (e) {
    console.error(`FAILED ${layout}: ${e.message}`);
    process.exitCode = 1;
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
