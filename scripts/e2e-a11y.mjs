// For a screen reader and the keyboard: on the main pages and dialogs, in both
// layouts, every control has a name, nothing is only clickable with the mouse,
// and a dialog takes the keyboard, lets go with Escape and gives it back. The
// welcome of a first start is looked at once.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-a11y.mjs [curseforge|modrinth]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = ['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'progressbar', 'Iframe', 'dialog'];
let failed = 0;

for (const LAYOUT of process.argv[2] ? [process.argv[2]] : ['curseforge', 'modrinth']) {
  const MR = LAYOUT === 'modrinth';
  const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${LAYOUT}: ${name}${extra ? `  ${extra}` : ''}`);
    if (!ok) failed++;
  };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-a11y-'));
  const data = path.join(work, 'PrismLauncher');
  const user = path.join(work, 'userdata');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, tourDone: true, language: 'es', layout: LAYOUT, seasons: { halloween: false, christmas: false, newyear: false } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector('.page, .mr-page', { timeout: 30000 });
    const cdp = await page.context().newCDPSession(page);
    const sleep = (ms) => page.waitForTimeout(ms);

    // what is wrong with what is on the screen now
    const look = async () => {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const nameless = nodes.filter((n) => !n.ignored && ROLES.includes(n.role?.value) && !String(n.name?.value || '').trim()).map((n) => n.role.value);
      const mouseOnly = await page.evaluate(() =>
        [...document.querySelectorAll('body *')]
          .filter((el) => {
            const props = el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
            if (!props || !(props.onClick || props.onDoubleClick) || !el.getClientRects().length) return false;
            // (the pictures beside the carousel: its arrows do the same)
            if (el.matches('.carousel-peek, .modal-backdrop')) return false;
            return !el.closest('a[href], button, input, select, textarea, summary, label, [tabindex]:not([tabindex="-1"]), [inert]') && !el.querySelector('a[href], button, input, [tabindex="0"]');
          })
          .map((el) => `mouse only: ${el.tagName.toLowerCase()}.${el.className}`),
      );
      return [...nameless, ...mouseOnly];
    };
    const audit = async (name) => {
      await sleep(350);
      const wrong = await look();
      check(name, !wrong.length, [...new Set(wrong)].slice(0, 6).join(', '));
    };
    const step = async (name, fn) => {
      try {
        await fn();
      } catch (e) {
        check(name, false, e.message.split('\n')[0]);
        await page.keyboard.press('Escape');
      }
    };
    const go = async (label) => {
      if (MR) return page.locator(`.mr-navbtn[aria-label="${label}"]`).first().click();
      if (!(await page.locator('.top-tabs').count())) await page.locator('.side-game').click();
      return page.locator('.top-tabs button', { hasText: label }).first().click();
    };
    const library = () => go(MR ? 'Inicio' : 'Mis perfiles');
    // opened with the keyboard: it gets it, Escape closes it, and it goes back
    const dialog = async (name, opener, { back = true, inside } = {}) => {
      await opener.focus();
      await page.keyboard.press('Enter');
      const box = page.locator('[role="dialog"]').last();
      await box.waitFor();
      await audit(name);
      if (inside) await inside(box);
      check(`${name}: takes the keyboard`, await box.evaluate((m) => m.contains(document.activeElement)));
      await page.keyboard.press('Escape');
      await box.waitFor({ state: 'detached' });
      await sleep(150);
      if (back) check(`${name}: gives it back`, await opener.evaluate((el) => el === document.activeElement));
    };

    await library();
    await audit('library');
    await step('create', () => dialog('create a profile', page.locator('.page button, .mr-page button').filter({ hasText: /^Crear/ }).first()));
    await step('import', async () => {
      const button = page.locator('.page button, .mr-page button').filter({ hasText: /^Importar/ }).first();
      await button.focus();
      await page.keyboard.press('Enter');
      const entry = page.locator('.popover button, .popover [role="menuitem"]').first();
      await entry.waitFor();
      await dialog('import', entry, { back: false });
      check('import: back on the menu\'s button', await button.evaluate((el) => el === document.activeElement));
    });
    const more = page.locator(MR ? 'button[aria-label="Más opciones"]' : '.header-more').first();
    for (const [name, item] of [['update all', 'Actualizar los mods de todos los perfiles…'], ['the year', 'Tu año en Minecraft']]) {
      await step(name, async () => {
        await more.focus();
        await page.keyboard.press('Enter');
        const entry = page.locator('.popover button, .popover [role="menuitem"]').filter({ hasText: item });
        await entry.waitFor();
        // (the menu's entry is gone by then: the keyboard goes back to the menu's button)
        await dialog(name, entry, { back: false });
        check(`${name}: back on the menu's button`, await more.evaluate((el) => el === document.activeElement));
      });
    }
    await step('profile options', async () => {
      const card = page.locator(MR ? '.mr-inst' : '.inst-card').first();
      await card.click({ button: 'right' });
      const entry = page.locator('.popover button, .popover [role="menuitem"]').filter({ hasText: /Opciones/ }).first();
      await dialog('profile options', entry, {
        back: false,
        inside: async (box) => {
          const sections = box.locator('.options-nav-item');
          for (let i = 0, n = await sections.count(); i < n; i++) {
            await sections.nth(i).click();
            await audit(`profile options, section ${i + 1}`);
          }
        },
      });
    });
    await step('report', () => dialog('report a bug', page.locator('[aria-label="Reportar errores / bugs"]').first()));

    await step('new group', () => dialog('new group', page.locator('.page button, .mr-page button').filter({ hasText: MR ? 'Nuevo grupo' : 'Crear grupo' }).first()));
    if (!MR) await step('open a group', () => page.locator('.group-card', { hasText: 'Vanilla' }).locator('.card-open').click({ force: true }));
    for (const [name, item] of [['move to group', 'Mover a grupo'], ['clone', 'Duplicar como'], ['share', 'Compartir perfil'], ['delete', 'Eliminar perfil']]) {
      await step(name, async () => {
        const card = page.locator(MR ? '.mr-inst' : '.inst-card').first();
        await card.click({ button: 'right' });
        const entry = page.locator('.popover button, .popover [role="menuitem"]').filter({ hasText: item }).first();
        await entry.waitFor();
        await dialog(name, entry, { back: false });
      });
    }
    await step('add account', async () => {
      await page.locator(MR ? '.mr-account' : '.account-btn').first().click();
      const entry = page.locator('.popover button').filter({ hasText: /^Agregar cuenta$/ }).first();
      await entry.waitFor();
      await dialog('add account', entry, { back: false });
    });

    await step('profile', async () => {
      await library();
      if (!MR) await page.locator('.group-card', { hasText: 'Vanilla' }).first().click();
      await page.locator(MR ? '.mr-inst' : '.inst-card', { hasText: '[26.2] Vanilla' }).first().click();
      const tabs = page.locator(MR ? '.mr-page [role="tablist"]' : '.page [role="tablist"]').first().locator('[role="tab"]');
      await tabs.first().waitFor();
      for (let i = 0, n = await tabs.count(); i < n; i++) {
        await tabs.nth(i).click();
        await audit(`a profile, tab ${i + 1}`);
      }
    });
    for (const label of ['Descubrir', 'Explorar', 'Servidores', 'Capturas', 'Skins']) {
      await step(label, async () => {
        await go(label);
        await audit(label);
      });
    }
    await step('picture viewer', async () => {
      await go('Capturas');
      await page.locator('.gallery-shot').first().click();
      await page.locator('.lightbox').waitFor();
      await audit('picture viewer');
      await page.keyboard.press('Escape');
      await page.locator('.lightbox').waitFor({ state: 'detached' });
    });
    await step('help', async () => {
      await page.locator('[aria-label="Ayuda"]').first().click();
      await audit('help');
      await dialog('tutorial', page.locator('button', { hasText: 'Ver el tutorial' }).first(), { back: false });
    });
    await step('settings', async () => {
      await page.locator('[aria-label="Ajustes"]').first().click();
      const items = page.locator('.settings-item');
      await items.first().waitFor();
      for (let i = 0, n = await items.count(); i < n; i++) {
        await items.nth(i).click();
        await audit(`settings, ${(await items.nth(i).innerText()).trim()}`);
      }
    });
  } catch (e) {
    check('no error', false, e.stack);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
// the welcome of a first start, which covers both layouts
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-a11y-'));
  const data = path.join(work, 'PrismLauncher');
  const user = path.join(work, 'userdata');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ importPromptDone: true, language: 'es' }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    const cdp = await page.context().newCDPSession(page);
    const box = page.locator('.welcome[role="dialog"]');
    await box.waitFor({ timeout: 30000 });
    for (const step of ['welcome', 'welcome, layout']) {
      await page.waitForTimeout(600);
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const nameless = nodes.filter((n) => !n.ignored && ROLES.includes(n.role?.value) && !String(n.name?.value || '').trim()).map((n) => n.role.value);
      const inside = await box.evaluate((m) => m.contains(document.activeElement));
      const ok = !nameless.length && inside;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${step}: every control named, the keyboard inside${ok ? '' : `  ${nameless.join(', ')}`}`);
      if (!ok) failed++;
      if (step === 'welcome') await box.locator('.lp-go').click();
    }
  } catch (e) {
    console.log(`FAIL welcome  ${e.message.split('\n')[0]}`);
    failed++;
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
