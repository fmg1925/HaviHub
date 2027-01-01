// Restore points of worlds, in both layouts: closing the game keeps a point
// of each world played (and only those), "Guardar un punto" keeps one with a
// name, "Volver a este punto" brings the world back and can be undone, a
// point opens as a world of its own, can be renamed and removed, and the
// switch turns the automatic ones off. Then the list and the dialog at
// several window widths.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-worldpoints.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-worldpoints'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-worldpoints-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const saves = path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'saves');
  const world = path.join(saves, 'Creativo');
  const region = path.join(world, 'region', 'r.0.0.mca');
  fs.mkdirSync(path.dirname(region), { recursive: true });
  fs.writeFileSync(region, 'casa');
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  const running = (on) =>
    app.evaluate((_, on) => {
      process.emit('havihub-test-emit', 'instance:running', on ? { id: '26.2 Vanilla', running: true, preparing: false } : { id: '26.2 Vanilla', running: false, code: 0 });
    }, on);
  // the game plays the world: level.dat and a region file change
  const play = async (regionText) => {
    await running(true);
    await sleep(300);
    fs.writeFileSync(region, regionText);
    const lvl = path.join(world, 'level.dat');
    const t = new Date();
    fs.utimesSync(lvl, t, t);
    await running(false);
  };
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    if (MR) {
      await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.mr-tabs');
      await page.locator('.mr-tab', { hasText: 'Mundos' }).click();
    } else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      await page.locator('.subtab', { hasText: 'Mundos' }).click();
    }
    await page.waitForSelector('.world-row');
    const row = (name) => page.locator('.world-row', { hasText: name }).first();
    check(`${layout}: every world has its points button`, (await page.locator('.world-row .world-points').count()) === (await page.locator('.world-row').count()));
    check(`${layout}: no count while there are none`, (await page.locator('.world-points.has').count()) === 0);

    // 1. a game that played "Mundo creativo": a point of that world only
    await play('casa con piscina');
    await row('Mundo creativo').locator('.world-points.has').waitFor();
    const chip = (await row('Mundo creativo').locator('.world-points').textContent()).trim();
    check(`${layout}: closing the game kept a point of the world played`, chip === '1', chip);
    check(`${layout}: and none of the others`, (await page.locator('.world-points.has').count()) === 1);
    const tip = await row('Mundo creativo').locator('.world-points').getAttribute('title');
    check(`${layout}: its tip says how many and when`, /^1 punto de restauración · /.test(tip), tip);
    await page.screenshot({ path: path.join(out, `${layout}-list.png`) });

    // 2. the dialog
    await row('Mundo creativo').locator('.world-points').click();
    const dlg = page.locator('.wp-dialog');
    await dlg.waitFor();
    await dlg.locator('.wp-row').first().waitFor();
    const title = (await dlg.locator('.modal-title, h2').first().textContent()).trim();
    check(`${layout}: dialog names the world`, title === 'Puntos de "Mundo creativo"', title);
    check(`${layout}: the automatic point says where it came from`, (await dlg.locator('.wp-row strong').first().textContent()) === 'Al cerrar el juego');

    // 3. keep one with a name
    await dlg.locator('.wp-head .btn', { hasText: 'Guardar un punto' }).click();
    const prompt = page.locator('.modal-backdrop').last();
    await prompt.locator('input').fill('Antes del castillo');
    await prompt.locator('.btn-primary').click();
    await dlg.locator('.wp-row', { hasText: 'Antes del castillo' }).waitFor();
    check(`${layout}: the named point is first`, (await dlg.locator('.wp-row strong').first().textContent()) === 'Antes del castillo');
    check(`${layout}: a named point has its own mark`, (await dlg.locator('.wp-row').first().getAttribute('class')).includes('mine'));
    await page.screenshot({ path: path.join(out, `${layout}-dialog-1440.png`) });

    // fits at every width
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await size(w, w < 900 ? 640 : 900);
      await page.waitForTimeout(250);
      const fit = await page.evaluate(() => {
        const m = document.querySelector('.wp-dialog');
        const r = m.getBoundingClientRect();
        const rows = [...m.querySelectorAll('.wp-row')].map((x) => {
          const q = x.getBoundingClientRect();
          const name = x.querySelector('strong').getBoundingClientRect();
          const btn = x.querySelector('.btn').getBoundingClientRect();
          return { inside: q.left >= r.left - 1 && q.right <= r.right + 1 && btn.right <= q.right + 1, name: name.width };
        });
        const body = m.querySelector('.modal-body') || m;
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight, rows, noScrollX: body.scrollWidth <= body.clientWidth + 1, title: parseFloat(getComputedStyle(m.querySelector('.wp-row strong')).fontSize) };
      });
      check(`${layout} @${w}: dialog inside the window`, fit.left >= 0 && fit.right <= fit.vw && fit.top >= 0 && fit.bottom <= fit.vh, JSON.stringify({ l: fit.left, r: fit.right, t: fit.top, b: fit.bottom, vw: fit.vw, vh: fit.vh }));
      check(`${layout} @${w}: rows and buttons fit, names readable`, fit.noScrollX && fit.rows.every((x) => x.inside && x.name >= 90) && fit.title >= 14, JSON.stringify(fit.rows));
      if (w === 820) await page.screenshot({ path: path.join(out, `${layout}-dialog-820.png`) });
    }
    await size(1440);
    await page.waitForTimeout(250);

    // 4. the world breaks; going back to the named point brings it back
    fs.writeFileSync(region, 'hoyo de creeper');
    await dlg.locator('.wp-row', { hasText: 'Antes del castillo' }).locator('.btn', { hasText: 'Volver a este punto' }).click();
    const confirmMsg = (await page.locator('.confirm-message').textContent()).trim();
    check(`${layout}: the question says it can be undone`, /se guarda como otro punto/.test(confirmMsg), confirmMsg);
    await page.locator('.modal-backdrop').last().locator('.btn-primary').click();
    const toast = page.locator('.toast', { hasText: 'volvió al' }).last();
    await toast.waitFor();
    check(`${layout}: the world is back`, fs.readFileSync(region, 'utf8') === 'casa con piscina');
    await dlg.locator('.wp-row', { hasText: 'Antes de volver a un punto' }).waitFor();
    check(`${layout}: what it had is kept as a point`, (await dlg.locator('.wp-row').count()) === 3);
    await toast.locator('button', { hasText: 'Deshacer' }).click();
    await page.locator('.toast', { hasText: 'quedó como antes' }).waitFor();
    check(`${layout}: "Deshacer" brings back what it had`, fs.readFileSync(region, 'utf8') === 'hoyo de creeper');
    const temp = fs.readdirSync(saves).filter((n) => n.startsWith('.havihub-restore'));
    check(`${layout}: nothing temporary left in saves`, temp.length === 0, temp.join(','));

    // 5. open a point as a world of its own
    const before = fs.readdirSync(saves).length;
    await dlg.locator('.wp-row', { hasText: 'Antes del castillo' }).locator('.icon-btn').click();
    await page.locator('.menu-item', { hasText: 'Abrir como mundo aparte' }).click();
    await page.locator('.toast', { hasText: 'junto a tus otros mundos' }).waitFor();
    const added = fs.readdirSync(saves).filter((n) => n.startsWith('Creativo - '));
    check(`${layout}: a new world next to the others`, fs.readdirSync(saves).length === before + 1 && added.length === 1, added.join(','));
    check(`${layout}: it is the point's world`, added.length === 1 && fs.readFileSync(path.join(saves, added[0], 'region', 'r.0.0.mca'), 'utf8') === 'casa con piscina');

    // 6. rename, remove
    await dlg.locator('.wp-row', { hasText: 'Al cerrar el juego' }).locator('.icon-btn').click();
    await page.locator('.menu-item', { hasText: 'Ponerle nombre' }).click();
    const p2 = page.locator('.modal-backdrop').last();
    await p2.locator('input').fill('Piscina lista');
    await p2.locator('.btn-primary').click();
    await dlg.locator('.wp-row', { hasText: 'Piscina lista' }).waitFor();
    check(`${layout}: renamed`, (await dlg.locator('.wp-row', { hasText: 'Al cerrar el juego' }).count()) === 0);
    await dlg.locator('.wp-row', { hasText: 'Antes de volver a un punto' }).first().locator('.icon-btn').click();
    await page.locator('.menu-item', { hasText: 'Eliminar punto' }).click();
    await page.locator('.modal-backdrop').last().locator('.btn-danger').click();
    await page.waitForTimeout(800);
    const leftRows = await dlg.locator('.wp-row').count();
    check(`${layout}: removed`, leftRows === 3, String(leftRows));

    // 7. the switch turns the automatic ones off
    await dlg.locator('.wp-auto .toggle, .wp-auto button, .wp-auto input').first().click();
    await page.waitForTimeout(500);
    const cfg = JSON.parse(fs.readFileSync(path.join(work, 'userdata', 'config.json'), 'utf8'));
    check(`${layout}: the switch is saved`, cfg.worldPoints === false, String(cfg.worldPoints));
    await page.locator('.wp-dialog .modal-foot .btn', { hasText: 'Cerrar' }).click();
    await dlg.waitFor({ state: 'detached' });
    await play('otra cosa');
    await page.waitForTimeout(2500);
    const n = (await row('Mundo creativo').locator('.world-points').textContent()).trim();
    check(`${layout}: with it off, closing the game keeps none`, n === '3', n);
    check(`${layout}: the opened copy shows in the list`, (await page.locator('.world-row').count()) === 4);

    // 8. the list at narrow widths: the button stays in the row
    for (const w of [1050, 820]) {
      await size(w, 700);
      await page.waitForTimeout(250);
      const r = await page.evaluate(() =>
        [...document.querySelectorAll('.world-row')].every((x) => {
          const q = x.getBoundingClientRect();
          const b = x.querySelector('.world-points').getBoundingClientRect();
          const name = x.querySelector('.world-main strong').getBoundingClientRect();
          return b.right <= q.right + 1 && b.width >= 28 && name.width >= 80;
        }),
      );
      check(`${layout} @${w}: world rows keep the button and the name`, r);
      if (w === 820) await page.screenshot({ path: path.join(out, `${layout}-list-820.png`) });
    }
    // 9. a deleted world is listed apart while it has points, and comes back
    await size(1440);
    fs.rmSync(world, { recursive: true, force: true });
    await page.locator('.worlds-tab .content-toolbar .icon-btn').last().click();
    await page.locator('.worlds-gone').waitFor();
    const lost = page.locator('.worlds-gone + .world-list .world-row', { hasText: 'Creativo' });
    await page.screenshot({ path: path.join(out, `${layout}-gone.png`) });
    await lost.locator('.world-points').click();
    await dlg.locator('.wp-row').first().waitFor();
    check(`${layout}: no point can be kept of a world that is gone`, (await dlg.locator('.wp-head .btn').count()) === 0);
    await dlg.locator('.wp-row', { hasText: 'Antes del castillo' }).locator('.btn', { hasText: 'Volver a este punto' }).click();
    await page.locator('.modal-backdrop').last().locator('.btn-primary').click();
    await page.locator('.toast', { hasText: 'volvió al' }).last().waitFor();
    check(`${layout}: the deleted world is back`, fs.readFileSync(region, 'utf8') === 'casa con piscina');
    await page.locator('.wp-dialog .modal-foot .btn', { hasText: 'Cerrar' }).click();
    await page.locator('.worlds-gone').waitFor({ state: 'detached' });
    check(`${layout}: and in the list`, (await row('Mundo creativo').count()) === 1);
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
