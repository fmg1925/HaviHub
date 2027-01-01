// A modpack that lost its connection half way, in both layouts: the list of
// what is missing has "Reintentar", which downloads only that. And two .mrpack
// opened at once from the file manager: each one gets its question.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-packretry.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const zip = require(path.join(root, 'src/main/util/zip.js'));
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-packretry'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of ['curseforge', 'modrinth']) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-retry-'));
  const data = path.join(work, 'PrismLauncher');
  const down = path.join(work, 'down');
  fs.writeFileSync(down, 'lithium');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasons: { halloween: false, christmas: false, newyear: false }, privacy: { socialAsked: true } }));
  const opened = [];
  for (const name of ['Uno', 'Dos']) {
    const file = path.join(work, `${name}.mrpack`);
    await zip.writeZip(file, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify({ name: `Paquete ${name}`, dependencies: { minecraft: '1.21.1' }, files: [] })) }]);
    opened.push(file);
  }
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...opened],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_MOCK_FILES_DOWN: down },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(30000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));

    // ---------------------------------------------------------- two packs opened at once
    for (const name of ['Uno', 'Dos']) {
      await page.waitForSelector(`.modal .open-pack-name:text-is("Paquete ${name}")`);
      if (name === 'Uno') await page.locator('.modal .modal-foot .btn-primary').click();
      else await page.keyboard.press('Escape');
    }
    check(`${layout}: each pack opened is asked about`, true);
    for (let i = 0; i < 100 && !fs.existsSync(path.join(data, 'instances', 'Paquete Uno', 'mmc-pack.json')); i++) await page.waitForTimeout(100);
    check(`${layout}: and only the accepted one comes in`, fs.existsSync(path.join(data, 'instances', 'Paquete Uno')) && !fs.existsSync(path.join(data, 'instances', 'Paquete Dos')));
    await page.waitForSelector(MR ? '.mr-inst-head' : '.inst-header');
    await page.reload();
    await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card');
    await page.waitForTimeout(1000);

    // ---------------------------------------------------------- one file missing
    await page.locator(MR ? 'button:has-text("Importar")' : '.toolbar .btn:has-text("Importar")').first().click();
    await page.locator('.menu-item', { hasText: 'Desde una dirección (packwiz)' }).click();
    await page.locator('.packwiz input').fill('https://raw.githubusercontent.com/havi-test/pw-pack/main/pack.toml');
    await page.locator('.modal button', { hasText: 'Buscar el modpack' }).click();
    await page.waitForSelector('.packwiz .open-pack-card');
    await page.locator('.modal button', { hasText: 'Instalar' }).click();
    const retry = page.locator('.modal .modal-foot button', { hasText: 'Reintentar' });
    await retry.waitFor();
    const dir = fs.readdirSync(path.join(data, 'instances')).find((d) => /^Havi Test Pack/.test(d));
    const mods = () => fs.readdirSync(path.join(data, 'instances', dir, 'minecraft', 'mods')).filter((f) => f.endsWith('.jar')).sort();
    check(`${layout}: the list says what is missing`, /lithium/.test(await page.locator('.result-list').innerText()) && mods().length === 2, mods().join(', '));
    const wide = await page.evaluate(() => [...document.querySelectorAll('.modal .modal-body')].some((b) => b.scrollWidth > b.clientWidth));
    check(`${layout}: a long address doesn't push the list sideways`, !wide);
    const box = await page.evaluate(() => [...document.querySelectorAll('.modal .modal-foot button')].map((b) => b.getBoundingClientRect()).map((r) => [r.top, r.height]));
    check(`${layout}: Reintentar and Listo are aligned`, box.length === 2 && Math.abs(box[0][0] - box[1][0]) < 1 && Math.abs(box[0][1] - box[1][1]) < 1, JSON.stringify(box));
    await page.screenshot({ path: path.join(out, `${layout}-1-missing.png`) });
    // still down: said, and the list stays at hand
    await retry.click();
    await retry.waitFor({ state: 'detached' });
    await retry.waitFor();
    check(`${layout}: still with no connection, it can be asked for again`, mods().length === 2);
    await page.screenshot({ path: path.join(out, `${layout}-2-still.png`) });
    fs.rmSync(down);
    await retry.click();
    await page.waitForFunction(() => document.body.innerText.includes('Ya no falta ningún archivo'));
    check(`${layout}: and then it is whole`, mods().length === 3 && mods().some((f) => /^lithium/.test(f)), mods().join(', '));
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    failed++;
    console.log(`FAIL ${layout}: ${e.message.split('\n')[0]}`);
    const page = await app.firstWindow().catch(() => null);
    if (page) await page.screenshot({ path: path.join(out, `${layout}-error.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
