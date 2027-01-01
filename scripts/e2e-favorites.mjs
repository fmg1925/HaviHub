// Favorites and "En modpacks", in both layouts: a star from the right-click
// menu (in Explorar and on a profile's installed mods) or from the project
// page; "Favoritos" shows only them, in Explorar and in Agregar contenido;
// Deshacer; and a mod's page lists the modpacks that bring it.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-favorites.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-favorites'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const MR = layout === 'modrinth';
  const ROW = MR ? '.mr-result' : '.proj-row';
  const TITLE = MR ? '.mr-result-title strong' : '.proj-title';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-fav-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  const cfgFile = path.join(work, 'userdata', 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ closeToTray: false, importPromptDone: true, layout, welcomeDone: true, tourDone: true, discoverSource: 'modrinth', seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const favs = () => (JSON.parse(fs.readFileSync(cfgFile, 'utf8')).favoriteProjects || []).map((f) => f.title);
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
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const titles = async () => (await page.locator(`${ROW} ${TITLE}`).allInnerTexts()).map((x) => x.trim());
    const row = (name) => page.locator(ROW, { has: page.locator(TITLE, { hasText: new RegExp(`^${name}$`) }) }).first();
    const menuOn = async (loc, label) => {
      await loc.click({ button: 'right', position: { x: 60, y: 20 } });
      const item = page.locator('.menu-item', { hasText: label }).first();
      await item.waitFor();
      await item.click();
      await page.waitForTimeout(600);
    };
    const favBtn = MR ? '.mr-fav-pill' : '.fav-toggle';

    // ---------------------------------------------------------- Explorar
    if (MR) await page.locator('.mr-navbtn[aria-label="Explorar"]').click();
    else await page.locator('.top-tab', { hasText: 'Explorar' }).click();
    await page.locator(MR ? '.mr-tab' : '.tab', { hasText: /^Mods/ }).first().click();
    await page.waitForSelector(ROW, { timeout: 20000 });
    await page.waitForTimeout(600);
    check(`${layout}: no stars before any favorite`, (await page.locator(`${ROW} .fav-star`).count()) === 0);
    await menuOn(row('Sodium'), 'Agregar a favoritos');
    check(`${layout}: the menu saves it`, favs().includes('Sodium'), favs().join(','));
    check(`${layout}: a toast says so`, (await page.locator('.toast', { hasText: 'Sodium quedó en favoritos.' }).count()) === 1);
    check(`${layout}: its row shows a small star`, (await row('Sodium').locator('.fav-star').count()) === 1 && (await page.locator(`${ROW} .fav-star`).count()) === 1);
    await menuOn(row('Iris Shaders'), 'Agregar a favoritos');
    check(`${layout}: the count says 2`, (await page.locator(`${favBtn}`).textContent()).includes('2'));
    await page.locator(favBtn).click();
    await page.waitForTimeout(800);
    let list = await titles();
    check(`${layout}: Favoritos shows only them`, list.length === 2 && list.includes('Sodium') && list.includes('Iris Shaders'), list.join(', '));
    await page.screenshot({ path: path.join(out, `${layout}-explore-favorites.png`) });
    // the menu says "Quitar", and Deshacer puts it back
    await menuOn(row('Iris Shaders'), 'Quitar de favoritos');
    list = await titles();
    check(`${layout}: removed, it leaves the favorites`, list.length === 1 && list[0] === 'Sodium' && !favs().includes('Iris Shaders'), list.join(', '));
    await page.locator('.toast', { hasText: 'ya no está en favoritos' }).locator('.toast-action').click();
    await page.waitForTimeout(800);
    check(`${layout}: Deshacer brings it back`, (await titles()).includes('Iris Shaders') && favs().includes('Iris Shaders'));
    // other kinds have none: a clear empty state
    await page.locator(MR ? '.mr-tab' : '.tab', { hasText: /^Shaders/ }).first().click();
    await page.waitForTimeout(800);
    check(`${layout}: a kind with no favorites says how to add them`, (await page.getByText('Todavía no tienes favoritos de este tipo').count()) === 1);
    await page.locator(MR ? '.mr-tab' : '.tab', { hasText: /^Mods/ }).first().click();
    await page.waitForTimeout(600);
    await page.locator(favBtn).click(); // off again
    await page.waitForTimeout(800);
    check(`${layout}: off, the whole search is back`, (await titles()).length > 2);

    // ---------------------------------------------------------- the project page
    await row('Sodium').click();
    await page.waitForSelector('.project-actions', { timeout: 20000 });
    const on = page.locator('.project-actions .fav-btn.on');
    check(`${layout}: the page says it is a favorite`, (await on.count()) === 1 && (await on.textContent()).includes('En favoritos'));
    await on.click();
    await page.waitForTimeout(600);
    check(`${layout}: the page can take it out`, !favs().includes('Sodium') && (await page.locator('.project-actions .fav-btn:not(.on)').count()) === 1);
    await page.locator('.project-actions .fav-btn').click();
    await page.waitForTimeout(600);
    check(`${layout}: and put it back`, favs().includes('Sodium'));
    // ---------------------------------------------------------- En modpacks
    await page.locator('.tab', { hasText: 'En modpacks' }).click();
    await page.waitForSelector('.in-packs', { timeout: 15000 });
    const packs = (await page.locator('.in-packs .proj-title').allInnerTexts()).map((x) => x.trim());
    check(`${layout}: En modpacks lists the modpacks that bring it`, packs.includes('Fabulously Optimized') && packs.includes('Additive') && !packs.includes('Cobblemon Official Modpack'), packs.join(', '));
    check(`${layout}: it says how many were looked at`, /Lo traen 2 de los \d+ modpacks más populares de Modrinth/.test(await page.locator('.in-packs-note').textContent()));
    await page.screenshot({ path: path.join(out, `${layout}-in-modpacks.png`) });
    await page.locator('.in-packs .proj-row').first().click();
    const opened = await page.locator('.project-head h1', { hasText: 'Fabulously Optimized' }).waitFor({ timeout: 15000 }).then(() => true, () => false);
    check(`${layout}: a modpack opens its page`, opened);

    // ---------------------------------------------------------- a profile
    if (MR) {
      await page.locator('.mr-navbtn[aria-label="Inicio"]').click();
      await page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
      await page.waitForSelector('.mr-content');
    } else {
      await page.locator('.top-tab', { hasText: 'Mis perfiles' }).click();
      const g = page.locator('.group-card', { hasText: 'Vanilla' });
      if (await g.count()) await g.first().click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().click();
    }
    await page.locator(MR ? '.mr-tab' : '.tab', { hasText: 'Contenido' }).first().click();
    const CROW = MR ? '.mr-tr:not(.mr-th)' : '.ctable-row';
    await page.waitForSelector(CROW);
    await page.waitForTimeout(500);
    await menuOn(page.locator(CROW, { hasText: 'Capes' }).first(), 'Agregar a favoritos');
    check(`${layout}: an installed mod can be starred`, favs().includes('Capes'), favs().join(','));
    // Agregar contenido → Favoritos
    if (MR) await page.locator('.mr-btn', { hasText: 'Explorar contenido' }).first().click();
    else await page.locator('.btn.add-content').click();
    await page.waitForSelector(MR ? ROW : '.ac-row', { timeout: 20000 });
    await page.locator(MR ? '.mr-fav-pill' : '.ac-fav-btn').click();
    await page.waitForTimeout(900);
    const names = (await page.locator(MR ? `${ROW} ${TITLE}` : '.ac-row .ac-title strong').allInnerTexts()).map((x) => x.trim());
    check(`${layout}: Agregar contenido → Favoritos lists them for this profile`, ['Sodium', 'Iris Shaders', 'Capes'].every((n) => names.includes(n)) && names.length === 3, names.join(', '));
    await page.screenshot({ path: path.join(out, `${layout}-add-favorites.png`) });
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  } finally {
    await app.close().catch(() => {});
  }
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
