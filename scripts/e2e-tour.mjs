// The guided tour after the welcome, in both layouts: every step opens its
// page and lights up its parts (profiles, inside a profile, Discover, the
// account menu, the layout picker, help), Next moves, the end is saved; then
// it starts again from Ayuda.
//   xvfb-run -s "-screen 0 1920x1080x24" node scripts/e2e-tour.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-tour'));
fs.mkdirSync(out, { recursive: true });

for (const layout of ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-tour-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, welcomeDone: true, tourPending: true, privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 864));
  try {
    await page.waitForSelector('.tour-card', { timeout: 20000 });
    // what each step must have lit up (all of it, and nothing missing)
    const expect = [
      ['[data-tour="sources"]', '[data-tour="types"]', '[data-tour="more"]'],
      ['[data-tour="filter"]', '[data-tour="create"]'],
      ['[data-tour="instance-tabs"]', '[data-tour="content-bar"]'],
      ['[data-tour="account"]', '.account-menu'],
      ['[data-tour="layout"]', '[data-tour="settings-themes"]'],
      ['.help-reach', '[data-tour="report"]'],
    ];
    const count = await page.locator('.tour-count').innerText();
    if (count !== `1 de ${expect.length}`) throw new Error(`${layout}: ${count}`);
    for (let i = 0; i < expect.length; i++) {
      await page.waitForTimeout(1200);
      for (const sel of expect[i]) if (!(await page.locator(sel).count())) throw new Error(`${layout}: step ${i + 1} has no ${sel}`);
      const lit = await page.locator('.tour-ring').count();
      if (lit < expect[i].length) throw new Error(`${layout}: step ${i + 1} lights up ${lit} parts`);
      if (i === 0 && !(await page.locator('[data-tour="sources"] .pill', { hasText: 'CurseForge' }).count())) throw new Error(`${layout}: no CurseForge button lit`);
      // the card stays inside the window
      const box = await page.locator('.tour-card').boundingBox();
      const vp = await page.evaluate(() => [innerWidth, innerHeight]);
      if (!box || box.x < 0 || box.y < 0 || box.x + box.width > vp[0] || box.y + box.height > vp[1]) throw new Error(`${layout}: step ${i + 1} card off screen`);
      await page.screenshot({ path: path.join(out, `${layout}-${i + 1}.png`) });
      await page.locator('.tour-btn.primary').click();
    }
    await page.waitForTimeout(400);
    if (await page.locator('.account-menu').count()) throw new Error(`${layout}: the account menu stayed open`);
    await page.waitForTimeout(500);
    if (await page.locator('.tour-card').count()) throw new Error(`${layout}: the tour is still open after the last step`);
    const cfg = JSON.parse(fs.readFileSync(path.join(work, 'userdata', 'config.json'), 'utf8'));
    if (cfg.tourPending !== false || cfg.tourDone !== true) throw new Error(`${layout}: the tour would show again`);
    // again, from Ayuda, from its first step
    await page.locator('[data-tour="help"]').first().click();
    await page.locator('.help-reach-card.tour').click();
    await page.waitForSelector('.tour-card', { timeout: 5000 });
    const again = await page.locator('.tour-count').innerText();
    if (again !== `1 de ${expect.length}`) throw new Error(`${layout}: started again at ${again}`);
    await page.locator('.tour-skip').click();
    await page.waitForTimeout(600);
    if (await page.locator('.tour-card').count()) throw new Error(`${layout}: skipping did not close it`);
    if (!(await page.locator('.page.help').count())) throw new Error(`${layout}: skipping did not bring back Ayuda`);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(layout, 'ok');
  } finally {
    await app.close();
  }
}
