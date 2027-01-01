// packwiz modpacks, in both layouts: Importar → Desde una dirección (packwiz),
// what the pack is before installing it, the install (its mods by address,
// its own files, not the server's), and its update when the author publishes
// a new index: the button, the preview of what changes, and the update.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-packwiz.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-packwiz'));
fs.mkdirSync(out, { recursive: true });
const URL0 = 'https://raw.githubusercontent.com/havi-test/pw-pack/main/pack.toml';
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-pw-'));
  const data = path.join(work, 'PrismLauncher');
  const v2 = path.join(work, 'v2');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const before = new Set(fs.readdirSync(path.join(data, 'instances')));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_MOCK_PACKWIZ_V2: v2 },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(20000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');

    // ---------------------------------------------------------- the dialog
    await page.locator(MR ? 'button:has-text("Importar")' : '.toolbar .btn:has-text("Importar")').first().click();
    await page.locator('.menu-item', { hasText: 'Desde una dirección (packwiz)' }).click();
    await page.waitForSelector('.packwiz');
    const input = page.locator('.packwiz input');
    await input.fill('http://example.com/pack.toml');
    await page.locator('.modal button', { hasText: 'Buscar el modpack' }).click();
    await page.waitForSelector('.packwiz .warn-text');
    check(`${layout}: an http address is refused, saying why`, (await page.locator('.packwiz .warn-text').textContent()).includes('https://'));
    await input.fill(URL0);
    await page.locator('.modal button', { hasText: 'Buscar el modpack' }).click();
    await page.waitForSelector('.packwiz .open-pack-card');
    const card = await page.locator('.packwiz .open-pack-card').innerText();
    check(`${layout}: it shows the pack before installing it`, /Havi Test Pack/.test(card) && /1\.0\.0/.test(card) && /Minecraft 26\.2/.test(card) && /Fabric 0\.20\.1/.test(card), card.replace(/\n/g, ' | '));
    await page.screenshot({ path: path.join(out, `${layout}-1-dialog.png`) });
    await page.locator('.modal button', { hasText: 'Instalar' }).click();

    // ---------------------------------------------------------- the install
    let dir = null;
    for (let i = 0; i < 200 && !dir; i++) {
      const made = fs.readdirSync(path.join(data, 'instances')).filter((d) => !before.has(d) && !d.startsWith('.') && !d.startsWith('_'));
      if (made.length && fs.existsSync(path.join(data, 'instances', made[0], '.havihub-pack.json'))) dir = made[0];
      else await page.waitForTimeout(150);
    }
    check(`${layout}: the install made a profile`, Boolean(dir), dir || '');
    const inst = path.join(data, 'instances', dir || 'none');
    const mods = () => (fs.existsSync(path.join(inst, 'minecraft', 'mods')) ? fs.readdirSync(path.join(inst, 'minecraft', 'mods')).filter((f) => f.endsWith('.jar')).sort() : []);
    await page.waitForTimeout(1500);
    const cfg = () => fs.readFileSync(path.join(inst, 'instance.cfg'), 'utf8');
    check(`${layout}: its mods, by their address`, mods().length === 3 && mods().some((f) => f.startsWith('sodium')) && mods().some((f) => f.startsWith('lithium')), mods().join(', '));
    check(`${layout}: not the server's`, !mods().some((f) => f.startsWith('server-tools')));
    check(`${layout}: its own files`, fs.readFileSync(path.join(inst, 'minecraft', 'config', 'sample.json5'), 'utf8') === '{ enabled: true }');
    check(`${layout}: a packwiz modpack, to update`, /ManagedPackType=packwiz/.test(cfg()) && /ManagedPackVersionName=1\.0\.0/.test(cfg()));
    check(`${layout}: Minecraft and Fabric from the pack`, /"net\.minecraft"[\s\S]*"26\.2"/.test(fs.readFileSync(path.join(inst, 'mmc-pack.json'), 'utf8')) && /fabric-loader/.test(fs.readFileSync(path.join(inst, 'mmc-pack.json'), 'utf8')));
    await page.waitForSelector(MR ? '.mr-inst-head' : '.inst-header', { timeout: 15000 });
    check(`${layout}: no update while it is the newest`, (await page.locator('.pack-update-btn').count()) === 0);
    await page.screenshot({ path: path.join(out, `${layout}-2-installed.png`) });

    // ---------------------------------------------------------- the update
    // the author publishes a new index; Havi Hub opened again (it looks every 15 minutes)
    fs.writeFileSync(v2, '');
    await page.reload();
    await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1000);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    if (MR) await page.locator('.mr-inst', { hasText: 'Havi Test Pack' }).first().click();
    else await page.locator('.inst-card', { hasText: 'Havi Test Pack' }).first().click();
    await page.waitForSelector('.pack-update-btn', { timeout: 20000 });
    check(`${layout}: a new index shows "Actualizar modpack"`, true);
    await page.locator('.pack-update-btn').click();
    await page.waitForSelector('.pack-changes', { timeout: 30000 });
    const group = async (tone) => (await page.locator(`.pc-group.${tone} li`).allTextContents()).map((x) => x.trim());
    check(`${layout}: Iris comes in`, (await group('add')).join().includes('Iris'), (await group('add')).join());
    check(`${layout}: Fabric API gets a new version`, (await group('upd')).join().includes('Fabric API'), (await group('upd')).join());
    check(`${layout}: Lithium goes`, (await group('del')).join().includes('Lithium'), (await group('del')).join());
    await page.screenshot({ path: path.join(out, `${layout}-3-preview.png`) });
    await page.locator('.update-modpack .modal-footer .btn-primary, .update-modpack button.btn-primary').last().click();
    await page.waitForFunction(() => document.body.innerText.includes('Modpack actualizado'), null, { timeout: 30000 });
    await page.waitForTimeout(800);
    check(`${layout}: updated, Iris in and Lithium out`, mods().some((f) => f.startsWith('iris')) && !mods().some((f) => f.startsWith('lithium')), mods().join(', '));
    check(`${layout}: its own files too`, fs.readFileSync(path.join(inst, 'minecraft', 'config', 'sample.json5'), 'utf8') === '{ enabled: false }');
    check(`${layout}: on the new version`, /ManagedPackVersionName=1\.1\.0/.test(cfg()));
    await page.waitForTimeout(1000);
    check(`${layout}: no button once up to date`, (await page.locator('.pack-update-btn').count()) === 0);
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
