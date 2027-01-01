// Adding files the way people do it by hand, in both layouts: moved into the
// profile's folder with the file manager, left in the wrong folder, dropped
// anywhere on the window, a zip of mods, a modpack, a data pack, a profile
// with no loader. Either it works or Havi Hub says what to do.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-addfiles.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const zip = require('../src/main/util/zip.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-addfiles'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-addfiles-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const inst = path.join(data, 'instances', '26.2 Vanilla');
  const game = path.join(inst, 'minecraft');
  const mods = path.join(game, 'mods');
  const down = path.join(work, 'Descargas');
  const make = async (name, entries) => {
    const file = path.join(down, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await zip.writeZip(file, Object.entries(entries).map(([n, v]) => ({ name: n, buffer: Buffer.from(v) })));
    return file;
  };
  const fabric = (id, version = '1') => ({ 'fabric.mod.json': JSON.stringify({ id, name: id, version }) });
  // a profile with no loader
  const bare = path.join(data, 'instances', 'Pelado');
  fs.mkdirSync(path.join(bare, 'minecraft'), { recursive: true });
  fs.writeFileSync(path.join(bare, 'instance.cfg'), '[General]\nConfigVersion=1.3\nInstanceType=OneSix\nname=Pelado\n');
  fs.writeFileSync(path.join(bare, 'mmc-pack.json'), JSON.stringify({ components: [{ uid: 'net.minecraft', version: '1.21.1', important: true }], formatVersion: 1 }));

  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  // (a computer for tests may have no xdg-open; nothing is opened: openPath is replaced below)
  const bin = path.join(work, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'xdg-open'), '#!/bin/sh\n', { mode: 0o755 });
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  let page;
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(12000);
    const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
    await app.evaluate(({ BrowserWindow, shell }) => {
      BrowserWindow.getAllWindows()[0].unmaximize();
      globalThis.opened = [];
      shell.openPath = async (p) => (globalThis.opened.push(p), globalThis.openAnswer || '');
    });
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');

    const ROW = MR ? '.mr-tr:not(.mr-th)' : '.ctable-row';
    const row = (name) => page.locator(ROW, { hasText: name });
    const shot = (name) => page.screenshot({ path: path.join(out, `${layout}-${name}.png`) });
    const cdp = await page.context().newCDPSession(page);
    const drag = (type, x, y, files) => cdp.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 1 } });
    const drop = async (files, x = 700, y = 450) => {
      await drag('dragEnter', x, y, files);
      await drag('dragOver', x, y, files);
      await page.waitForTimeout(80);
      await drag('drop', x, y, files);
    };
    const toast = async (re) => {
      const t = page.locator('.toast', { hasText: re }).first();
      return t.waitFor({ timeout: 6000 }).then(() => t, () => null);
    };
    const said = async () => (await page.locator('.toast').allTextContents()).join(' | ').slice(0, 300);
    const clear = async () => {
      for (let i = 0; i < 8 && (await page.locator('.toast').count()); i++) await page.locator('.toast button[aria-label="Cerrar"]').first().click().catch(() => {});
    };
    const appears = (l) => l.first().waitFor({ timeout: 6000 }).then(() => true, () => false);
    const goes = (l) => l.first().waitFor({ state: 'detached', timeout: 6000 }).then(() => true, () => false);
    const until = async (fn) => {
      for (let i = 0; i < 60; i++) {
        if (await fn()) return true;
        await page.waitForTimeout(100);
      }
      return false;
    };
    const has = (...p) => fs.existsSync(path.join(...p));

    const externo = await make('externo.jar', fabric('externo'));
    const pack = await make('Mi pack.zip', { 'manifest.json': JSON.stringify({ manifestType: 'minecraftModpack', manifestVersion: 1, name: 'Mi pack', version: '1', minecraft: { version: '1.21.1', modLoaders: [] }, files: [], overrides: 'overrides' }) });

    // ------------------------------------------------ where there is no profile
    await drag('dragEnter', 700, 450, [externo]);
    await drag('dragOver', 700, 450, [externo]);
    check(`${layout}: over the library it says where mods go`, /abre primero un perfil/.test((await page.locator('.drop-overlay').textContent().catch(() => '')) || ''));
    await drag('drop', 700, 450, [externo]);
    check(`${layout}: a mod dropped there says so too`, Boolean(await toast('Abre el perfil donde los quieres')), await said());
    await clear();
    await drop([pack]);
    const ask = page.locator('.modal', { hasText: '¿Importar este modpack?' });
    check(`${layout}: a modpack dropped there is offered to import`, (await appears(ask)) && /Mi pack/.test(await ask.textContent()));
    await shot('pack');
    await ask.locator('button', { hasText: 'Cancelar' }).click();
    await goes(ask);

    // ------------------------------------------------ in the profile, by hand
    if (MR) await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
    else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
    }
    await page.waitForSelector(ROW);
    await page.waitForTimeout(600);
    fs.copyFileSync(externo, path.join(mods, 'externo.jar'));
    check(`${layout}: a mod copied in with the file manager shows by itself`, await appears(row('externo')));
    fs.rmSync(path.join(mods, 'externo.jar'));
    check(`${layout}: and goes when it is deleted there`, await goes(row('externo')));

    fs.copyFileSync(externo, path.join(game, 'externo.jar'));
    fs.mkdirSync(path.join(inst, 'mods'));
    fs.copyFileSync(await make('perdido.jar', fabric('perdido')), path.join(inst, 'mods', 'perdido.jar'));
    fs.writeFileSync(path.join(inst, 'x.jar'), 'x');
    const notice = page.locator('.content-notice');
    check(`${layout}: mods left in the wrong folder are noticed`, (await appears(notice)) && (await until(async () => /2 mods no están en la carpeta mods/.test(await notice.first().textContent()))), await notice.first().textContent().catch(() => '-'));
    for (const w of [1200, 950, 820]) {
      await size(w, 760);
      await page.waitForTimeout(300);
      const fits = await notice.first().evaluate((e) => {
        const b = e.getBoundingClientRect();
        return [...e.children].every((c) => c.getBoundingClientRect().right <= b.right + 1 && c.getBoundingClientRect().left >= b.left - 1) && b.right <= window.innerWidth + 1;
      });
      check(`${layout}: the notice fits at ${w}px`, fits);
      await shot(`notice-${w}`);
    }
    await size(1440);
    await page.waitForTimeout(300);
    await shot('notice');
    check(`${layout}: nothing moved yet`, has(game, 'externo.jar') && !has(mods, 'externo.jar'));
    await notice.locator('button', { hasText: 'Mover a mods' }).click();
    check(`${layout}: one button moves them`, (await until(() => has(mods, 'externo.jar') && has(mods, 'perdido.jar') && !has(game, 'externo.jar'))) && (await appears(row('perdido'))) && (await goes(notice)));
    await clear();

    // ------------------------------------------------ dropped
    const header = MR ? '.mr-inst-head' : '.inst-header';
    const hb = await page.locator(header).boundingBox();
    const at = [hb.x + hb.width / 2, hb.y + 20];
    await drop([await make('uno (1).jar', fabric('uno')), await make('Texturas.zip', { 'pack.mcmeta': '{"pack":{"pack_format":5,"description":"x"}}', 'assets/a/b': 'x' }), await make('BSL.zip', { 'shaders/a.fsh': 'x' })], ...at);
    check(`${layout}: dropped on the header, each goes to its folder`, await until(() => has(mods, 'uno (1).jar') && has(game, 'resourcepacks', 'Texturas.zip') && has(game, 'shaderpacks', 'BSL.zip')));
    check(`${layout}: and it says where`, Boolean(await toast(/Agregado en Resource Packs: Texturas\.zip/)), await said());
    check(`${layout}: the mod is in the list`, await appears(row('uno')));
    await shot('dropped');
    await clear();

    fs.writeFileSync(path.join(down, 'x.jar.part'), 'abc');
    await drop([await make('tres.jar', fabric('tres')), path.join(down, 'x.jar.part')]);
    check(`${layout}: what was left out is said`, Boolean(await toast(/x\.jar\.part no sirve aquí/)) && has(mods, 'tres.jar'), await said());
    await clear();

    await drop([await make('solo-forge.jar', { 'META-INF/mods.toml': '[[mods]]\nmodId="soloforge"\nversion="1"\n' })]);
    const wrong = await toast(/es para Forge y este perfil usa Fabric/);
    check(`${layout}: a mod for another loader is said`, Boolean(wrong), await said());
    if (wrong) await wrong.locator('.toast-action').click();
    // (the test's computer has no trash: then it asks)
    const forever = page.locator('.modal button', { hasText: 'Eliminar para siempre' });
    await until(async () => !has(mods, 'solo-forge.jar') || (await forever.count()));
    if (await forever.count()) await forever.click();
    check(`${layout}: and its button takes it out`, await until(() => !has(mods, 'solo-forge.jar')));
    await clear();

    await drop([await make('uno-2.jar', fabric('uno', '2'))]);
    const twice = await toast(/Con dos copias/);
    check(`${layout}: the same mod twice is said`, Boolean(twice), await said());
    if (twice) await twice.locator('.toast-action').click();
    check(`${layout}: and its button turns the other one off`, await until(() => has(mods, 'uno (1).jar.disabled')));
    await clear();

    const inner = fs.readFileSync(await make('cinco.jar', fabric('cinco')));
    await drop([await make('mis mods.zip', { 'cinco.jar': inner, 'seis.jar': fs.readFileSync(await make('seis.jar', fabric('seis'))) })]);
    const take = page.locator('.modal', { hasText: '¿Agregar los 2 mods que trae mis mods.zip?' });
    check(`${layout}: a zip of mods is offered to take them out`, await appears(take));
    await shot('zip');
    await take.locator('button', { hasText: 'Agregar' }).last().click();
    check(`${layout}: and they go in`, await until(() => has(mods, 'cinco.jar') && has(mods, 'seis.jar') && !has(mods, 'mis mods.zip')));
    await clear();

    await drop([await make('dp.zip', { 'pack.mcmeta': '{"pack":{"pack_format":5,"description":"x"}}', 'data/a/b.json': '{}' })]);
    const worldAsk = page.locator('.modal', { hasText: '¿En qué mundo va dp.zip?' });
    check(`${layout}: a data pack asks for the world`, await appears(worldAsk));
    await shot('world');
    await worldAsk.locator('button', { hasText: 'Agregar' }).click();
    check(`${layout}: and goes in it`, await until(() => fs.readdirSync(path.join(game, 'saves')).some((w) => has(game, 'saves', w, 'datapacks', 'dp.zip'))));
    await clear();

    // the place for them doesn't stay on the screen
    await drag('dragEnter', 700, 450, [externo]);
    await drag('dragOver', 700, 450, [externo]);
    check(`${layout}: the page shows where to drop`, await appears(page.locator('.drop-overlay')));
    await shot('overlay');
    await drag('dragOver', at[0], 60, [externo]);
    await drag('dragCancel', at[0], 60, [externo]);
    check(`${layout}: and stops when the drag goes away`, await goes(page.locator('.drop-overlay')));

    // a link (Linux): said, and changed for the file
    if (process.platform === 'linux') {
      const real = await make('real.jar', fabric('enlazado'));
      fs.symlinkSync(real, path.join(mods, 'enlace.jar'));
      const tag = row('enlace').locator('.dep-tag.problem');
      const sandboxed = await appears(tag);
      check(`${layout}: a link says it doesn't load`, sandboxed);
      await shot('link');
      if (sandboxed) {
        await tag.click();
        await page.locator('.modal button', { hasText: 'Copiar' }).click();
        check(`${layout}: and is changed for the real file`, (await until(() => fs.lstatSync(path.join(mods, 'enlace.jar')).isFile())) && fs.existsSync(real));
      }
      await clear();
    }

    // the folder's button, and one that can't be opened
    const folderBtn = page.locator(MR ? '.mr-ct-top [aria-label="Abrir carpeta"]' : '.content-toolbar [aria-label="Abrir carpeta"]');
    await folderBtn.click();
    check(`${layout}: the folder button opens mods`, await until(async () => (await app.evaluate(() => globalThis.opened)).includes(mods)));
    await app.evaluate(() => (globalThis.openAnswer = 'No application is registered'));
    await folderBtn.click();
    check(`${layout}: a folder that can't be opened is said`, Boolean(await toast('No se pudo abrir')), await said());
    await app.evaluate(() => (globalThis.openAnswer = ''));
    await clear();

    // ------------------------------------------------ a profile with no loader
    await page.evaluate(() => localStorage.setItem('havihub.route', JSON.stringify({ page: 'instance', id: 'Pelado', tab: 'content', sub: 'mods' })));
    await page.evaluate(() => (location.hash = '#resume'));
    await page.reload();
    await page.waitForSelector(MR ? '.mr-content' : '.content-tab');
    await page.waitForTimeout(800);
    if (!MR) check(`${layout}: with no loader its first list is one it has`, (await page.locator('.subtab.active, .subtabs .active').first().textContent()).includes('Resource packs'), await page.locator('.subtabs .active').first().textContent().catch(() => '-'));
    await drop([externo]);
    check(`${layout}: a mod there says it needs a loader`, Boolean(await toast(/Este perfil es vanilla/)) && !has(bare, 'minecraft', 'mods', 'externo.jar'), await said());
    await shot('vanilla');
    await page.locator('.toast-action', { hasText: 'Elegir cargador' }).click();
    check(`${layout}: and its button leads to choosing one`, await appears(page.locator('.modal .options-nav-item.active', { hasText: /Versi/ })));
    await page.locator('.modal button', { hasText: 'Cancelar' }).click();
    await clear();
    fs.mkdirSync(path.join(bare, 'minecraft', 'mods'), { recursive: true });
    fs.copyFileSync(externo, path.join(bare, 'minecraft', 'mods', 'externo.jar'));
    check(`${layout}: mods put there by hand are said not to load`, (await appears(notice)) && /no carga mods/.test(await notice.first().textContent()), await notice.first().textContent().catch(() => '-'));
    await shot('vanilla-notice');
    await notice.first().locator('button[aria-label="Cerrar"]').click();
    check(`${layout}: a notice can be closed`, await goes(notice));
    if (MR) await page.locator('.mr-pill', { hasText: 'Data packs' }).click();
    else await page.locator('.subtabs button', { hasText: 'Data packs' }).click();
    check(`${layout}: with no worlds it says the global folder needs a mod`, await appears(page.getByText('Global Packs o Paxi')));
    await shot('global');
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check(`${layout}: ran without errors`, false, e.message.split('\n').slice(0, 3).join(' '));
    if (page) await page.screenshot({ path: path.join(out, `${layout}-fail.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await run('curseforge');
await run('modrinth');
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
