// Folders to sort a profile's mods and the marks on dependencies, in both
// layouts: "Mover a carpeta…" makes the first folder, the chips filter the
// list and take dragged rows, rename and remove work, the files never move;
// a mod others need says so, one installed for another that nothing needs
// says "Sin usar" (and has its own filter), and removing the mod that
// needed one offers to remove it too. Then the bar and the dialog at
// several window widths.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-modfolders.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-modfolders'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-modfolders-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const game = path.join(data, 'instances', '26.2 Vanilla', 'minecraft');
  const modsDir = path.join(game, 'mods');
  // Fabric API came with Sodium Extra (which needs it); Cloth Config came
  // with Capes, which does not need it
  fs.mkdirSync(path.join(game, '.havihub'), { recursive: true });
  fs.writeFileSync(
    path.join(game, '.havihub', 'autodeps.json'),
    JSON.stringify({ mods: { 'modrinth:mrfabric': { name: 'Fabric API', for: ['Sodium Extra'], at: Date.now() }, 'modrinth:mrcloth-': { name: 'Cloth Config API', for: ['Capes'], at: Date.now() } } }),
  );
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) /* this season's notice, already answered */ }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const ROW = MR ? '.mr-tr:not(.mr-th)' : '.ctable-row';
    if (MR) {
      await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.mr-tabs');
      const tab = page.locator('.mr-tab', { hasText: 'Contenido' });
      if (await tab.count()) await tab.click();
      await page.waitForSelector(ROW);
      await page.locator('.mr-pill', { hasText: /^Mods/ }).first().click();
    } else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
    }
    await page.waitForSelector(ROW);
    await page.waitForTimeout(600);
    const row = (name) => page.locator(ROW, { hasText: name }).first();
    const names = async () => (await page.locator(ROW).allTextContents()).map((s) => s.replace(/\s+/g, ' '));
    const menuOn = async (name, label) => {
      await row(name).click({ button: 'right', position: { x: 400, y: 18 } });
      await page.locator('.menu-item', { hasText: label }).first().click();
    };

    // ---------------------------------------------------------- dependencies
    const fabTag = row('Fabric API').locator('.dep-tag');
    check(`${layout}: a mod others need is marked`, (await fabTag.count()) === 1 && (await fabTag.textContent()).trim() === 'Dependencia', await fabTag.textContent().catch(() => '-'));
    check(`${layout}: its tip says which mod needs it`, /La necesita: Sodium Extra/.test((await fabTag.getAttribute('data-tip')) || ''), await fabTag.getAttribute('data-tip').catch(() => ''));
    const clothTag = row('Cloth Config').locator('.dep-tag.unused');
    check(`${layout}: one installed for another that nothing needs is "Sin usar"`, (await clothTag.count()) === 1 && (await clothTag.textContent()).trim() === 'Sin usar');
    check(`${layout}: its tip says why it came`, /Se instaló para Capes/.test((await clothTag.getAttribute('data-tip')) || ''));
    const gap = await row('Fabric API').locator('.dep-tag').evaluate((e) => {
      const prev = e.previousElementSibling.getBoundingClientRect();
      return Math.round(e.getBoundingClientRect().left - prev.right);
    });
    check(`${layout}: the mark sits right by the name`, gap >= 0 && gap <= 16, `${gap}px`);
    check(`${layout}: mods nobody needs have no mark`, (await row('Continuity').locator('.dep-tag').count()) === 0);
    await row('Fabric API').locator('.dep-tag').hover();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${layout}-deps.png`) });

    // the filter
    await page.locator(MR ? '.mr-pill.ghost' : '.tool-btn[aria-label="Filtrar"]').click();
    await page.locator('.menu-item', { hasText: 'Dependencias sin usar' }).click();
    await page.waitForTimeout(400);
    let list = await names();
    check(`${layout}: the filter shows only the unused ones`, list.length === 1 && /Cloth Config/.test(list[0]), list.join(' | ').slice(0, 200));
    await page.locator(MR ? '.mr-pill.ghost' : '.tool-btn[aria-label="Filtrar"]').click();
    await page.locator('.menu-item', { hasText: /^Todo$/ }).click();
    await page.waitForTimeout(400);

    // removing a needed mod warns, naming who needs it
    await menuOn('Fabric API', 'Eliminar');
    await page.waitForSelector('.confirm-message');
    const warn = await page.locator('.confirm-message').textContent();
    check(`${layout}: removing a needed mod says who stops working`, /Sin Fabric API, estos mods pueden no abrir: Sodium Extra/.test(warn), warn);
    const goBtn = page.locator('.modal .btn-danger');
    check(`${layout}: and the button says "Eliminar igual"`, (await goBtn.textContent()).trim() === 'Eliminar igual');
    await page.screenshot({ path: path.join(out, `${layout}-remove-warn.png`) });
    await page.locator('.modal .btn', { hasText: 'Cancelar' }).click();
    await page.waitForSelector('.confirm-message', { state: 'detached' });
    check(`${layout}: cancel keeps it`, fs.readdirSync(modsDir).some((f) => /^fabric-api/.test(f)));

    // ---------------------------------------------------------- folders
    check(`${layout}: no folder bar before the first folder`, (await page.locator('.folder-bar').count()) === 0);
    await menuOn('Sodium Extra', 'Mover a carpeta…');
    await page.waitForSelector('.folder-dialog');
    check(`${layout}: the dialog names the mod`, /Mover Sodium Extra/.test(await page.locator('.folder-dialog').textContent()));
    const input = page.locator('.folder-dialog input');
    check(`${layout}: with no folders yet it asks for a name right away`, (await input.count()) === 1);
    check(`${layout}: "Mover" waits for a name`, await page.locator('.folder-dialog .btn-primary').isDisabled());
    await input.fill('Rendimiento');
    await page.screenshot({ path: path.join(out, `${layout}-new-folder.png`) });
    await page.locator('.folder-dialog .btn-primary').click();
    await page.waitForSelector('.folder-bar');
    await page.waitForTimeout(400);
    const chip = (label) => page.locator('.folder-chip', { has: page.locator('.folder-chip-name', { hasText: new RegExp(`^${label}$`) }) });
    const count = async (label) => Number((await chip(label).locator('.folder-chip-count').textContent()).trim());
    check(`${layout}: the bar shows Todo, the folder and Sin carpeta`, (await page.locator('.folder-chip-name').allTextContents()).join(',') === 'Todo,Rendimiento,Sin carpeta', (await page.locator('.folder-chip-name').allTextContents()).join(','));
    check(`${layout}: the folder counts its mod`, (await count('Rendimiento')) === 1);
    const fsz = await page.locator('.folder-chip-name').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    check(`${layout}: the chips are easy to read`, fsz >= 13, `${fsz}px`);
    check(`${layout}: the file stays where it was`, fs.existsSync(path.join(modsDir, 'sodium-extra-fabric-0.9.4+mc26.2.jar')));

    await chip('Rendimiento').click();
    await page.waitForTimeout(300);
    list = await names();
    check(`${layout}: the folder chip filters the list`, list.length === 1 && /Sodium Extra/.test(list[0]), list.join(' | ').slice(0, 200));
    await chip('Sin carpeta').click();
    await page.waitForTimeout(300);
    list = await names();
    check(`${layout}: "Sin carpeta" shows the rest`, list.length > 3 && !list.some((s) => /Sodium Extra/.test(s)));
    await chip('Todo').click();
    await page.waitForTimeout(300);

    // drag a row onto a chip
    await row('Continuity').dragTo(chip('Rendimiento'));
    await page.waitForTimeout(800);
    check(`${layout}: a row dropped on a chip goes into that folder`, (await count('Rendimiento')) === 2, String(await count('Rendimiento')));

    // several at once with the selection bar
    for (const n of ['Clumps', 'Capes']) await row(n).locator(MR ? '.mr-td-check .checkbox, .mr-td-check input' : '.cell-check .checkbox, .cell-check input').first().click();
    await page.locator('.btn, .mr-btn', { hasText: /^Mover a carpeta$/ }).click();
    await page.waitForSelector('.folder-dialog');
    check(`${layout}: the dialog counts the selected`, /Mover 2 elementos/.test(await page.locator('.folder-dialog').textContent()));
    check(`${layout}: the existing folder is offered`, (await page.locator('.folder-option', { hasText: 'Rendimiento' }).count()) === 1);
    await page.locator('.folder-option', { hasText: 'Carpeta nueva' }).click();
    await page.locator('.folder-dialog input').fill('Visual');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.folder-dialog', { state: 'detached' });
    await page.waitForTimeout(500);
    check(`${layout}: both went into the new folder`, (await count('Visual')) === 2, String(await chip('Visual').count()));

    // a name already used is refused
    await menuOn('Fabric API', 'Mover a carpeta…');
    await page.locator('.folder-option', { hasText: 'Carpeta nueva' }).click();
    await page.locator('.folder-dialog input').fill('visual');
    await page.locator('.folder-dialog .btn-primary').click();
    await page.waitForTimeout(600);
    const errText = (await page.locator('.toast, .modal').allTextContents()).join(' ');
    check(`${layout}: a repeated name is refused plainly`, /Ya hay una carpeta con ese nombre/.test(errText), errText.slice(0, 160));
    for (let i = 0; i < 3 && (await page.locator('.folder-dialog').count()); i++) await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // rename from the chip's menu
    await chip('Visual').click({ button: 'right' });
    await page.locator('.menu-item', { hasText: 'Renombrar' }).click();
    const pr = page.locator('.modal input');
    await pr.fill('Bonito');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(600);
    check(`${layout}: a folder can be renamed`, (await chip('Bonito').count()) === 1 && (await count('Bonito')) === 2);

    // resize: the bar wraps, nothing spills
    for (const w of [1200, 1050, 950, 820]) {
      await size(w, 760);
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const bar = document.querySelector('.folder-bar');
        const b = bar.getBoundingClientRect();
        const box = bar.parentElement.getBoundingClientRect();
        const chips = [...bar.querySelectorAll('.folder-chip')].map((c) => c.getBoundingClientRect());
        return { inside: b.left >= box.left - 1 && b.right <= box.right + 1, chipsIn: chips.every((c) => c.right <= b.right + 1 && c.left >= b.left - 1), wide: document.documentElement.scrollWidth <= window.innerWidth + 1 };
      });
      const tight = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((r) => r.querySelector('strong')).filter((n) => n && n.getBoundingClientRect().width < 40).map((n) => n.textContent), ROW);
      check(`${layout}: every name stays readable at ${w}px`, tight.length === 0, tight.join(','));
      check(`${layout}: the folder bar fits at ${w}px`, r.inside && r.chipsIn && r.wide, JSON.stringify(r));
      await page.screenshot({ path: path.join(out, `${layout}-${w}.png`) });
    }
    // a menu closes when the window changes size: that has to be over before one is opened
    const tall = await page.evaluate(() => window.innerHeight);
    await size(820, 700);
    await page.waitForFunction((h) => window.innerHeight !== h, tall);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await menuOn('Clumps', 'Mover a carpeta…');
    await page.waitForSelector('.folder-dialog');
    const box = await page.locator('.folder-dialog').boundingBox();
    const vw = await page.evaluate(() => window.innerWidth);
    check(`${layout}: the move dialog fits at 820px`, box && box.x >= 0 && box.x + box.width <= vw + 1, JSON.stringify(box));
    await page.screenshot({ path: path.join(out, `${layout}-dialog-820.png`) });
    await page.locator('.folder-dialog .btn', { hasText: 'Cancelar' }).click();
    await size(1440);
    await page.waitForTimeout(400);

    // remove a folder: what it had stays, without a folder
    await chip('Bonito').click();
    await chip('Bonito').click({ button: 'right' });
    await page.locator('.menu-item', { hasText: 'Quitar carpeta' }).click();
    await page.waitForSelector('.confirm-message');
    check(`${layout}: removing a folder says the mods stay`, /queda en el perfil/.test(await page.locator('.confirm-message').textContent()));
    await page.locator('.modal .btn-primary').click();
    await page.waitForTimeout(600);
    check(`${layout}: the folder is gone and the view goes back to Todo`, (await chip('Bonito').count()) === 0 && (await page.locator('.folder-chip.active .folder-chip-name').textContent()) === 'Todo');
    check(`${layout}: its mods are still in the profile`, (await row('Clumps').count()) === 1 && fs.existsSync(path.join(modsDir, 'Clumps-fabric-26.2-26.2.1.jar')));
    const saved = JSON.parse(fs.readFileSync(path.join(game, '.havihub', 'folders.json'), 'utf8'));
    check(`${layout}: folders are kept in the profile`, saved.folders.length === 1 && saved.folders[0].name === 'Rendimiento', JSON.stringify(saved.folders));

    // ---------------------------------------------------------- orphan dependency
    await menuOn('Sodium Extra', 'Eliminar');
    await page.waitForSelector('.confirm-message');
    check(`${layout}: removing a mod nobody needs asks plainly`, /Se moverán a la papelera/.test(await page.locator('.confirm-message').textContent()));
    await page.locator('.modal .btn-danger').click();
    await page.waitForSelector('.modal-title:has-text("¿Quitar también Fabric API?"), .modal h2:has-text("¿Quitar también Fabric API?")', { timeout: 10000 }).catch(() => {});
    const askText = (await page.locator('.modal').allTextContents()).join(' ');
    check(`${layout}: then it offers to remove the dependency nothing needs now`, /¿Quitar también Fabric API\?/.test(askText) && /Ya ningún otro mod lo necesita/.test(askText), askText.slice(0, 200));
    await page.screenshot({ path: path.join(out, `${layout}-orphan.png`) });
    await page.locator('.modal .btn-primary', { hasText: 'Quitar' }).click();
    await page.waitForTimeout(1000);
    const left = fs.readdirSync(modsDir);
    check(`${layout}: both left the profile`, !left.some((f) => /^sodium-extra|^fabric-api/.test(f)), left.filter((f) => /sodium|fabric/.test(f)).join(','));
    const auto = JSON.parse(fs.readFileSync(path.join(game, '.havihub', 'autodeps.json'), 'utf8'));
    check(`${layout}: the removed dependency is forgotten`, !auto.mods['modrinth:mrfabric'], Object.keys(auto.mods).join(','));
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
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
