// "No mostrar más" for projects, a list that fills itself when what is left
// out (hidden, already in the profile) leaves too few, the log scrolling
// sideways, and Havi Hub's and the engine's logs in the log viewer.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-hide.mjs [outDir]
// HAVIHUB_E2E_LAYOUT=modrinth runs it in the Modrinth layout.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-hide'));
fs.mkdirSync(out, { recursive: true });
const LAYOUT = process.env.HAVIHUB_E2E_LAYOUT || 'curseforge';
const MR = LAYOUT === 'modrinth';
const PREFIX = MR ? 'mr-' : 'cf-';
const ROW = MR ? '.mr-result' : '.proj-row';
const TITLE = MR ? '.mr-result-title strong' : '.proj-title';
const WIDTHS = [1440, 1200, 1050, 950, 820];

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-hide-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
// a line much wider than the window, and the engine's log of a start that failed
const LONG = `[21:52:00] [Render thread/ERROR]: ${'Mixin apply failed for very.long.package.name.Thing; '.repeat(12)}END-OF-LONG-LINE`;
fs.appendFileSync(path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'logs', 'latest.log'), `[21:51:59] [Client thread/INFO]: (Session ID is token:not-a-real-one:069a79f444e94726a5befca90e38aaf5)\n${LONG}\n`);
fs.mkdirSync(path.join(data, 'logs'), { recursive: true });
fs.writeFileSync(path.join(data, 'logs', 'PrismLauncher-0.log'), '2026-12-12 10:00:00 W | Launch: Failed to download library from https://libraries.minecraft.net at /home/juan/.local/share\n2026-12-12 10:00:01 C | Launch: Instance failed to start\n');
fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, tourDone: true, layout: LAYOUT, themePreset: MR ? 'modrinth' : 'forge' }));
const cfgFile = path.join(work, 'userdata', 'config.json');
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_MOCK_EXTRA: '70', HAVIHUB_FAKE_DATE: '2026-09-15' },
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
const cap = async (n, wait = 300) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(out, `${PREFIX}${n}.png`) });
};
const hidden = () => (JSON.parse(fs.readFileSync(cfgFile, 'utf8')).hiddenProjects || []).map((h) => h.key);
const box = (loc) => loc.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height };
});
// content-visibility decides what is on screen a frame later
const frames = async () => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForTimeout(250);
};
// right click on a project: its menu, at the pointer, whole on screen
const MENU_ITEMS = ['Ver detalles', 'Instalar', 'Abrir en', 'Copiar enlace', 'No mostrar más'];
const openMenu = async (row) => {
  const rb = await box(row);
  await row.click({ button: 'right', position: { x: Math.max(10, rb.w - 30), y: Math.min(30, rb.h - 5) } });
  const menu = page.locator('.project-menu');
  await menu.waitFor();
  return menu;
};
// at each width: no button added to the row (the name and Instalar as they
// were), and the right-click menu fits in the window with its items lined up
const rowsFit = async (what, sel) => {
  for (const w of WIDTHS) {
    await size(w);
    await page.waitForTimeout(350);
    const row = page.locator(sel.row).nth(1);
    const ib = await box(row.locator(sel.install).last());
    const rb = await box(row);
    const nb = await box(row.locator(sel.name));
    const noButton = (await row.locator('.hide-project').count()) === 0;
    const inside = ib.l >= rb.l && ib.r <= rb.r + 0.5;
    check(`${what} ${w}px: the row keeps its name and Instalar, no extra button`, noButton && inside && nb.w > 40, `name ${nb.w.toFixed(1)}px · install ${ib.l.toFixed(1)}-${ib.r.toFixed(1)} · row ${rb.l.toFixed(1)}-${rb.r.toFixed(1)}`);
    const menu = await openMenu(row);
    const m = await menu.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const items = [...el.querySelectorAll('.menu-item')].map((i) => {
        const b = i.getBoundingClientRect();
        return { text: i.innerText.trim(), l: b.left, r: b.right };
      });
      return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight, items };
    });
    const texts = m.items.map((i) => i.text);
    const all = MENU_ITEMS.every((x) => texts.some((tx) => tx.startsWith(x) || (x === 'Instalar' && /^(Instalar|Instalado|No compatible)/.test(tx))));
    const fits = m.l >= 0 && m.t >= 0 && m.r <= m.vw && m.b <= m.vh;
    const lined = new Set(m.items.map((i) => Math.round(i.l))).size === 1 && new Set(m.items.map((i) => Math.round(i.r))).size === 1;
    check(`${what} ${w}px: right-click menu with its items, whole on screen, lined up`, all && fits && lined, `${texts.join(' | ')} · menu ${m.l.toFixed(0)}-${m.r.toFixed(0)} x ${m.t.toFixed(0)}-${m.b.toFixed(0)} in ${m.vw}x${m.vh}`);
    await cap(`03-${what}-${w}`, 100);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if (sel.bar) {
      const bar = await page.locator(sel.bar).evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [...el.children].filter((c) => c.getBoundingClientRect().width).map((c) => c.getBoundingClientRect().right - b.right).reduce((a, x) => Math.max(a, x), -1e9);
      });
      check(`${what} ${w}px: the toolbar above fits`, bar <= 0.5, `sticks out ${bar.toFixed(1)}px`);
    }
  }
  await size(1440);
};
const openExplore = async () => {
  if (MR) await page.locator('.mr-navbtn[aria-label="Explorar"]').click();
  else await page.locator('.top-tab', { hasText: 'Explorar' }).click();
  await page.locator(MR ? '.mr-tab' : '.tab', { hasText: /^Mods/ }).first().click();
  await page.waitForSelector(ROW, { timeout: 20000 });
  await page.waitForTimeout(500);
};
const openProfile = async () => {
  if (MR) {
    await page.locator('.mr-navbtn[aria-label="Inicio"]').click();
    await page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
    await page.waitForSelector('.mr-content');
  } else {
    await page.locator('.top-tab', { hasText: 'Mis perfiles' }).click().catch(() => {});
    const group = page.locator('.group-card', { hasText: 'Vanilla' });
    if (await group.count()) await group.first().click();
    await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().click();
  }
  await page.locator(MR ? '.mr-tab' : '.tab', { hasText: /^Consola$/ }).first().click();
  await page.locator('.log-views button', { hasText: 'Logs guardados' }).click();
  await page.waitForSelector('.log-line', { timeout: 15000 });
};

