// Moving a profile to another Minecraft version: before anything changes,
// a dialog lists which mods move along, which have no version yet (and get
// disabled) and which could not be checked; "Cambiar igual" goes ahead.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-version-change.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-version-change'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-vchange-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge' }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const instDir = path.join(data, 'instances', '26.2 Vanilla');
  const modsDir = path.join(instDir, 'minecraft', 'mods');
  const mcOf = () => (JSON.parse(fs.readFileSync(path.join(instDir, 'mmc-pack.json'), 'utf8')).components.find((c) => c.uid === 'net.minecraft') || {}).version;
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => {
      const b = BrowserWindow.getAllWindows()[0];
      b.unmaximize();
      b.setContentSize(1440, 900);
    });
    await page.waitForSelector('.mr-inst, .inst-card', { timeout: 30000 });
    await page.waitForTimeout(800);
    const notice = page.locator('button', { hasText: /^Entendido$/ });
    if (await notice.count()) await notice.first().click();
    if (layout === 'modrinth') {
      await page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
      await page.locator('.mr-inst-head .mr-icon-btn[aria-label="Más opciones"]').click();
    } else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      await page.locator('.kebab').click();
    }
    await page.getByText('Opciones del perfil', { exact: true }).click();
    await page.waitForSelector('.options-layout');
    await page.locator('.options-nav-item', { hasText: 'Versión y cargador' }).click();
    const field = page.locator('.field', { hasText: 'Versión de Minecraft' });
    await field.locator('button.select').click();
    await page.locator('.select-menu .menu-item', { hasText: /^26\.3/ }).first().click();
    await page.locator('.modal .btn-primary', { hasText: 'Guardar' }).click();

    // the dialog: nothing has changed yet
    await page.waitForSelector('.vchange-dialog');
    await page.waitForSelector('.vchange-group', { timeout: 20000 });
    check(`${layout}: the version is not changed before saying yes`, mcOf() === '26.2', mcOf());
    const title = (await page.locator('.vchange-dialog .modal-title, .vchange-dialog h2').first().textContent()).trim();
    check(`${layout}: the title says where the profile goes`, /Pasar a .*26\.3/.test(title), title);
    const warn = page.locator('.vchange-group.warn');
    check(`${layout}: the mods without a version for 26.3 are listed`, (await warn.count()) === 1 && /Entity Culling/.test(await warn.textContent()), await warn.textContent().catch(() => ''));
    check(`${layout}: and the list says they get disabled`, /Se desactivan/.test(await warn.textContent()));
    const ok = page.locator('.vchange-group.ok');
    check(`${layout}: the mods that move along are counted`, (await ok.count()) === 1 && /funcionan en/.test(await ok.textContent()), await ok.textContent().catch(() => ''));
    const go = page.locator('.vchange-dialog .btn-primary');
    check(`${layout}: the button asks to change anyway`, (await go.textContent()).trim() === 'Cambiar igual', await go.textContent());
    check(`${layout}: no redundant labels like "Mods:"`, !/\b(Mods|Versión|Cuenta):/.test(await page.locator('.vchange-dialog').textContent()));
    await page.screenshot({ path: path.join(out, `${layout}-1440.png`) });
    for (const w of [1050, 820]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 700), w);
      await page.waitForTimeout(400);
      const box = await page.locator('.vchange-dialog').boundingBox();
      const vw = await page.evaluate(() => window.innerWidth);
      check(`${layout}: the dialog fits at ${w}px`, box && box.x >= 0 && box.x + box.width <= vw + 1, JSON.stringify(box));
      const overflow = await page.evaluate(() => [...document.querySelectorAll('.vchange-dialog *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0).length);
      check(`${layout}: nothing spills sideways at ${w}px`, overflow === 0, String(overflow));
      await page.screenshot({ path: path.join(out, `${layout}-${w}.png`) });
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));

    // cancel: nothing changes and the options stay open
    await page.locator('.vchange-dialog .btn', { hasText: 'Cancelar' }).click();
    await page.waitForSelector('.vchange-dialog', { state: 'detached' });
    check(`${layout}: cancel keeps the version`, mcOf() === '26.2');
    check(`${layout}: cancel leaves the options open`, (await page.locator('.options-layout').count()) === 1);

    // change anyway
    await page.locator('.modal .btn-primary', { hasText: 'Guardar' }).click();
    await page.waitForSelector('.vchange-group.warn', { timeout: 20000 });
    await page.locator('.vchange-dialog .btn-primary').click();
    await page.waitForSelector('.vchange-dialog', { state: 'detached', timeout: 30000 });
    await page.waitForTimeout(800);
    check(`${layout}: the profile is now on 26.3`, mcOf() === '26.3', mcOf());
    const left = fs.readdirSync(modsDir).filter((f) => /entityculling|entity-culling/i.test(f));
    check(`${layout}: the mod without a version is disabled, not deleted`, left.length > 0 && left.every((f) => f.endsWith('.disabled')), left.join(','));
    const toast = await page.locator('.toast').allTextContents();
    check(`${layout}: a short message says how it went`, toast.some((s) => /Listo: \d+ mods actualizados/.test(s)), toast.join(' | '));
  } catch (e) {
    check(`${layout}: ran without errors`, false, e.message.split('\n')[0]);
    const page = await app.firstWindow();
    await page.screenshot({ path: path.join(out, `${layout}-fail.png`) }).catch(() => {});
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await run('curseforge');
await run('modrinth');
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
