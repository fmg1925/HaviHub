// Ajustes has a search box: what is chosen there opens its page, scrolled to it.
// And the icon next to the clock starts the last profiles played.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-settingsearch.mjs [layout] [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUTS = ['curseforge', 'modrinth'].filter((l) => !['curseforge', 'modrinth'].includes(process.argv[2]) || process.argv[2] === l);
const out = process.argv[3] || '';
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (what, ok, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};

for (const layout of LAYOUTS) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-find-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'k', HAVIHUB_FAKE_DATE: '2026-06-15T12:00:00' },
  });
  // the icon's menu, as Electron is given it
  await app.evaluate(({ Menu }) => {
    const make = Menu.buildFromTemplate.bind(Menu);
    Menu.buildFromTemplate = (t) => {
      globalThis.lastMenu = t;
      return make(t);
    };
  });
  if (process.env.DEBUG) app.process().stderr.on('data', (d) => process.stdout.write(d));
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const shot = async (n) => out && page.screenshot({ path: path.join(out, `${layout}-${n}.png`) });
  try {
    await page.waitForSelector('.page, .mr-page', { timeout: 30000 });
    await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
    const box = page.locator('.settings-search input');
    await box.fill('brillo');
    await shot('results');
    await box.press('Enter');
    await page.waitForSelector('.found-setting');
    const at = await page.evaluate(() => {
      const el = document.querySelector('.found-setting');
      const r = el.getBoundingClientRect();
      const c = document.querySelector('.settings-content').getBoundingClientRect();
      return { text: el.textContent, seen: r.top >= c.top && r.bottom <= c.bottom };
    });
    await shot('found');
    check(`${layout}: Enter opens the first one, in sight`, /Brillo/.test(at.text) && at.seen, at.text.slice(0, 20));
    await box.fill('sandbox');
    await page.locator('.settings-result').first().click();
    await page.waitForFunction(() => /Aislar el juego/.test((document.querySelector('.found-setting') || {}).textContent || ''));
    check('found by another word for it', true);
    await box.fill('zzzz');
    check('nothing: said', (await page.locator('.settings-results').innerText()).includes('Ningún ajuste'));
    await box.fill('');
    check('and the sections come back', (await page.locator('.settings-item').count()) >= 10);
    await page.waitForTimeout(2000);
    const menu = await app.evaluate(() => (globalThis.lastMenu || []).map((i) => i.label || '-'));
    check("the icon's menu starts the last profiles played", /^Jugar /.test(menu[0]) && menu.includes('Ocultar Havi Hub') && menu.at(-1) === 'Salir de Havi Hub', menu.join(' | '));
    await app.evaluate(() => globalThis.lastMenu[0].click());
    await page.waitForFunction(() => /Iniciando|Preparando|Detener|Jugando/.test(document.body.innerText));
    check('and it starts', true);
  } catch (e) {
    check(`${layout}: ${e.message.split('\n')[0]}`, false);
    await shot('zz-failure').catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