try {
  page.setDefaultTimeout(15000);
  await size(1440);
  await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });

  // ---- 1. Right click → "No mostrar más" on a result, and Deshacer
  await openExplore();
  const first = page.locator(ROW).first();
  const name = (await first.locator(TITLE).innerText()).trim();
  check('the rows have no hide button of their own', (await page.locator(`${ROW} .hide-project`).count()) === 0);
  let menu = await openMenu(first);
  await cap('01-right-click-menu');
  // "Copiar enlace": the project's page on its site
  await menu.locator('.menu-item', { hasText: 'Copiar enlace' }).click();
  await page.waitForTimeout(400);
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  check('"Copiar enlace" copies the project\'s page', /^https:\/\/(www\.curseforge\.com|modrinth\.com)\//.test(copied), copied);
  menu = await openMenu(first);
  await menu.locator('.menu-item', { hasText: 'No mostrar más' }).click();
  await page.waitForTimeout(600);
  const titles = await page.locator(`${ROW} ${TITLE}`).allInnerTexts();
  check(`"${name}" leaves the list when hidden`, !titles.map((x) => x.trim()).includes(name), titles.slice(0, 3).join(', '));
  check('it is saved', hidden().length === 1, hidden().join(','));
  const toast = page.locator('.toast', { hasText: 'No vas a ver más' });
  check('a toast says so, with Deshacer', (await toast.count()) === 1);
  await cap('02-hidden-toast');
  await toast.locator('.toast-action').click();
  await page.waitForTimeout(800);
  check('Deshacer brings it back', (await page.locator(`${ROW} ${TITLE}`).allInnerTexts()).map((x) => x.trim()).includes(name) && hidden().length === 0);

  await rowsFit('explore', { row: ROW, name: TITLE, install: MR ? '.mr-btn' : '.btn' });

  // ---- 2. "Ver detalles" opens the project page: "No mostrar más" there and back
  menu = await openMenu(page.locator(ROW).first());
  await menu.locator('.menu-item', { hasText: 'Ver detalles' }).click();
  await page.waitForSelector('.project-actions', { timeout: 20000 });
  const hideBtn = page.locator('.project-actions button', { hasText: 'No mostrar más' });
  check('the project page offers "No mostrar más"', (await hideBtn.count()) === 1);
  await hideBtn.click();
  await page.waitForTimeout(600);
  check('…and then "Mostrar de nuevo en las listas"', (await page.locator('.project-actions button', { hasText: 'Mostrar de nuevo en las listas' }).count()) === 1 && hidden().length === 1);
  await cap('04-project-hidden');
  await page.locator('.project-actions button', { hasText: 'Mostrar de nuevo en las listas' }).click();
  await page.waitForTimeout(600);
  check('showing it again works', hidden().length === 0);

  // ---- 3. Everything on the first pages hidden: the list loads more by itself
  const n = await page.evaluate(async () => {
    let count = 0;
    for (const source of ['modrinth', 'curseforge']) {
      const r = await window.havihub.call('platforms.search', { source, type: 'mod', query: '', sort: 'relevance', offset: { modrinth: 0, curseforge: 0 }, limit: 50 });
      const hits = (r && r.ok !== false && (r.value || r).hits) || [];
      for (const h of hits) {
        await window.havihub.call('projects.hide', h);
        count++;
      }
    }
    return count;
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  check('hid the first pages of both sites', n >= 90, `${n} projects`);
  await openExplore().catch(() => {});
  await page.waitForTimeout(2500);
  const left = await page.locator(ROW).count();
  const noResults = await page.locator('text=/Sin resultados|No se encontraron|No hay resultados/').count();
  check('the list loaded further pages instead of saying there is nothing', left >= 8 && !noResults, `${left} rows`);
  const allExtra = (await page.locator(`${ROW} ${TITLE}`).allInnerTexts()).every((x) => /^Extra Mod/.test(x.trim()));
  check('none of the hidden ones came back', allExtra);
  await cap('05-filled');

  // Ajustes lists what is hidden, and can show one again
  if (MR) await page.locator('.mr-navbtn[aria-label="Ajustes"]').click();
  else await page.locator('.side-btn[aria-label="Ajustes"]').click();
  await page.locator('.settings-item', { hasText: 'Addons' }).click();
  const listed = page.locator('.hidden-project');
  await listed.first().scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(500);
  check('Ajustes lists the hidden projects', (await listed.count()) >= 90, `${await listed.count()}`);
  await cap('06-settings-hidden');
  await page.keyboard.press('Escape');
  await page.locator(MR ? '.mr-settings-close' : '.settings-close').click().catch(() => {});

  // ---- 4. Logs: sideways scroll, and the launcher's logs
  await openProfile();
  const area = page.locator('.log-area');
  const dims = async () => (await frames(), area.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sl: el.scrollLeft })));
  let d = await dims();
  check('a long line makes the log wider than its box', d.sw > d.cw + 200, `${d.sw} > ${d.cw}`);
  await area.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  d = await dims();
  const end = await page.locator('.log-line', { hasText: 'END-OF-LONG-LINE' }).evaluate((el) => {
    const r = document.createRange();
    const txt = el.querySelector('.lt');
    r.selectNodeContents(txt);
    const rect = r.getBoundingClientRect();
    const a = el.closest('.log-area').getBoundingClientRect();
    return { right: rect.right, areaRight: a.right };
  });
  check('it scrolls sideways to the end of the line', d.sl > 200 && end.right <= end.areaRight + 1, `scrollLeft ${d.sl}, line end ${end.right.toFixed(0)} / box ${end.areaRight.toFixed(0)}`);
  await cap('07-log-scrolled');
  await page.locator('.logs-toolbar .icon-btn[title="Mostrar completas las líneas largas"], .logs-toolbar [data-tip="Mostrar completas las líneas largas"]').first().click();
  await page.waitForTimeout(300);
  d = await dims();
  check('with "Mostrar completas las líneas largas" it does not', d.sw <= d.cw + 1, `${d.sw} / ${d.cw}`);
  await page.locator('.logs-toolbar .icon-btn[title="Mostrar completas las líneas largas"], .logs-toolbar [data-tip="Mostrar completas las líneas largas"]').first().click();

  // what is copied goes covered, whole or a part of it
  const clip = () => app.evaluate(({ clipboard }) => clipboard.readText());
  const SESSION = '(Session ID is token:{MINECRAFT_ACCESS_TOKEN}:{MINECRAFT_UUID})';
  await page.locator('.logs-toolbar .icon-btn[title="Copiar todo"], .logs-toolbar [data-tip="Copiar todo"]').first().click();
  await page.waitForTimeout(500);
  let taken = await clip();
  check('"Copiar todo" covers the account\'s token', taken.includes(SESSION) && taken.includes('END-OF-LONG-LINE') && !taken.includes('not-a-real-one'));
  await app.evaluate(({ clipboard }) => clipboard.writeText(''));
  await page.locator('.log-line', { hasText: 'Session ID is' }).evaluate((el) => window.getSelection().selectAllChildren(el));
  await page.keyboard.press('Control+C');
  await page.waitForTimeout(500);
  taken = await clip();
  check('so does copying a line by hand', taken.includes(SESSION) && !taken.includes('not-a-real-one'), taken);
  await page.evaluate(() => window.getSelection().removeAllRanges());

  await page.locator('.recent-logs').click();
  const recentMenu = page.locator('.recent-menu');
  await recentMenu.waitFor();
  check('the recent logs menu has the launcher\'s logs', (await recentMenu.getByText('Del launcher').count()) === 1 && (await recentMenu.locator('.menu-item', { hasText: /^Havi Hub/ }).count()) === 1 && (await recentMenu.getByText('Motor (Prism Launcher)').count()) === 1);
  await cap('08-recent-menu');
  await recentMenu.getByText('Motor (Prism Launcher)').click();
  await page.locator('.log-line', { hasText: 'Instance failed to start' }).waitFor().catch(() => {});
  await frames();
  const engineText = await area.innerText();
  check('the engine\'s log is shown', /Instance failed to start/.test(engineText) && /Failed to download library/.test(engineText));
  check('with the user name covered', /\/home\/\{COMPUTER_USERNAME\}\//.test(engineText) && !/\/home\/juan\//.test(engineText));
  check('the button says which log it is', /Motor \(Prism Launcher\)/.test(await page.locator('.recent-logs').innerText()));
  check('a note says what it is for', (await page.locator('.log-note', { hasText: 'no llega a abrir' }).count()) === 1);
  await cap('09-engine-log');
  await page.locator('.recent-logs').click();
  await recentMenu.locator('.menu-item', { hasText: /^Havi Hub/ }).click();
  await page.waitForTimeout(600);
  await frames();
  check('Havi Hub\'s own log is shown', (await area.innerText()).length > 20);
  await cap('10-app-log');
  await page.locator('.back-latest').click();
  await page.locator('.log-line', { hasText: 'END-OF-LONG-LINE' }).waitFor();
  check('back to latest.log', true);

  // ---- 5. Adding content to the profile: the same button, at every width
  if (MR) {
    await page.locator('.mr-tab', { hasText: 'Contenido' }).first().click();
    await page.locator('.mr-btn', { hasText: 'Explorar contenido' }).first().click();
  } else await page.locator('.btn.add-content').click();
  await page.waitForSelector(MR ? '.mr-result' : '.ac-row', { timeout: 20000 });
  await page.waitForTimeout(500);
  if (!MR) {
    // the page fills the space beside the sidebar, not the right half of it
    const fill = await page.evaluate(() => {
      const p = document.querySelector('.page.add-content').getBoundingClientRect();
      const box = document.querySelector('.page.add-content').parentElement.getBoundingClientRect();
      return { left: Math.round(p.left - box.left), width: Math.round(p.width), room: Math.round(box.width) };
    });
    check('adding content uses the whole width', fill.left <= 1 && fill.width >= fill.room - 2, JSON.stringify(fill));
  }
  await rowsFit('add', MR ? { row: '.mr-result', name: TITLE, install: '.mr-btn' } : { row: '.ac-row', name: '.ac-title strong', install: '.ac-install, .ac-action .btn', bar: '.ac-toolbar' });

  // ---- 6. The cards of Descubrir (in Modrinth, whose home has no modpacks,
  // the modpacks of Explorar) have the menu too
  if (MR) {
    await page.locator('.mr-navbtn[aria-label="Explorar"]').click();
    await page.locator('.mr-tab', { hasText: 'Modpacks' }).click();
  } else await page.locator('.top-tab', { hasText: 'Descubrir' }).click();
  const CARD = MR ? '.mr-result' : '.disc-card';
  await page.waitForSelector(CARD, { timeout: 20000 });
  const cardName = (await page.locator(CARD).first().locator('strong').first().innerText()).trim();
  menu = await openMenu(page.locator(CARD).first());
  await cap('11-card-menu');
  await menu.locator('.menu-item', { hasText: 'No mostrar más' }).click();
  await page.waitForTimeout(800);
  const cardsNow = (await page.locator(`${CARD} strong`).allInnerTexts()).map((x) => x.trim());
  check(`a card hidden from its menu leaves (${cardName})`, !cardsNow.includes(cardName), cardsNow.slice(0, 3).join(', '));
} catch (e) {
  console.error('failed:', e.message);
  await cap('zz-failure', 0).catch(() => {});
  failed++;
} finally {
  if (errors.length) console.log('--- renderer errors ---\n' + [...new Set(errors)].join('\n'));
  const proc = app.process();
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 8000))]);
  try {
    proc.kill('SIGKILL');
  } catch {}
}
console.log(failed ? `exit ${failed} failed` : 'exit ok');
process.exit(failed ? 1 : 0);
