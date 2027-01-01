// The quiet trust mark, in both layouts: every result in Explorar and in a
// profile's "Agregar contenido" has it (a small shield with one to three dots
// lit, as its level says), its tip says the level and why, it stays small and
// never pushes the rest of the row, and the project page says the level in
// words. Then the same rows at several window widths.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-trust.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-trust'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const LEVELS = /^(Confianza alta|Confianza media|Poco conocido)\n/;

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-trust-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  // every row: a mark, its dots as its level says, small, inside the row, not covering anything
  const marks = (rowSel) =>
    page.evaluate((rowSel) => {
      const rows = [...document.querySelectorAll(rowSel)];
      return rows.map((r) => {
        const m = r.querySelector('.trust-mark');
        if (!m) return { has: false };
        const lvl = Number((m.className.match(/lvl-(\d)/) || [])[1]);
        const lit = [...m.querySelectorAll('.trust-dots i')].filter((i) => getComputedStyle(i).opacity === '1').length;
        const b = m.getBoundingClientRect();
        const rb = r.getBoundingClientRect();
        const sibs = [...m.parentElement.children].filter((x) => x !== m && x.getBoundingClientRect().width > 0);
        const overlap = sibs.some((x) => {
          const q = x.getBoundingClientRect();
          return !(q.right <= b.left + 0.5 || q.left >= b.right - 0.5 || q.bottom <= b.top + 0.5 || q.top >= b.bottom - 0.5);
        });
        return { has: true, lvl, lit, tip: m.getAttribute('data-tip') || '', h: b.height, w: b.width, inside: b.left >= rb.left - 1 && b.right <= rb.right + 1, overlap };
      });
    }, rowSel);
  let page;
  const verify = async (where, rowSel) => {
    const list = await marks(rowSel);
    check(`${layout} ${where}: every result has the mark`, list.length > 0 && list.every((x) => x.has), `${list.filter((x) => x.has).length}/${list.length}`);
    check(`${layout} ${where}: dots lit as the level says`, list.every((x) => x.lvl >= 1 && x.lvl <= 3 && x.lit === x.lvl), JSON.stringify(list.map((x) => [x.lvl, x.lit])));
    check(`${layout} ${where}: its tip says the level and why`, list.every((x) => LEVELS.test(x.tip) && x.tip.split('\n').length >= 2), list[0] && JSON.stringify(list[0].tip));
    check(`${layout} ${where}: small and quiet`, list.every((x) => x.h <= 22 && x.w <= 48), JSON.stringify(list.map((x) => [Math.round(x.w), Math.round(x.h)])));
    check(`${layout} ${where}: inside its row, over nothing`, list.every((x) => x.inside && !x.overlap));
    return list;
  };
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');

    // 1. Explorar
    const ROW = MR ? '.mr-result' : '.proj-row, .ac-row';
    if (MR) await page.locator('.mr-navbtn[aria-label="Explorar"]').click();
    else await page.locator('button, a', { hasText: /^Explorar$/ }).first().click();
    await page.waitForSelector(ROW, { timeout: 20000 });
    await page.waitForTimeout(800);
    const all = await verify('Explorar', ROW);
    const levels = new Set(all.map((x) => x.lvl));
    console.log(`     levels seen: ${[...levels].sort().join(', ')}`);
    await page.screenshot({ path: path.join(out, `${layout}-browse-1440.png`) });
    for (const w of [1200, 1050, 950, 820]) {
      await size(w, w < 900 ? 700 : 900);
      await page.waitForTimeout(350);
      await verify(`Explorar @${w}`, ROW);
      if (w === 820) await page.screenshot({ path: path.join(out, `${layout}-browse-820.png`) });
    }
    await size(1440);
    await page.waitForTimeout(300);

    // 2. the project page says it in words
    await page.locator(ROW).first().click();
    await page.waitForSelector('.project-head', { timeout: 20000 });
    const label = page.locator('.project-head .trust-mark .trust-label');
    await label.waitFor();
    const text = (await label.textContent()).trim();
    check(`${layout} project page: the level in words`, /^(Confianza alta|Confianza media|Poco conocido)$/.test(text), text);
    const tip = await page.locator('.project-head .trust-mark').getAttribute('data-tip');
    check(`${layout} project page: same tip format`, LEVELS.test(tip), JSON.stringify(tip));
    await page.screenshot({ path: path.join(out, `${layout}-project.png`) });

    // 3. a profile's "Agregar contenido"
    if (MR) {
      await page.locator('.mr-navbtn[aria-label="Biblioteca"], .mr-navbtn').first().click().catch(() => {});
      await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.mr-tabs');
      await page.locator('.mr-btn', { hasText: 'Explorar contenido' }).first().click();
    } else {
      await page.locator('button, a', { hasText: /^Mis perfiles$/ }).first().click();
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      await page.locator('.add-content').click();
    }
    const AROW = MR ? '.mr-result' : '.ac-row, .proj-row';
    await page.waitForSelector(AROW, { timeout: 20000 });
    await page.waitForTimeout(800);
    await verify('Agregar contenido', AROW);
    await size(950);
    await page.waitForTimeout(350);
    await verify('Agregar contenido @950', AROW);
    await page.screenshot({ path: path.join(out, `${layout}-add-950.png`) });
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
