// Someone who doesn't wait, in both layouts: another profile, filter or
// search before the first one answered, double clicks where one is enough,
// clicks beside a dialog, no internet and trying again, the longest names,
// and Ajustes open when Havi Hub wakes up.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-impatient.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-impatient-'));
  const LONG = 'A'.repeat(64);
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // two profiles with a world of the same name
  const A = '1.21.8 PVP';
  const B = '26.2 Vanilla';
  const saves = (id) => path.join(data, 'instances', id, 'minecraft', 'saves');
  fs.cpSync(path.join(saves(B), 'Hardcore'), path.join(saves(A), 'Hardcore'), { recursive: true });
  fs.cpSync(path.join(saves(B), 'Hardcore'), path.join(saves(A), 'Solo en PVP'), { recursive: true });
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(
    path.join(userData, 'config.json'),
    JSON.stringify({ closeToTray: false, importPromptDone: true, tourDone: true, welcomeDone: true, language: 'es', layout, themePreset: MR ? 'modrinth' : 'forge', privacy: { socialAsked: true } }),
  );
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    // (a day of no season: its notice would be over the page)
    env: {
      ...process.env,
      HAVIHUB_USER_DATA: userData,
      HAVIHUB_PRISM_DIR: data,
      HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'),
      HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
      HAVIHUB_TEST_CF_KEY: 'test-key',
      HAVIHUB_FAKE_DATE: '2026-11-15T12:00:00',
    },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => (BrowserWindow.getAllWindows()[0].unmaximize(), BrowserWindow.getAllWindows()[0].setContentSize(1440, 900)));
    // slow[method]: { ms, arg } keeps the answer of the calls that have `arg` that long; calls: what was asked
    await app.evaluate(({ ipcMain }) => {
      const real = ipcMain._invokeHandlers.get('api');
      globalThis.slow = {};
      globalThis.calls = [];
      ipcMain.removeHandler('api');
      ipcMain.handle('api', async (e, method, args) => {
        globalThis.calls.push([method, args]);
        if ((globalThis.down || []).includes(method)) return { ok: false, error: { message: 'No se pudo conectar', code: 'ERROR' } };
        const out = await real(e, method, args);
        const s = globalThis.slow[method];
        if (s && JSON.stringify(args).includes(s.arg)) await new Promise((r) => setTimeout(r, s.ms));
        return out;
      });
    });
    const slow = (o) => app.evaluate((_, o) => (globalThis.slow = o), o);
    const asked = (method) => app.evaluate((_, m) => globalThis.calls.filter((c) => c[0] === m).length, method);
    // the page starts on a route of its own, as when it wakes up from the tray
    const open = async (route, sel) => {
      await page.evaluate((r) => localStorage.setItem('havihub.route', JSON.stringify(r)), route);
      // (loaded so often, now and then its script doesn't arrive: once more)
      for (let tries = 0; tries < 3; tries++) {
        await page.goto('about:blank');
        await page.goto('havihub://app/index.html#resume');
        if (await page.waitForSelector('#root > *', { state: 'attached', timeout: 4000 }).catch(() => null)) break;
        console.log(`(not drawn: ${JSON.stringify(await page.evaluate(() => [document.readyState, performance.getEntriesByType('resource').map((r) => [r.name.split('/').pop(), r.responseStatus, r.decodedBodySize])]))})`);
      }
      await page.waitForSelector(sel);
      await wait(400);
    };
    const call = async (method, ...args) => {
      const r = await page.evaluate(([m, a]) => window.havihub.call(m, ...a), [method, args]);
      if (!r.ok) throw new Error(`${method}: ${r.error.message}`);
      return r.value;
    };
    const press = async (loc, gap) => {
      const b = await loc.boundingBox();
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(x, y);
      for (const clickCount of [1, 2]) {
        await page.mouse.down({ clickCount });
        await page.mouse.up({ clickCount });
        if (clickCount === 1) await wait(gap);
      }
      await wait(350);
    };
    const steps = {
      async profiles() {
        const tab = MR ? { tab: 'worlds' } : { tab: 'content', sub: 'worlds' };
        await open({ page: 'instance', id: B, ...tab }, '.world-row');
        const names = () => page.locator('.world-row .world-folder').allInnerTexts();
        const own = (await names()).sort().join();
        const ms = 3000;
        await slow({ 'worlds.list': { ms, arg: A }, 'servers.list': { ms, arg: A }, 'instances.counts': { ms, arg: A } });
        // the other profile, and back before its worlds are listed
        if (MR) await page.locator('.mr-quick[aria-label="[1.21.8] PVP"]').click();
        else {
          await page.locator('.top-tab', { hasText: 'Mis perfiles' }).click();
          await page
            .locator('.group-card', { hasText: 'PVP' })
            .or(page.locator('.inst-card', { hasText: '[1.21.8] PVP' }))
            .first()
            .click();
          if (!(await page.locator('.inst-header').count())) await page.locator('.inst-card', { hasText: '[1.21.8] PVP' }).click();
        }
        await page.locator('h1', { hasText: 'PVP' }).waitFor();
        while (!(await page.locator('h1', { hasText: 'Vanilla' }).count())) {
          await page.keyboard.press('Alt+ArrowLeft');
          await wait(60);
        }
        await wait(ms + 700);
        const seen = await names();
        check(`${layout}: a profile shows its own worlds, not those of the one before`, seen.sort().join() === own, seen.join());
        await slow({});
        // and what is asked to be deleted is only what is on screen
        const refused = await page.evaluate(
          async ([id, other]) => {
            const w = (await window.havihub.call('worlds.list', other)).value.find((x) => x.folder === 'Hardcore');
            return window.havihub.call('worlds.remove', id, 'Hardcore', { path: w.path });
          },
          [B, A],
        );
        check(`${layout}: another profile's world with the same name stays`, refused.ok === false && fs.existsSync(path.join(saves(B), 'Hardcore')), JSON.stringify(refused));
      },
      async settings() {
        if (!MR) return;
        const wake = () => open({ page: 'settings', section: 'launcher' }, '.settings');
        const gone = () =>
          wait(300)
            .then(() => page.locator('.settings').count())
            .then((n) => n === 0);
        await wake();
        await page.locator('.mr-settings-close').click();
        check(`${layout}: Ajustes closes with its X after waking up`, await gone());
        await wake();
        await page.keyboard.press('Escape');
        check(`${layout}: and with Escape`, await gone());
        await wake();
        await page.mouse.click(5, 450);
        check(`${layout}: and with a click beside it`, await gone());
        await page.waitForSelector('.mr-nav-spacer', { state: 'attached' });
        await press(page.locator('.mr-navbar [data-tour=settings]'), 140);
        check(`${layout}: a double click on Ajustes opens it`, (await page.locator('.settings').count()) === 1);
        await page.keyboard.press('Escape');
        await open({ page: 'instance', id: A }, '.mr-tabs, .mr-tab');
        const before = await page.locator('.mr-viewport').innerText();
        await page.locator('.mr-navbar [data-tour=settings]').click();
        await page.waitForSelector('.settings');
        check(`${layout}: the profile stays as it was under Ajustes`, (await page.locator('.mr-viewport').innerText()) === before);
      },
      async versions() {
        await open({ page: 'project', source: 'modrinth', id: 'AANobbMI' }, '.project-head');
        await page.locator('.tab, .mr-tab', { hasText: 'Versiones' }).first().click();
        const choose = async (v) => {
          await page.locator('.version-filters .select').first().click();
          await page.locator('.select-menu .menu-item', { hasText: new RegExp(`^${v.replaceAll('.', '\\.')}$`) }).click();
        };
        await page.waitForSelector('.version-item');
        await slow({ 'platforms.versions': { ms: 1500, arg: '1.21.1' } });
        await choose('1.21.1');
        await choose('26.2');
        await wait(2500);
        await slow({});
        const rows = await page.locator('.version-item small').allInnerTexts();
        check(`${layout}: the versions are those of the filter shown`, rows.length > 0 && rows.every((r) => r.includes('26.2')), rows.join(' | ').slice(0, 200));
      },
      async back() {
        const box = page.locator('.browse-filters input, .ac-search input, .mr-search input').first();
        const row = page.locator('.proj-row, .ac-row, .mr-result');
        for (const where of [{}, { instanceId: B }]) {
          const at = `${layout}${where.instanceId ? ' (in a profile)' : ''}`;
          await open({ page: 'browse', type: 'mod', ...where }, '.proj-row, .ac-row, .mr-result');
          // the order too
          await page.locator('.browse-filters .select, .ac-sort, .mr-combo').first().click();
          await page.locator('.menu-item', { hasText: 'Más nuevos' }).click();
          await box.pressSequentially('jei', { delay: 120 });
          await wait(1300);
          const n = await row.count();
          await row.first().click();
          await page.waitForSelector('.project-head');
          await page.locator('.back-link').click();
          await row.first().waitFor();
          await wait(800);
          check(`${at}: "Volver" finds the search as it was`, (await box.inputValue()) === 'jei' && (await row.count()) === n, `${await box.inputValue()} ${n} → ${await row.count()}`);
          check(`${at}: and its order`, (await page.locator('.browse-filters .select, .ac-sort, .mr-combo').first().innerText()).includes('Más nuevos'));
          // letters typed after a stop, or while it is kept, stay too
          await box.press('End');
          await box.pressSequentially(' x', { delay: 430 });
          await wait(900);
          check(`${at}: what is typed after it stays`, (await box.inputValue()) === 'jei x', await box.inputValue());
        }
      },
      async doubles() {
        const tab = MR ? { tab: 'worlds' } : { tab: 'content', sub: 'worlds' };
        await open({ page: 'instance', id: B, ...tab }, '.world-row');
        const n = await page.locator('.world-row').count();
        const before = await asked('instances.launch');
        for (let i = 0; i < n; i++) {
          for (const gap of [40, 140, 250]) {
            await press(page.locator('.world-row').nth(i).locator('.icon-btn').last(), gap);
            await page.keyboard.press('Escape');
            await page.keyboard.press('Escape');
          }
        }
        check(`${layout}: a double click on a world's ⋮ doesn't start the game`, (await asked('instances.launch')) === before);
        await press(page.locator('.world-row .world-points').first(), 140);
        check(`${layout}: a double click on its points shows them`, (await page.locator('.wp-dialog').count()) === 1);
        await page.keyboard.press('Escape');
        await open({ page: 'browse', type: 'mod' }, '.proj-row, .mr-result');
        const install = page
          .locator('.proj-row .btn-primary, .mr-result button')
          .filter({ hasText: /Instalar/ })
          .first();
        await press(install, 140);
        check(`${layout}: a double click on Instalar… leaves its dialog open`, (await page.locator('.modal').count()) === 1);
        await page.mouse.click(5, 450);
        await wait(300);
        check(`${layout}: and one click beside it closes it`, (await page.locator('.modal').count()) === 0);
      },
    };
    Object.assign(steps, {
      async skins() {
        await open({ page: 'skins' }, '.skin-card img');
        const file = path.join(work, 'nueva.png');
        fs.copyFileSync(path.join(data, 'skins/verde slim.png'), file);
        await page.setInputFiles('.skin-grid input[type=file]', file);
        await page.locator('.skin-card.selected[title=nueva]').waitFor();
        await wait(500);
        const arms = () => page.locator('.skin-model-label').innerText();
        check(`${layout}: a skin with slim arms is shown with them`, /slim|delgad/i.test(await arms()), await arms());
        await page.locator('.skin-card[title=nueva]').click({ button: 'right' });
        await page.locator('.menu-item', { hasText: 'clásicos' }).click();
        await wait(500);
        check(`${layout}: and changed from its menu, with the others`, /cl[aá]sic/i.test(await arms()), await arms());
      },
      async typed() {
        const menu = async (item) => {
          await page.locator('.kebab, .mr-inst-actions .quiet').first().click();
          await page.locator('.menu-item', { hasText: item }).click();
          await page.waitForSelector('.modal');
        };
        await call('instances.rename', 'The Fog', LONG);
        await open({ page: 'instance', id: 'The Fog' }, '.kebab, .mr-inst-actions');
        await menu('Duplicar');
        const name = await page.locator('.modal input').first().inputValue();
        check(`${layout}: a copy of a long name has another one`, name !== LONG && name.length <= 64, name);
        for (const item of ['Duplicar', 'Compartir perfil']) {
          if (!(await page.locator('.modal').count())) await menu(item);
          await page.mouse.click(8, 450);
          await wait(300);
          check(`${layout}: ${item}: a click beside it doesn't close it`, (await page.locator('.modal').count()) === 1);
          await page.keyboard.press('Escape');
          await wait(300);
        }
        await open({ page: 'library' }, '.inst-card, .mr-inst');
        if (!MR) {
          await page.locator('.xsearch-btn').click();
          await page.locator('.xsearch input').fill('cave dread ');
          await wait(400);
          check(`${layout}: a space at the end of a search still finds`, (await page.locator('.inst-card').count()) === 1);
        }
        // a server turned on and not written
        await open({ page: 'instance', id: B }, '.kebab, .mr-inst-actions');
        await menu('Opciones del perfil');
        await page.locator('.options-nav-item', { hasText: 'Avanzado' }).click();
        await page.locator('.options-content .toggle').first().click();
        await page.locator('.options-nav-item').first().click();
        await page.locator('.modal-foot .btn-primary').click();
        await wait(500);
        check(`${layout}: a server turned on with no address is asked for`, (await page.locator('.modal .field-error').allInnerTexts()).join() === 'Escribe la dirección del servidor.');
        await page.locator('.options-content .override-body input').first().fill('mc.example.org');
        await page.locator('.modal-foot .btn-primary').click();
        await page.locator('.modal').waitFor({ state: 'detached' });
        check(`${layout}: and saved once it is written`, (await call('instances.getSettings', B)).JoinServerOnLaunchAddress === 'mc.example.org');
      },
      async offline() {
        const none = (method) => app.evaluate((_, m) => (globalThis.down = m), method);
        const retry = page.locator('.empty .btn, .mr-empty .mr-btn, .banner .btn').filter({ hasText: 'Reintentar' });
        await none(['platforms.search', 'platforms.project', 'platforms.discover', 'meta.minecraft']);
        for (const [route, found] of [
          [{ page: 'browse', type: 'shader' }, '.proj-row, .mr-result'],
          [{ page: 'browse', type: 'resourcepack', instanceId: B }, '.ac-row, .mr-result'],
          [{ page: 'discover' }, '.carousel, .mr-card, .load-more'],
          [{ page: 'project', source: 'modrinth', id: 'AANobbMI' }, '.project-head'],
        ]) {
          await none(['platforms.search', 'platforms.project', 'platforms.discover', 'meta.minecraft']);
          await open(route, '.empty, .mr-empty');
          await retry.first().waitFor();
          const said = await page.locator('.empty, .mr-empty').first().innerText();
          await none([]);
          await retry.first().click();
          await page.locator(found).first().waitFor();
          check(`${layout}: no internet, ${route.page}${route.instanceId ? ' in a profile' : ''}: said and asked again`, !/filtros/.test(said), said.replace(/\s+/g, ' ').slice(0, 90));
        }
        await none(['meta.minecraft']);
        await open({ page: 'library' }, '.inst-card, .mr-inst');
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('havihub:create-instance')));
        await page.waitForSelector('.modal .version-list .btn');
        await none([]);
        await page.locator('.modal .version-list .btn').click();
        await page.waitForSelector('.modal .version-row');
        check(`${layout}: Crear perfil asks for its versions again`, (await page.locator('.modal .form-error, .modal .empty').count()) === 0);
      },
      async names() {
        // the longest names, in the smallest window and at the usual widths
        const size = (w) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, w < 900 ? 528 : 900), w);
        // what goes out of its box, and pages that scroll sideways
        const out = (inner, box) =>
          page.evaluate(
            ([inner, box]) => {
              const bad = [];
              for (const e of document.querySelectorAll(inner)) {
                const r = e.getBoundingClientRect();
                const b = e.closest(box).getBoundingClientRect();
                if (r.width && (r.right > b.right + 1 || r.left < b.left - 1)) bad.push(`${e.className || e.tagName} ${Math.round(r.right)} > ${Math.round(b.right)}`);
              }
              for (const e of document.querySelectorAll('.page, .mr-viewport, .modal, .modal-body')) if (e.scrollWidth > e.clientWidth + 1) bad.push(`${e.className} ${e.scrollWidth} > ${e.clientWidth}`);
              return bad;
            },
            [inner, box],
          );
        for (const w of [1440, 1200, 1050, 950, 832]) {
          await size(w);
          await open({ page: 'project', source: 'modrinth', id: 'AANobbMI', instanceId: 'The Fog' }, '.project-actions .btn-lg');
          let bad = await out('.project-actions > *, .project-titles h1', '.project-head');
          if (MR) {
            await open({ page: 'browse', type: 'mod', instanceId: 'The Fog' }, '.mr-install-text');
            bad = bad.concat(await out('.mr-install-head > *', '.mr-install-head'));
          } else {
            await call('app.updateConfig', { libraryView: 'list' });
            await open({ page: 'library' }, '.inst-row');
            bad = bad.concat(await out('.inst-row > *', '.inst-row'));
            if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `list-${w}.png`) });
            await call('app.updateConfig', { libraryView: 'grid' });
          }
          await open({ page: 'instance', id: 'The Fog' }, '.kebab, .mr-inst-actions');
          await page.locator('.kebab, .mr-inst-actions .quiet').first().click();
          await page.locator('.menu-item', { hasText: 'Eliminar perfil' }).click();
          await page.waitForSelector('.modal .confirm-message');
          bad = bad.concat(await out('.confirm-message', '.modal'));
          await page.keyboard.press('Escape');
          check(`${layout} @${w}: a name of 64 letters stays inside`, !bad.length, bad.join(' | '));
        }
        await size(1440);
      },
    });
    for (const [name, step] of Object.entries(steps)) {
      if (only.length && !only.includes(name)) continue;
      await step().catch(async (e) => {
        check(`${layout}: ${name}`, false, e.message.split('\n').slice(0, 6).join(' '));
        if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `impatient-${layout}-${name}.png`) });
      });
    }
    check(`${layout}: no errors in the page`, errors.length === 0, errors.join(' | ').slice(0, 400));
  } finally {
    await Promise.race([app.close().catch(() => {}), wait(6000)]);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
