// Everything that crosses a page (its header's line, the tabs, the banner, the
// cards…) begins and ends at the same place, in both layouts and at every
// width, and no line touches what is above it.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-align.mjs [layout] [outDir]
// ALIGN_PAGES=servers,skins: only those pages
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUTS = ['curseforge', 'modrinth'].filter((l) => !process.argv[2] || process.argv[2] === l || !['curseforge', 'modrinth'].includes(process.argv[2]));
const out = process.argv[3] || '';
if (out) fs.mkdirSync(out, { recursive: true });
const WIDTHS = [1440, 1200, 1050, 950, 820];
let failed = 0;
const wrong = [];

// In the page: its room (without its padding), the blocks and lines that don't
// end where it does, and the lines with something on them
function measure() {
  const pageEl = [...document.querySelectorAll('.page, .mr-page')].find((el) => el.getBoundingClientRect().width);
  if (!pageEl) return { error: 'no page' };
  const pc = getComputedStyle(pageEl);
  const pr = pageEl.getBoundingClientRect();
  const l = pr.left + parseFloat(pc.paddingLeft);
  const r = pr.left + (pageEl.clientWidth / pageEl.offsetWidth) * pr.width - parseFloat(pc.paddingRight) * (pr.width / pageEl.offsetWidth);
  const seen = (v) => v && v !== 'transparent' && !/, 0\)$/.test(v);
  const name = (el) => `${el.tagName.toLowerCase()}.${String(typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).slice(0, 3).join('.')}`;
  const wrong = [];
  const top = document.querySelector('.top-tabs');
  const all = [...(top ? [top] : []), ...pageEl.querySelectorAll('*')];
  for (const el of all) {
    const b = el.getBoundingClientRect();
    const c = getComputedStyle(el);
    if (!b.width || !b.height || c.visibility === 'hidden' || c.position === 'fixed' || c.position === 'absolute') continue;
    // (what scrolls sideways on its own can go on past the page's end)
    let inside = false;
    for (let p = el.parentElement; p && p !== pageEl.parentElement; p = p.parentElement) if (p !== pageEl && /auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) inside = true;
    if (!inside && (b.right > r + 1.5 || b.left < l - 1.5) && !el.closest('.select-bar')) wrong.push(`${name(el)} ${b.left.toFixed(1)}–${b.right.toFixed(1)} out of the page`);
    const line = parseFloat(c.borderBottomWidth) > 0 && seen(c.borderBottomColor) && !(parseFloat(c.borderTopWidth) > 0 && seen(c.borderTopColor));
    if (!line || b.width < (r - l) * 0.7) continue;
    if (Math.abs(b.left - l) > 1.5 || Math.abs(b.right - r) > 1.5) if (el === top || el.parentElement === pageEl) wrong.push(`the line of ${name(el)} is ${b.left.toFixed(1)}–${b.right.toFixed(1)}`);
    // what has a shape of its own (a pill, a button) and touches the line
    for (const k of el.children) {
      const kb = k.getBoundingClientRect();
      const kc = getComputedStyle(k);
      const gap = b.bottom - parseFloat(c.borderBottomWidth) - kb.bottom;
      if (kb.width && kc.visibility !== 'hidden' && (seen(kc.backgroundColor) || (parseFloat(kc.borderBottomWidth) > 0 && seen(kc.borderBottomColor))) && gap < 5) wrong.push(`${name(k)} is ${gap.toFixed(1)} px from the line of ${name(el)}`);
    }
  }
  return { l: +l.toFixed(1), r: +r.toFixed(1), wrong: [...new Set(wrong)].slice(0, 6) };
}

for (const layout of LAYOUTS) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-align-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.waitForSelector('.page, .mr-page', { timeout: 30000 });
  await page.getByRole('button', { name: 'Entendido' }).click({ timeout: 2000 }).catch(() => {});
  const go = (n) => page.locator(layout === 'curseforge' ? '.top-tabs' : 'body').getByRole(layout === 'curseforge' ? 'tab' : 'button', { name: n, exact: true }).first().click().catch(() => page.getByText(n, { exact: true }).first().click());
  const PAGES = [
    ['profiles', () => go(layout === 'curseforge' ? 'Mis perfiles' : 'Inicio')],
    ['discover', () => go('Descubrir')],
    ['browse', () => go('Explorar')],
    ['project', async () => { await go('Explorar'); await page.locator('.mr-result, .project-row, .browse-row, [role=link]').first().click(); await page.waitForSelector('.project-page .project-head'); }],
    ['servers', () => go('Servidores')],
    ['screenshots', () => go('Capturas')],
    ['skins', () => go('Skins')],
    ['instance', async () => { await go(layout === 'curseforge' ? 'Mis perfiles' : 'Inicio'); await page.evaluate(() => (document.querySelector('.inst-card, .mr-inst-card, .mr-inst') || document.body).click()); await page.waitForTimeout(500); }],
    // (the last: in one of the layouts it has no tabs to leave by)
    ['help', () => page.getByRole('button', { name: 'Ayuda', exact: true }).first().click()],
  ];
  for (const [id, open] of PAGES) {
    if (process.env.ALIGN_PAGES && !process.env.ALIGN_PAGES.split(',').includes(id)) continue;
    try {
      await open();
    } catch (e) {
      wrong.push(`FAIL ${layout}, ${id}: not opened: ${e.message.split('\n').slice(0, 4).join(' ')}`);
      failed++;
      continue;
    }
    for (const w of WIDTHS) {
      const was = await page.evaluate(() => innerWidth);
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), w);
      await page.waitForFunction((n) => innerWidth !== n, was, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(150);
      const r = await page.evaluate(measure);
      if (out) await page.screenshot({ path: path.join(out, `${layout}-${id}-${w}.png`) });
      const good = !r.error && !r.wrong.length;
      console.log(`${good ? 'ok  ' : 'FAIL'} ${layout}, ${id}, ${w}: ${r.error || `${r.l}–${r.r}`}${good ? '' : `  ${(r.wrong || []).join(' ¦ ')}`}`);
      if (!good) {
        failed++;
        wrong.push(`FAIL ${layout}, ${id}, ${w}: ${r.error || r.wrong.join(' ¦ ')}`);
      }
    }
  }
  await app.close();
  fs.rmSync(work, { recursive: true, force: true });
}
// (said again at the end, where a long list is not cut)
for (const w of wrong) console.log(w);
process.exit(failed ? 1 : 0);
