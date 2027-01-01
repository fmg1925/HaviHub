// Havi Hub without a mouse, and what a click by mistake must not do, in both
// layouts: dialogs keep the keyboard and give it back, Escape closes one thing
// at a time, a button inside a card is that button's, every control has a
// name, stopping a game is asked, and what is changed in Ajustes can be undone.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-keyboard.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-keyboard'));
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ID = '26.2 Vanilla';

for (const LAYOUT of ['curseforge', 'modrinth']) {
  const MR = LAYOUT === 'modrinth';
  const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${LAYOUT}: ${name}${extra ? '  ' + extra : ''}`);
    if (!ok) failed++;
  };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-keyboard-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData, { recursive: true });
  const PALETTE = { accent: '#12ab34' };
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, language: 'es', layout: LAYOUT, themePreset: MR ? 'modrinth' : 'forge', palette: PALETTE, seasons: { halloween: false, christmas: false, newyear: false } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  // stands in front of the app's own handler: rules = { method: { delay } | { value } }
  const intercept = (rules) =>
    app.evaluate(({ ipcMain }, rules) => {
      if (!globalThis.__real) {
        globalThis.__real = ipcMain._invokeHandlers.get('api');
        globalThis.__log = [];
        ipcMain._invokeHandlers.set('api', async (ev, method, args) => {
          globalThis.__log.push(method);
          const r = globalThis.__rules[method];
          if (r && r.delay) await new Promise((k) => setTimeout(k, r.delay));
          return r && 'value' in r ? { ok: true, value: r.value } : globalThis.__real(ev, method, args);
        });
      }
      globalThis.__rules = rules;
    }, rules);
  const asked = async (method) => (await app.evaluate(() => globalThis.__log)).filter((m) => m === method).length;
  let page;
  const at = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      return { text: (a.innerText || '').trim().slice(0, 40), cls: String(a.className), inModal: Boolean(a.closest('.modal')) };
    });
  try {
    page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    const broken = [];
    page.on('pageerror', (e) => broken.push(e.message));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    const card = MR ? '.mr-inst' : '.inst-card';
    await page.waitForSelector(MR ? card : '.inst-card, .group-card', { timeout: 30000 });
    await intercept({});
    await sleep(800);

    // ---- a dialog has the keyboard while it is open
    const openCreate = page.locator('button', { hasText: 'Crear perfil' }).first();
    await openCreate.focus();
    await page.keyboard.press('Enter');
    const modal = page.locator('.modal');
    await modal.waitFor();
    await sleep(200);
    check('the dialog says its name', (await modal.evaluate((m) => (document.getElementById(m.getAttribute('aria-labelledby')) || {}).innerText)) === 'Crear perfil');
    await modal.locator('input').first().fill('Con nombre');
    const search = modal.locator('.search input').first();
    await search.fill('1.20');
    await search.press('Escape');
    await sleep(200);
    check('Escape in the search clears it, and the dialog stays with what was written', (await modal.count()) === 1 && (await search.inputValue()) === '' && (await modal.locator('input').first().inputValue()) === 'Con nombre');
    await modal.locator('button.select').first().click();
    await page.waitForSelector('.popover');
    await page.keyboard.press('Escape');
    await sleep(200);
    check('Escape closes an open list, not the dialog', (await page.locator('.popover').count()) === 0 && (await modal.count()) === 1);
    await page.mouse.click(5, 450);
    await sleep(200);
    check('a click beside it does not close it', (await modal.count()) === 1);
    let outside = 0;
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
      if (!(await at()).inModal) outside++;
    }
    check('Tab stays inside', outside === 0, `${outside} of 25 outside`);
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'detached' });
    await sleep(200);
    check('closed, the keyboard is back on what opened it', (await at()).text === 'Crear perfil', JSON.stringify(await at()));

    // ---- a card, and the button inside it
    await intercept({ 'instances.launch': { value: { already: true } }, 'security.check': { value: null } });
    const first = page.locator(card).first();
    const play = first.locator(MR ? '.mr-inst-play' : '.card-play');
    await play.focus();
    await page.keyboard.press('Enter');
    await sleep(800);
    const header = MR ? '.mr-inst-head' : '.inst-header';
    check('Enter on a card\'s "Jugar" plays, and opens no page', (await asked('instances.launch')) === 1 && (await page.locator(header).count()) === 0);
    check('a game that was open already leaves no "Iniciando…" behind', !(await play.innerText()).includes('Iniciando') && (await play.locator('.spinner').count()) === 0);
    if (!MR) {
      // it is in a group there
      await page.locator('.group-card', { hasText: 'Vanilla' }).locator('.card-open').first().focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.group-card', { state: 'detached' });
    }
    await page.locator(card, { hasText: '[26.2] Vanilla' }).locator('.card-open').first().focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector(header);
    check('Enter on the card opens its page', true);

    // ---- "Jugar" says so at once, and is taken once
    await intercept({ 'instances.launch': { value: { pid: 1 } }, 'security.check': { delay: 2500, value: null } });
    const before = await asked('instances.launch');
    const main = page.locator(MR ? '.mr-play-group button' : '.play-btn').first();
    await main.click();
    await sleep(400);
    check('"Jugar" says "Iniciando…" while the mods are checked', (await main.innerText()).includes('Iniciando'));
    await main.click();
    await sleep(3500);
    check('pressed twice, it starts once', (await asked('instances.launch')) === before + 1);

    // ---- stopping a game is asked, and Enter doesn't do it
    await intercept({ 'instances.stop': { value: true } });
    const running = (on) =>
      app.evaluate((_, [id, on]) => {
        process.emit('havihub-test-emit', 'instance:running', on ? { id, running: true, preparing: false } : { id, running: false, code: 0 });
      }, [ID, on]);
    await running(true);
    await sleep(400);
    await main.click();
    await modal.waitFor();
    check('"Detener" asks first, with the careful answer ready', (await modal.innerText()).includes('¿Detener el juego?') && (await at()).text === 'Cancelar', JSON.stringify(await at()));
    await page.keyboard.press('Enter');
    await modal.waitFor({ state: 'detached' });
    check('Enter leaves the game alone', (await asked('instances.stop')) === 0);
    await sleep(300);
    await main.click();
    await modal.locator('.btn-danger').click();
    await sleep(300);
    check('"Detener" there stops it', (await asked('instances.stop')) === 1);
    await running(false);

    // ---- every control of Ajustes has a name
    await page.locator('[aria-label="Ajustes"]').first().click();
    await page.waitForSelector('.settings-item');
    const cdp = await page.context().newCDPSession(page);
    const ROLES = ['switch', 'button', 'slider', 'textbox', 'checkbox', 'combobox', 'radio'];
    const nameless = [];
    let switches = 0;
    const sections = await page.locator('.settings-item').count();
    for (let i = 0; i < sections; i++) {
      const item = page.locator('.settings-item').nth(i);
      const label = (await item.innerText()).trim();
      await item.click();
      await sleep(350);
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      for (const n of nodes) {
        if (n.ignored || !n.role || !ROLES.includes(n.role.value)) continue;
        if (n.role.value === 'switch') switches++;
        if (!(n.name && String(n.name.value).trim())) nameless.push(`${label}: ${n.role.value}`);
      }
    }
    check('every control of Ajustes has a name', switches > 20 && nameless.length === 0, `${switches} switches${nameless.length ? `; without: ${[...new Set(nameless)].join(', ')}` : ''}`);

    // ---- what is off can't be reached
    await page.locator('.settings-item', { hasText: 'Minecraft' }).first().click();
    await sleep(300);
    check('a block that is off is out of the keyboard\'s way', (await page.locator('.disabled-block').count()) > 0 && (await page.evaluate(() => [...document.querySelectorAll('.disabled-block')].every((b) => b.inert))));

    // ---- a folder changed and put back; the Microsoft app's ID
    const settings = () => page.evaluate(() => window.havihub.call('prism.getSettings').then((r) => r.value));
    await page.locator('.settings-item', { hasText: 'Avanzado' }).first().click();
    const experts = page.locator('.experts > summary');
    await experts.focus();
    await page.keyboard.press('Enter');
    const folder = page.locator('.field', { hasText: 'Mods compartidos' }).locator('input');
    await folder.waitFor();
    check('"Para expertos" opens with Enter', await folder.isVisible());
    const usual = await folder.inputValue();
    await folder.fill('otra-carpeta');
    await folder.press('Enter');
    await sleep(500);
    const other = (await settings()).CentralModsDir;
    await folder.fill(usual);
    await folder.press('Enter');
    await sleep(500);
    check('a folder can be changed and put back in the same visit', other === 'otra-carpeta' && (await settings()).CentralModsDir === usual, `${usual} → ${other} → ${(await settings()).CentralModsDir}`);
    const id = page.locator('input[placeholder^="00000000"]');
    await id.fill('12345678-1234-1234-1234-123456789abc');
    check('the ID of a Microsoft app can be typed', (await id.inputValue()) === '12345678-1234-1234-1234-123456789abc');

    // ---- another theme, and back to the person's own colours
    const palette = () => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).palette;
    await page.locator('.settings-item', { hasText: 'Temas' }).first().click();
    await page.locator('.preset:not(.active)').last().click();
    const undo = page.locator('.toast', { hasText: 'Se quitaron tus colores.' }).locator('button', { hasText: 'Deshacer' });
    await undo.waitFor();
    await sleep(500);
    const gone = palette();
    await undo.click();
    await sleep(900);
    check('another theme takes the person\'s colours, and "Deshacer" brings them back', Object.keys(gone).length === 0 && palette().accent === PALETTE.accent, JSON.stringify([gone, palette()]));

    if (MR) {
      // the smallest window: the whole bar on the left fits
      await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.setSize(...w.getMinimumSize());
      });
      await sleep(600);
      const r = await page.evaluate(() => ({ bottom: document.querySelector('.mr-account').getBoundingClientRect().bottom, h: innerHeight }));
      check('in the smallest window the account is in sight', r.bottom <= r.h, JSON.stringify(r));
    }
    check('no error in the page', broken.length === 0, broken.join(' | '));
  } catch (e) {
    check(e.message.split('\n')[0], false);
    await page.screenshot({ path: path.join(out, `${LAYOUT}-failure.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} checks failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
