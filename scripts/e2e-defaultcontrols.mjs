// Opciones del perfil → Opciones del juego → Controles → "Usar mis controles":
// the keys of Ajustes → Minecraft over the ones the profile has, written only
// on Guardar; its button in line with the search beside it at every width, in
// both layouts. And Havi Hub opened again: the same window, with no question.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-defaultcontrols.mjs [outDir] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-defaultcontrols'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const ID = '26.2 Vanilla';

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-defaultcontrols-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const inst = path.join(data, 'instances', ID);
  const game = path.join(inst, fs.existsSync(path.join(inst, 'minecraft')) ? 'minecraft' : '.minecraft');
  const options = path.join(game, 'options.txt');
  fs.writeFileSync(options, 'version:4700\nfov:0.5\nmouseSensitivity:0.2\nautoJump:true\nkey_key.jump:key.keyboard.j\nkey_key.sprint:key.keyboard.left.control\nkey_key.jei.showRecipe:key.keyboard.y\n');
  const before = fs.readFileSync(options, 'utf8');
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData);
  const seasons = Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true])));
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', seasonNotices: seasons, inGameDefaults: { enabled: true, keys: { 'key.sprint': 'key.keyboard.r' } } }));
  const env = { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') };
  const args = [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const app = await electron.launch({ executablePath: require('electron'), args, env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.waitForSelector(layout === 'modrinth' ? '.mr-inst' : '.group-card');

    // opened again while hidden: the same window comes back, and nothing is asked
    const shown = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible() && !w.isMinimized()));
    await app.evaluate(({ BrowserWindow, dialog }) => {
      globalThis.asked = 0;
      dialog.showMessageBox = async () => ((globalThis.asked += 1), { response: 1 });
      BrowserWindow.getAllWindows()[0].hide();
    });
    const code = await new Promise((r) => spawn(require('electron'), args, { env, stdio: 'ignore' }).on('exit', r));
    await page.waitForTimeout(1000);
    check(`${layout}: opened again, the second copy ends`, code === 0, `code ${code}`);
    check(`${layout}: …the window is back, only one`, JSON.stringify(await shown()) === '[true]', JSON.stringify(await shown()));
    check(`${layout}: …with no question`, (await app.evaluate(() => globalThis.asked)) === 0);
    check(`${layout}: …and not left over every other window`, !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop())));

    if (layout === 'modrinth') {
      await page.locator('.mr-inst, .inst-card, .inst-row', { hasText: '[26.2] Vanilla' }).first().click();
      await page.locator('.mr-icon-btn[aria-label="Opciones del perfil"]').click();
    } else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      await page.locator('.kebab').first().click();
      await page.getByText('Opciones del perfil', { exact: true }).click();
    }
    await page.locator('.modal').getByText('Opciones del juego', { exact: true }).first().click();
    await page.locator('.gopt-tabs .pill', { hasText: 'Controles' }).click();
    const button = page.locator('.gopt-search .btn', { hasText: 'Usar mis controles' });
    await button.waitFor();
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await app.evaluate(({ BrowserWindow }, width) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setMinimumSize(400, 400);
        win.setSize(width, 800);
      }, w);
      await page.waitForTimeout(350);
      const r = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const b = box(document.querySelector('.gopt-search .btn'));
        const i = box(document.querySelector('.gopt-search .input'));
        const el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return { top: b.top - i.top, bottom: b.bottom - i.bottom, gap: b.left - i.right, input: i.width, right: b.right, body: box(document.querySelector('.gopt-body')).right, seen: Boolean(el && el.closest('.gopt-search .btn')) };
      });
      check(`${layout} ${w}: in line with the search, whole and not covered`, Math.abs(r.top) < 0.5 && Math.abs(r.bottom) < 0.5 && r.gap > 4 && r.right <= r.body + 0.5 && r.input > 150 && r.seen, JSON.stringify(r));
      await page.screenshot({ path: path.join(out, `${layout}-${w}.png`) });
    }
    await button.click();
    await page.locator('.toast', { hasText: '4 controles cambiados' }).waitFor();
    check(`${layout}: nothing is written before Guardar`, fs.readFileSync(options, 'utf8') === before);
    await page.screenshot({ path: path.join(out, `${layout}-changed.png`) });
    await page.locator('.modal button', { hasText: /^Guardar/ }).click();
    await page.locator('.gopt').waitFor({ state: 'detached' });
    const now = fs.readFileSync(options, 'utf8');
    check(`${layout}: the controls are the ones of Ajustes, the rest stays`, now === 'version:4700\nfov:0.5\nmouseSensitivity:0.5\nautoJump:false\nkey_key.jump:key.keyboard.space\nkey_key.sprint:key.keyboard.r\nkey_key.jei.showRecipe:key.keyboard.y\n', JSON.stringify(now));
  } catch (e) {
    check(`${layout}: ran to the end`, false, e.message);
    await (await app.firstWindow()).screenshot({ path: path.join(out, `${layout}-failure.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
