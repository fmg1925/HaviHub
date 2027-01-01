// Choosing a modpack's content before installing it, in both layouts: the
// dialog lists the pack's mods, one is unchecked and the profile comes
// without it.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-packcontent.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-packcontent'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-packcontent-'));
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
    const list = async () => {
      const l = await page.evaluate(() => window.havihub.call('instances.list'));
      return (l.instances || (l.value && l.value.instances) || (l.result && l.result.instances) || []).map((i) => i.name);
    };
    const before = (await list()).length;
    if (layout === 'curseforge') {
      await page.locator('.top-tab', { hasText: 'Explorar' }).click();
      await page.waitForSelector('.proj-row');
      await page.getByText('Modpacks', { exact: true }).first().click();
      await page.waitForSelector('.proj-row >> text=Fabulously');
      await page.locator('.proj-row', { hasText: 'Fabulously' }).first().click();
    } else {
      // (the home page has no popular modpacks: Explorar opens on them)
      await page.locator('.mr-navbtn[aria-label="Explorar"]').click();
      await page.waitForSelector('.mr-result >> text=Fabulously', { timeout: 15000 });
      await page.locator('.mr-result', { hasText: 'Fabulously' }).first().click();
    }
    await page.waitForSelector('.project-head');
    await page.locator('.project-actions button', { hasText: 'Elegir contenido' }).click();
    await page.waitForSelector('.mp-row');
    await page.waitForTimeout(500);
    const rows = await page.locator('.mp-row').count();
    check(`${layout}: the dialog lists the pack's files`, rows >= 3, `${rows}`);
    const first = (await page.locator('.mp-row .mp-text small').first().innerText()).trim();
    await page.locator('.mp-row').first().locator('.checkbox').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `${layout}-dialog.png`) });
    const label = await page.locator('.modal-foot .btn-primary').innerText();
    check(`${layout}: the button says how many`, /Instalar \d+ de \d+/.test(label), label);
    await page.locator('.modal-foot .btn-primary').click();
    for (let i = 0; i < 60 && (await list()).length === before; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1500);
    const names = await list();
    check(`${layout}: a profile was created`, names.length === before + 1);
    const insts = await page.evaluate(async () => {
      const l = await window.havihub.call('instances.list');
      return (l.instances || (l.value && l.value.instances) || (l.result && l.result.instances) || []).filter((i) => i.managed && i.managed.type).map((i) => i.gameDir);
    });
    const dir = insts[0];
    // (.index: what each mod is, for the engine; not a mod)
    const mods = dir && fs.existsSync(path.join(dir, 'mods')) ? fs.readdirSync(path.join(dir, 'mods')).filter((f) => !f.startsWith('.')) : [];
    check(`${layout}: the unchecked file was not installed`, dir && !mods.includes(first) && mods.length === rows - 1, `${first} | ${mods.join(',')}`);
    await page.screenshot({ path: path.join(out, `${layout}-after.png`) });
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await app.close();
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
