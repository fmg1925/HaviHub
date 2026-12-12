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
fs.appendFileSync(path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'logs', 'latest.log'), `${LONG}\n`);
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
// at each width: the hide button beside the install button (or right under
// it), inside the row, and the name still there
const rowsFit = async (what, sel) => {
  for (const w of WIDTHS) {
    await size(w);
    await page.waitForTimeout(350);
    const row = page.locator(sel.row).nth(1);
    await row.hover();
    const hb = await box(row.locator('.hide-project'));
    const ib = await box(row.locator(sel.install).last());
    const rb = await box(row);
    const tb = await box(row.locator(sel.titleRow));
    const nb = await box(row.locator(sel.name));
    const author = row.locator(sel.author).first();
    const ab = (await author.count()) ? await box(author) : null;
    // beside Instalar and centered with it, or (a row too narrow) right under it
    const beside = Math.abs(hb.t + hb.h / 2 - (ib.t + ib.h / 2)) <= 1 && hb.r <= ib.l;
    const under = hb.t >= ib.b && Math.abs(hb.r - ib.r) <= 0.5;
    const centered = beside || under;
    const inside = hb.l >= rb.l && ib.r <= rb.r + 0.5 && hb.r <= rb.r + 0.5;
    // the name is there, and neither it nor the author runs under the button
    const clear = nb.w > 40 && (tb.r <= hb.l + 0.5 || tb.b <= hb.t || tb.t >= hb.b) && (!ab || ab.r <= hb.l + 0.5 || ab.b <= hb.t || ab.t >= hb.b);
    const whole = Math.abs(hb.w - Math.round(hb.w)) < 0.05 && Math.abs(hb.h - Math.round(hb.h)) < 0.05;
    check(`${what} ${w}px: hide button ${under ? 'under' : 'beside'} Instalar, inside the row, clear of the title`, centered && inside && clear && whole, `${centered ? '' : 'not centered '}${inside ? '' : 'outside '}${clear ? '' : 'over the title '}${whole ? '' : `size ${hb.w}x${hb.h} `}` + `hide ${hb.l.toFixed(1)}-${hb.r.toFixed(1)} y${(hb.t + hb.h / 2).toFixed(1)} · install ${ib.l.toFixed(1)}-${ib.r.toFixed(1)} y${(ib.t + ib.h / 2).toFixed(1)} · row ${rb.l.toFixed(1)}-${rb.r.toFixed(1)}`);
    if (!(centered && inside && clear)) console.log('   columns:', await row.evaluate((el) => getComputedStyle(el).gridTemplateColumns));
    if (sel.bar) {
      const bar = await page.locator(sel.bar).evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [...el.children].filter((c) => c.getBoundingClientRect().width).map((c) => c.getBoundingClientRect().right - b.right).reduce((a, x) => Math.max(a, x), -1e9);
      });
      check(`${what} ${w}px: the toolbar above fits`, bar <= 0.5, `sticks out ${bar.toFixed(1)}px`);
    }
    await cap(`03-${what}-${w}`, 100);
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
    await page.locator('.top-tab', { hasText: 'Mis modpacks' }).click().catch(() => {});
    const group = page.locator('.group-card', { hasText: 'Vanilla' });
    if (await group.count()) await group.first().click();
    await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().click();
  }
  await page.locator(MR ? '.mr-tab' : '.tab', { hasText: MR ? 'Registros' : /^Logs$/ }).first().click();
  await page.waitForSelector('.log-line', { timeout: 15000 });
};

try {
  page.setDefaultTimeout(15000);
  await size(1440);
  await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });

  // ---- 1. "No mostrar más" on a result, and Deshacer
  await openExplore();
  const first = page.locator(ROW).first();
  const name = (await first.locator(TITLE).innerText()).trim();
  await first.hover();
  await cap('01-hide-button');
  await first.locator('.hide-project').click();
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

  // the button sits beside Instalar, centered with it, inside the row, at every width
  await rowsFit('explore', { row: ROW, name: TITLE, titleRow: MR ? '.mr-result-title' : '.proj-title-row', author: MR ? '.mr-result-title span' : '.proj-title-row .muted', install: MR ? '.mr-btn' : '.btn' });
  await size(1440);

  // ---- 2. The project page: "No mostrar más" and back
  await page.locator(ROW).first().locator(TITLE).click();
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
  await page.locator('.logs-toolbar .icon-btn[title="Ajustar líneas"], .logs-toolbar [data-tip="Ajustar líneas"]').first().click();
  await page.waitForTimeout(300);
  d = await dims();
  check('with "Ajustar líneas" it does not', d.sw <= d.cw + 1, `${d.sw} / ${d.cw}`);
  await page.locator('.logs-toolbar .icon-btn[title="Ajustar líneas"], .logs-toolbar [data-tip="Ajustar líneas"]').first().click();

  await page.locator('.recent-logs').click();
  const menu = page.locator('.recent-menu');
  await menu.waitFor();
  check('the recent logs menu has the launcher\'s logs', (await menu.getByText('Del launcher').count()) === 1 && (await menu.locator('.menu-item', { hasText: /^Havi Hub/ }).count()) === 1 && (await menu.getByText('Motor (Prism Launcher)').count()) === 1);
  await cap('08-recent-menu');
  await menu.getByText('Motor (Prism Launcher)').click();
  await page.locator('.log-line', { hasText: 'Instance failed to start' }).waitFor().catch(() => {});
  await frames();
  const engineText = await area.innerText();
  check('the engine\'s log is shown', /Instance failed to start/.test(engineText) && /Failed to download library/.test(engineText));
  check('with the user name covered', /\/home\/\{COMPUTER_USERNAME\}\//.test(engineText) && !/\/home\/juan\//.test(engineText));
  check('the button says which log it is', /Motor \(Prism Launcher\)/.test(await page.locator('.recent-logs').innerText()));
  check('a note says what it is for', (await page.locator('.log-note', { hasText: 'ni alcanza a iniciarse' }).count()) === 1);
  await cap('09-engine-log');
  await page.locator('.recent-logs').click();
  await menu.locator('.menu-item', { hasText: /^Havi Hub/ }).click();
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
  } else await page.locator('.add-content').click();
  await page.waitForSelector(MR ? '.mr-result' : '.ac-row', { timeout: 20000 });
  await page.waitForTimeout(500);
  await rowsFit('add', MR ? { row: '.mr-result', name: TITLE, titleRow: '.mr-result-title', author: '.mr-result-title span', install: '.mr-btn' } : { row: '.ac-row', name: '.ac-title strong', titleRow: '.ac-title', author: '.ac-by', install: '.ac-install, .ac-action .btn', bar: '.ac-toolbar' });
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
