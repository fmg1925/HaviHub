// Updating mods, in both layouts and in Spanish and English:
//   A: the first time, it asks whether to open the "Actualizar proyectos" window
//   B: the window: changes closed until opened, nothing sticks out of it, also
//      in the smallest window
//   C: changed in Ajustes to update straight away: Update installs with no window
//   D: (CurseForge layout) Acción sorts the last updated first and the ones to
//      update last, and the other way round when clicked again
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-updates.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-updates'));
fs.mkdirSync(out, { recursive: true });
const EN = (await import(path.join(root, 'src/renderer/lib/i18n-en.js'))).default;

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

// every element of the dialog inside it (the scrolled list aside)
async function overflow(page) {
  return page.locator('.modal').last().evaluate((m) => {
    const box = m.getBoundingClientRect();
    const bad = [];
    for (const el of m.querySelectorAll('.modal-head *, .modal-foot *, .up-head > *, .up-row > *')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      if (r.left < box.left - 0.5 || r.right > box.right + 0.5) bad.push(`${el.className || el.tagName} ${Math.round(r.left)}-${Math.round(r.right)} (${Math.round(box.left)}-${Math.round(box.right)})`);
    }
    // the footer's buttons keep the footer's padding
    const foot = m.querySelector('.modal-foot');
    if (foot) {
      const cs = getComputedStyle(foot);
      const f = foot.getBoundingClientRect();
      for (const el of foot.querySelectorAll(':scope > *')) {
        const r = el.getBoundingClientRect();
        if (r.left < f.left + parseFloat(cs.paddingLeft) - 1 || r.right > f.right - parseFloat(cs.paddingRight) + 1) bad.push(`foot: ${el.className}`);
      }
    }
    return bad;
  });
}

