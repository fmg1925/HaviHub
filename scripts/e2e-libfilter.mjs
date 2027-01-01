// Library filters (version, loader, kind, synced) in both layouts, and the
// download settings in Ajustes → Descargas.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-libfilter.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-libfilter'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-libfilter-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  const cfgFile = path.join(work, 'userdata', 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(10000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    const card = layout === 'curseforge' ? '.inst-card' : '.mr-groups .mr-inst';
    await page.waitForSelector(layout === 'curseforge' ? '.group-card, .inst-card' : card, { timeout: 20000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const insts = await page.evaluate(async () => {
      const l = await window.havihub.call('instances.list');
      const list = l.instances || (l.value && l.value.instances) || (l.result && l.result.instances) || [];
      return list.map((i) => ({ id: i.id, v: i.mcVersion, loader: i.loader ? i.loader.id : 'vanilla', managed: Boolean(i.managed && i.managed.type), server: Boolean(i.linkedServer) }));
    });
    const fabric = insts.filter((i) => i.loader === 'fabric').length;
    const opener = layout === 'curseforge' ? page.locator('.tool-btn[aria-label="Filtrar"]') : page.locator('.mr-combo', { hasText: 'Filtrar' });
    await opener.click();
    await page.waitForSelector('.lib-filter');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `${layout}-1-menu.png`) });
    const row = page.locator('.lib-filter .menu-check-row', { hasText: 'Fabric' });
    check(`${layout}: the Fabric row counts its profiles`, (await row.locator('.lib-filter-n').innerText()) === String(fabric), `${fabric}`);
    await row.locator('.checkbox').click();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const shown = await page.locator(card).count();
    check(`${layout}: only Fabric profiles are shown, from every group`, shown === fabric, `${shown}/${fabric}`);
    await page.screenshot({ path: path.join(out, `${layout}-2-fabric.png`) });
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    check(`${layout}: the filter is saved`, JSON.stringify(cfg.libraryFilters && cfg.libraryFilters.loaders) === '["fabric"]');
    // no modpack profile among the fixtures with fabric → empty state with a way out
    await opener.click();
    const mp = page.locator('.lib-filter .menu-check-row', { hasText: 'Creados por mí' });
    if (await mp.count()) {
      await page.locator('.lib-filter .menu-check-row', { hasText: 'Solo en Havi Hub' }).locator('.checkbox').click();
      await page.waitForTimeout(300);
    }
    await page.keyboard.press('Escape');
    // clear
    await opener.click();
    await page.locator('.lib-filter button', { hasText: 'Quitar filtros' }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const cfg2 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    check(`${layout}: filters cleared`, cfg2.libraryFilters && cfg2.libraryFilters.loaders.length === 0);

    // download settings
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button,a')].find((x) => /Ajustes/.test(x.getAttribute('aria-label') || x.title || x.textContent));
      b && b.click();
    });
    await page.waitForTimeout(800);
    await page.locator('[data-tour="settings-downloads"]').click();
    await page.waitForTimeout(400);
    const sec = page.locator('.set-section, section', { hasText: 'Descargas a la vez' }).last();
    await sec.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await sec.locator('button', { hasText: 'Conexión lenta' }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(out, `${layout}-3-downloads.png`) });
    const cfg3 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    check(`${layout}: slow connection preset saved`, JSON.stringify(cfg3.downloads) === JSON.stringify({ concurrent: 2, writes: 2, stallSeconds: 90 }), JSON.stringify(cfg3.downloads));
    const pcfg = fs.readFileSync(path.join(data, 'prismlauncher.cfg'), 'utf8');
    check(`${layout}: the engine gets the same limits`, /NumberOfConcurrentDownloads=2/.test(pcfg), (pcfg.match(/NumberOfConcurrentDownloads=\d+/) || [''])[0]);
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await app.close();
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
