// A click on a server opens its page, with its address to copy and what can be
// done with it, in Descubrir and in Mis servidores; and the game's language is
// chosen among all of Minecraft's, looked for by its name in Spanish.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-serversheet.mjs [layout] [outDir]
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
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sheet-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'k', HAVIHUB_FAKE_DATE: '2026-06-15T12:00:00' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const shot = async (n) => out && page.screenshot({ path: path.join(out, `${layout}-${n}.png`) });
  try {
    await page.waitForSelector('.page, .mr-page', { timeout: 30000 });
    const go = (n) => (layout === 'curseforge' ? page.locator('.top-tabs').getByText(n, { exact: true }) : page.getByRole('button', { name: n, exact: true })).first().click();
    await go('Servidores');
    const row = page.locator('.srv-row').first();
    const name = await row.locator('.srv-title').textContent();
    await row.locator('.proj-desc').click();
    await page.waitForSelector('.server-sheet');
    check(`${layout}: a click on a server opens its page`, (await page.locator('.modal h2').textContent()) === name, name);
    await page.waitForFunction(() => /En línea · \d+ ms/.test(document.querySelector('.server-sheet').innerText));
    await shot('sheet');
    const address = await page.locator('.sheet-address code').textContent();
    await page.locator('.sheet-address').click();
    check('its address is copied', (await app.evaluate(({ clipboard }) => clipboard.readText())) === address, address);
    await page.getByRole('button', { name: 'Agregar a un perfil' }).last().click();
    await page.waitForSelector('.sid-list');
    await page.locator('.modal .btn-primary').click();
    await page.waitForSelector('.sid-list', { state: 'detached' });
    await page.locator('.srv-row').nth(1).getByRole('button', { name: 'Agregar a un perfil' }).click();
    check('and its own buttons still do theirs', (await page.locator('.server-sheet').count()) === 0 && (await page.locator('.sid-list').count()) === 1);
    await page.keyboard.press('Escape');
    await page.locator('.srv-row').nth(1).locator('.card-open').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.server-sheet');
    check('Enter opens it too', true);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Mis servidores' }).click();
    await page.locator('.server-row').first().locator('.server-main strong').click();
    await page.waitForSelector('.server-sheet');
    const saved = await page.locator('.sheet-address code').textContent();
    check('a saved one opens too, with its address hidden as in the list', /[•*]/.test(saved), saved);
    await shot('saved');
    await page.keyboard.press('Escape');
    // the game's languages
    await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
    await page.locator('.settings-item', { hasText: 'Idiomas' }).click();
    await page.locator('.select', { hasText: 'El que elija Minecraft' }).click();
    const all = await page.locator('.select-menu .menu-item').count();
    check("every language of the game's is there, and the person's own first", all === 146 && /Español/.test(await page.locator('.select-menu .menu-item').nth(1).textContent()), String(all));
    await shot('languages');
    await page.locator('.select-search input').fill('japones');
    check('found by its name in Spanish', /日本語/.test(await page.locator('.select-menu .menu-item').first().textContent()) && (await page.locator('.select-menu .menu-item').count()) === 1);
    await page.locator('.select-menu .menu-item').first().click();
    await page.waitForTimeout(500);
    check('and kept', JSON.parse(fs.readFileSync(path.join(work, 'userdata', 'config.json'), 'utf8')).inGameDefaults.lang === 'ja_jp');
    await page.locator('.settings-item', { hasText: 'Launcher' }).click();
    check('syncing profiles says it is experimental', (await page.locator('.exp-tag').textContent()) === 'EXPERIMENTAL');
    await page.getByRole('button', { name: 'Sincronizar perfiles…' }).click();
    await page.waitForSelector('.modal .exp-tag');
    await shot('sync');
  } catch (e) {
    check(`${layout}: ${e.message.split('\n')[0]}`, false);
    await shot('zz-failure').catch(() => {});
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