for (const layout of ['curseforge', 'modrinth']) {
  for (const lang of ['es', 'en']) {
    const L = (s) => (lang === 'en' ? EN[s] || s : s);
    const tag = `${layout}-${lang}`;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-upd-'));
    const data = path.join(work, 'PrismLauncher');
    execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
    const userData = path.join(work, 'userdata');
    fs.mkdirSync(userData, { recursive: true });
    const cfgFile = path.join(userData, 'config.json');
    fs.writeFileSync(cfgFile, JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, tourDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', language: lang, privacy: { socialAutoload: false, socialAsked: true } }));
    const configOf = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    const app = await electron.launch({
      executablePath: require('electron'),
      args: [path.join(root, 'dist/main.js'), '--no-sandbox', `--lang=${lang === 'en' ? 'en-US' : 'es-CL'}`, '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
      env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_IMPORT_DIRS: '' },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const size = (w, h) =>
      app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.unmaximize();
        win.setSize(w, h);
        win.center();
      }, [w, h]);
    const shot = async (name, wait = 500) => {
      await page.waitForTimeout(wait);
      await page.screenshot({ path: path.join(out, `${tag}-${name}.png`) });
    };
    try {
      await size(1536, 864);
      // an old Sodium and an old AppleSkin, so there are updates
      for (const [projectId, versionId] of [
        ['EsAfCjCV', 'EsAfCjCV-2-26_2'],
        ['AANobbMI', 'AANobbMI-1-26_2'],
      ]) {
        await page.waitForFunction(() => window.havihub && window.havihub.call);
        const r = await page.evaluate((o) => window.havihub.call('platforms.install', o), { source: 'modrinth', projectId, versionId, instanceId: '26.2 Vanilla', type: 'mod' });
        if (!r.ok) throw new Error(`install ${projectId}: ${r.error && r.error.message}`);
      }
      const rowUpdate = (name) => (layout === 'modrinth' ? page.locator('.mr-tr', { hasText: name }).locator(`.mr-icon-btn[aria-label="${L('Actualizar')}"]`) : page.locator('.ctable-row', { hasText: name }).locator('.cell-action .btn'));
      const openProfile = async () => {
        if (layout === 'modrinth') {
          await page.getByText('[26.2] Vanilla').first().click();
          await page.waitForSelector('.mr-tr:not(.mr-th)');
          await page.locator(`.mr-ct-bar .refresh-btn[aria-label="${L('Recargar')}"]`).click();
          await page.waitForSelector('.mr-textbtn.brand:not(:disabled)');
        } else {
          await page.locator('.top-tab', { hasText: L('Mis perfiles') }).click();
          await page.locator('.group-card', { hasText: 'Vanilla' }).click();
          await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
          await page.waitForSelector('.ctable-row');
          await page.locator(`[aria-label="${L('Buscar actualizaciones')}"]`).click();
          await page.waitForSelector('.cell-action .btn');
        }
      };
      await openProfile();

      // a locked one: its menu, no update for it, and unlocked it has it again
      // (what is saved and what is checked: tests/platforms.test.js)
      if (lang === 'es') {
        const apple = page.locator(layout === 'modrinth' ? '.mr-tr' : '.ctable-row', { hasText: 'AppleSkin' });
        const mark = page.locator(layout === 'modrinth' ? '.mr-pinned' : '.locked-pill');
        const fromMenu = async (label) => {
          await apple.click({ button: 'right', position: { x: 300, y: 20 } });
          await page.locator('.menu-item', { hasText: label }).click();
        };
        const isSaved = async () => (await page.evaluate(() => window.havihub.call('content.list', '26.2 Vanilla', 'mods'))).value.items.find((i) => /appleskin/i.test(i.fileName)).locked;
        // (the page shows it at once, and it is saved a moment later)
        const saved = async (want) => {
          for (let n = 0; n < 50 && (await isSaved()) !== want; n++) await page.waitForTimeout(100);
          return (await isSaved()) === want;
        };
        check(`${tag} lock: AppleSkin has an update`, (await rowUpdate('AppleSkin').count()) === 1);
        await fromMenu('Fijar versión (no actualizar)');
        await mark.waitFor();
        await page.waitForFunction((l) => [...document.querySelectorAll(l)].length === 1, layout === 'modrinth' ? '.mr-pinned' : '.locked-pill');
        check(`${tag} lock: no update offered once locked`, (await saved(true)) && (await rowUpdate('AppleSkin').getByText('Actualizar').count()) === 0 && (layout !== 'modrinth' || (await rowUpdate('AppleSkin').count()) === 0));
        await fromMenu('Dejar de fijar');
        await mark.waitFor({ state: 'detached' });
        check(`${tag} lock: unlocked`, await saved(false));
        // (a click while it still turns from the last one does nothing)
        const again = page.locator('.refresh-btn:not(.busy)').and(page.locator(layout === 'modrinth' ? '.mr-ct-bar [aria-label="Recargar"]' : '[aria-label="Buscar actualizaciones"]'));
        await again.click();
        await rowUpdate('AppleSkin').waitFor();
        check(`${tag} lock: unlocked, it has its update again`, (await rowUpdate('AppleSkin').count()) === 1);
      }

      // A: the first time
      await rowUpdate('Sodium').first().click();
      const ask = page.locator('.update-review');
      await ask.waitFor();
      check(`${tag} A: asks the first time`, (await ask.innerText()).includes(L('¿Cómo quieres actualizar?')));
      check(`${tag} A: says where to change it`, (await ask.innerText()).includes(L('Puedes cambiarlo en Ajustes → Descargas.')));
      check(`${tag} A: nothing sticks out`, (await overflow(page)).length === 0, (await overflow(page)).join('; '));
      await shot('a-first-time');
      await ask.locator('.cb-option', { hasText: L('Revisar antes de actualizar') }).click();
      await ask.locator('.btn-primary').click();

      // B: the window, one project
      const dlg = page.locator('.update-projects');
      await dlg.waitFor();
      // (it is saved behind the window: it reaches the disk a moment later)
      for (let n = 0; n < 50 && configOf().reviewUpdates !== true; n++) await page.waitForTimeout(100);
      check(`${tag} A: the choice is saved`, configOf().reviewUpdates === true);
      check(`${tag} B: one project: its name in the title, no checkbox`, (await dlg.locator('.modal-head').innerText()).includes('Sodium') && (await dlg.locator('.up-table .checkbox').count()) === 0);
      check(`${tag} B: changes closed`, (await dlg.locator('.up-log').count()) === 0);
      let bad = await overflow(page);
      check(`${tag} B: nothing sticks out`, bad.length === 0, bad.join('; '));
      await shot('b-one');
      await dlg.locator('.up-log-btn').click();
      await dlg.locator('.up-log').waitFor();
      check(`${tag} B: changes open when asked for`, (await dlg.locator('.up-log').count()) === 1);
      await shot('b-one-changes');
      await page.keyboard.press('Escape');
      await dlg.waitFor({ state: 'detached' });

      // all of them, in a big and in the smallest window
      const all = layout === 'modrinth' ? page.locator('.mr-textbtn.brand') : page.locator('.update-all');
      await all.click();
      await dlg.waitFor();
      check(`${tag} B: two projects, changes closed`, (await dlg.locator('.up-row').count()) === 2 && (await dlg.locator('.up-log').count()) === 0);
      bad = await overflow(page);
      check(`${tag} B: nothing sticks out (big)`, bad.length === 0, bad.join('; '));
      await shot('b-all');
      await page.keyboard.press('Escape');
      await dlg.waitFor({ state: 'detached' });
      await size(800, 500); // the window doesn't get smaller than its minimum
      await page.waitForTimeout(800);
      await all.click();
      await dlg.waitFor();
      await dlg.locator('.up-row', { hasText: 'AppleSkin' }).locator('.up-log-btn').click();
      bad = await overflow(page);
      check(`${tag} B: nothing sticks out (smallest window)`, bad.length === 0, bad.join('; '));
      await shot('b-all-small');
      await page.keyboard.press('Escape');
      await dlg.waitFor({ state: 'detached' });
      await size(1536, 864);
      await page.waitForTimeout(600);

      // C: straight away, as chosen in Ajustes
      const settingsBtn = layout === 'modrinth' ? page.locator(`.mr-navbtn[aria-label="${L('Ajustes')}"]`) : page.locator(`.side-btn[aria-label="${L('Ajustes')}"]`);
      await settingsBtn.click();
      await page.locator('.settings-item', { hasText: L('Descargas') }).click();
      const field = page.locator('.field', { hasText: L('Revisar los cambios antes de actualizar') });
      await field.scrollIntoViewIfNeeded();
      check(`${tag} C: in Ajustes, on`, (await field.locator('[role="switch"]').getAttribute('aria-checked')) === 'true');
      await shot('c-settings');
      await field.locator('[role="switch"]').click();
      await page.waitForTimeout(400);
      check(`${tag} C: turned off`, configOf().reviewUpdates === false);
      await page.keyboard.press('Escape');
      if (layout !== 'modrinth') {
        const close = page.locator('.settings-close');
        if (await close.count()) await close.click();
      }
      await page.waitForTimeout(500);
      await rowUpdate('Sodium').first().click();
      await page.waitForTimeout(400);
      check(`${tag} C: no window`, (await page.locator('.update-projects, .update-review').count()) === 0);
      await page.waitForFunction((l) => !document.querySelector(l), layout === 'modrinth' ? '.mr-tr .spinner' : '.cell-action .spinner', { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const left = await rowUpdate('Sodium').count();
      check(`${tag} C: Sodium updated`, left === 0);
      await shot('c-direct-done', 800);

      // D: Acción
      if (layout !== 'modrinth') {
        const names = () => page.locator('.ctable-row .cell-name strong').allInnerTexts();
        const action = page.locator('.sortable', { hasText: L('Acción') });
        await action.click();
        await page.waitForTimeout(300);
        let n = await names();
        check(`${tag} D: the last updated first, the one to update last`, n[0].includes('Sodium') && n[n.length - 1].includes('AppleSkin'), `${n[0]} … ${n[n.length - 1]}`);
        await shot('d-sort-action');
        await action.click();
        await page.waitForTimeout(300);
        n = await names();
        check(`${tag} D: and the other way round`, n[0].includes('AppleSkin') && n[n.length - 1].includes('Sodium'), `${n[0]} … ${n[n.length - 1]}`);
        await shot('d-sort-action-reverse');
      }
      check(`${tag} no page errors`, errors.length === 0, errors.join(' | '));
    } catch (e) {
      check(`${tag} ran through`, false, e.message.split('\n')[0]);
      await shot('error', 0).catch(() => {});
    } finally {
      await app.close();
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
