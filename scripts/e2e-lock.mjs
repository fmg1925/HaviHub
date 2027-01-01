// Locking a mod on its version, in both layouts: the update for it goes
// away, it shows as locked and the lock reaches the metadata Prism reads.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-lock.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-lock'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-lock-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.waitForTimeout(3000);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    // an old AppleSkin, so the check finds an update
    const r = await page.evaluate((o) => window.havihub.call('platforms.install', o), { source: 'modrinth', projectId: 'EsAfCjCV', versionId: 'EsAfCjCV-2-26_2', instanceId: '26.2 Vanilla', type: 'mod' });
    if (!r.ok) throw new Error(`install: ${r.error && r.error.message}`);
    let row;
    if (layout === 'curseforge') {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.ctable-row');
      await page.locator('.content-toolbar .icon-btn[aria-label="Buscar actualizaciones"]').click();
      await page.waitForSelector('.ctable-row.has-update');
      row = () => page.locator('.ctable-row', { hasText: 'AppleSkin' });
    } else {
      await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.mr-tabs');
      const tab = page.locator('.mr-tab', { hasText: 'Contenido' });
      if (await tab.count()) await tab.click();
      await page.waitForSelector('.mr-tr:not(.mr-th)');
      await page.evaluate(() => window.havihub.call('content.checkUpdates', '26.2 Vanilla', 'mods'));
      await page.locator('.mr-tab', { hasText: /^Consola$/ }).click();
      await page.locator('.mr-tab', { hasText: 'Contenido' }).click();
      row = () => page.locator('.mr-tr', { hasText: 'AppleSkin' });
      await page.waitForSelector('.mr-tr .mr-icon-btn.brand');
    }
    check(`${layout}: AppleSkin has an update`, (await row().locator(layout === 'curseforge' ? 'button:has-text("Actualizar")' : '.mr-icon-btn.brand').count()) === 1);
    await row().click({ button: 'right', position: { x: 300, y: 20 } });
    await page.locator('.menu-item', { hasText: 'Fijar versión (no actualizar)' }).click();
    await page.waitForSelector(layout === 'curseforge' ? '.locked-pill' : '.mr-pinned');
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(out, `${layout}-locked.png`) });
    check(`${layout}: no update offered once locked`, (await row().locator(layout === 'curseforge' ? 'button:has-text("Actualizar")' : '.mr-icon-btn.brand').count()) === 0);
    const idx = path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'mods', '.index');
    const toml = fs.readdirSync(idx).filter((f) => f.endsWith('.pw.toml')).map((f) => fs.readFileSync(path.join(idx, f), 'utf8')).find((x) => /appleskin/i.test(x));
    check(`${layout}: the lock is in the metadata`, /x-prismlauncher-lock-update = true/.test(toml || ''));
    const again = await page.evaluate(() => window.havihub.call('content.checkUpdates', '26.2 Vanilla', 'mods'));
    const offered = Object.keys(((again.value || again.result || again).updates) || {});
    check(`${layout}: a new check leaves it alone`, !offered.some((f) => /appleskin/i.test(f)), offered.join(','));
    // unlock from the menu
    await row().click({ button: 'right', position: { x: 300, y: 20 } });
    await page.locator('.menu-item', { hasText: 'Dejar de fijar' }).click();
    await page.waitForTimeout(800);
    check(`${layout}: unlocked`, (await page.locator(layout === 'curseforge' ? '.locked-pill' : '.mr-pinned').count()) === 0);
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await app.close();
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
