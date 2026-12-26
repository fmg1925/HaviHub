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

// a press as a person does it: down where the button is, a moment, up there
async function human(page, sel) {
  const b = await page.locator(sel).boundingBox();
  if (!b) throw new Error(`no ${sel}`);
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(140);
  await page.mouse.up();
}

const sizes = { curseforge: [1536, 864], modrinth: [1536, 864] };
if (process.env.TOUR_SMALL) {
  sizes.curseforge = [1050, 680];
  sizes.modrinth = [1050, 680];
}

for (const layout of ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-tour-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, welcomeDone: true, tourPending: true, privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), sizes[layout]);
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
      // and covers none of the lit parts
      const over = await page.evaluate(() => {
        const c = document.querySelector('.tour-card').getBoundingClientRect();
        return [...document.querySelectorAll('.tour-ring')].some((r) => {
          const b = r.getBoundingClientRect();
          return Math.min(c.right, b.right) - Math.max(c.left, b.left) > 2 && Math.min(c.bottom, b.bottom) - Math.max(c.top, b.top) > 2;
        });
      });
      await page.screenshot({ path: path.join(out, `${layout}-${i + 1}.png`) });
      if (over) throw new Error(`${layout}: step ${i + 1} card covers a lit part`);
      // pressed as a person does (down, a moment, up), back and forth on the
      // steps that have a menu open: the button stays where it was pressed
      if (i > 0) {
        await human(page, '.tour-btn:not(.primary)');
        await page.waitForTimeout(700);
        if ((await page.locator('.tour-count').innerText()) !== `${i} de ${expect.length}`) throw new Error(`${layout}: Anterior on step ${i + 1} did nothing`);
        await human(page, '.tour-btn.primary');
        await page.waitForTimeout(900);
        if ((await page.locator('.tour-count').innerText()) !== `${i + 1} de ${expect.length}`) throw new Error(`${layout}: Siguiente on step ${i} did nothing`);
      }
      if (i === 3) {
        // the lit menu is to look at: a press on it does nothing
        await page.waitForTimeout(500);
        const item = page.locator('.account-menu .menu-item, .account-menu button').last();
        const b = await item.boundingBox();
        if (b) {
          await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await page.waitForTimeout(400);
          if (await page.locator('.modal-backdrop').count()) throw new Error(`${layout}: the lit account menu could be used`);
          if ((await page.locator('.tour-count').innerText()) !== `4 de ${expect.length}`) throw new Error(`${layout}: a press on the menu moved the tour`);
        }
      }
      await human(page, '.tour-btn.primary');
      if (i < expect.length - 1) {
        await page.waitForTimeout(300);
        if ((await page.locator('.tour-count').innerText()) !== `${i + 2} de ${expect.length}`) throw new Error(`${layout}: Siguiente on step ${i + 1} did nothing`);
      }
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
