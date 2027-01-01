// Ordering profiles by hand, in both layouts: drop a profile on another one
// and it goes just before or after it (a line shows where); the order becomes
// "Personalizado" and stays; Deshacer puts back the order there was. Dropping
// on a group (or out of it) still moves it between groups. In the Modrinth
// layout a drop on a profile of another group also moves it there.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-reorder.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-reorder'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-reo-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // two more profiles without a group, so there is a row to order
  for (const n of ['Aldea', 'Bosque']) {
    const dir = path.join(data, 'instances', n);
    fs.cpSync(path.join(data, 'instances', 'The Fog'), dir, { recursive: true });
    const cfg = path.join(dir, 'instance.cfg');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/^name=.*$/m, `name=${n}`));
  }
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  const cfgFile = path.join(work, 'userdata', 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), librarySort: 'name' }));
  const config = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  let page;
  const CARD = MR ? '.mr-inst' : '.inst-card, .inst-row';
  const NAME = MR ? '.mr-inst-name, strong' : 'strong, .inst-card-name';
  const card = (n, scope) => (scope || page).locator(CARD).filter({ hasText: n }).first();
  const names = (scope) => (scope || page).locator(CARD).evaluateAll((els, sel) => els.map((e) => (e.querySelector(sel) || e).textContent.trim()), NAME);
  const section = (n) => page.locator('.mr-group').filter({ has: page.locator('.mr-group-name', { hasText: new RegExp(`^${n}$`) }) });
  // the drag the way the browser fires it, dropped on one half of the target;
  // `hold` stops before the drop so the line can be seen
  // dst: a locator, or a selector looked up once the drag started (drop
  // places that only show while dragging); the spot is measured then too,
  // since those places can move the cards
  const drag = async (src, dst, side, hold = false) => {
    const a = await src.elementHandle();
    const b = typeof dst === 'string' ? null : await dst.elementHandle();
    const shown = await page.evaluate(
      async ([from, to, sel, side, hold]) => {
        const dt = new DataTransfer();
        window.__dt = dt;
        const at = (el, type, x, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
        at(from, 'dragstart', 0, 0);
        await new Promise((res) => setTimeout(res, 200));
        to = to || document.querySelector(sel);
        const r = to.getBoundingClientRect();
        const axis = to.classList.contains('inst-row') ? 'y' : 'x';
        const x = axis === 'y' ? r.left + r.width / 2 : side === 'before' ? r.left + r.width * 0.2 : r.right - r.width * 0.2;
        const y = axis === 'y' ? (side === 'before' ? r.top + r.height * 0.2 : r.bottom - r.height * 0.2) : r.top + r.height / 2;
        at(to, 'dragenter', x, y);
        at(to, 'dragover', x, y);
        await new Promise((res) => setTimeout(res, 150));
        const cls = to.className;
        if (hold) return cls;
        at(to, 'drop', x, y);
        at(from, 'dragend', x, y);
        return cls;
      },
      [a, b, typeof dst === 'string' ? dst : null, side, hold],
    );
    await page.waitForTimeout(700);
    return shown;
  };
  const release = (src) => src.evaluate((el) => el.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: window.__dt }))).catch(() => {});
  const undo = async () => {
    const toast = page.locator('.toast').filter({ hasText: 'quedó en su nuevo lugar' }).last();
    await toast.waitFor();
    await toast.locator('button', { hasText: 'Deshacer' }).click();
    await page.waitForTimeout(900);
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
    const scope = MR ? section('Sin grupo') : null;

    let before = await names(scope);
    check(`${layout}: sorted by name to start`, before.join() === 'Aldea,Bosque,[1.21.8] PVP' || before.join() === '[1.21.8] PVP,Aldea,Bosque', before.join());
    const last = before[before.length - 1];
    const first = before[0];
    // the line while it hovers
    const cls = await drag(card(last, scope), card(first, scope), 'before', true);
    check(`${layout}: a line shows where it lands`, /drop-before/.test(cls), cls);
    await page.screenshot({ path: path.join(out, `${layout}-line.png`) });
    await release(card(last, scope));
    await page.waitForTimeout(300);
    check(`${layout}: the line goes when the drag ends`, (await page.locator('.drop-before, .drop-after').count()) === 0);

    await drag(card(last, scope), card(first, scope), 'before');
    let now = await names(scope);
    check(`${layout}: dropped on the left half, it goes before`, now[0] === last && now[1] === first, now.join());
    let c = config();
    check(`${layout}: the order is Personalizado and saved`, c.librarySort === 'custom' && Array.isArray(c.libraryOrder) && c.libraryOrder.length >= 7, JSON.stringify({ s: c.librarySort, n: (c.libraryOrder || []).length }));
    await undo();
    now = await names(scope);
    c = config();
    check(`${layout}: Deshacer puts back the order there was`, now.join() === before.join() && c.librarySort === 'name', now.join() + ' ' + c.librarySort);

    await drag(card(first, scope), card(last, scope), 'after');
    now = await names(scope);
    check(`${layout}: dropped on the right half, it goes after`, now[now.length - 1] === first, now.join());
    // the sort menu says so
    if (MR) await page.locator('.mr-combo', { hasText: 'Ordenar por' }).first().click();
    else await page.locator('[aria-label="Ordenar"]').first().click();
    const checked = await page.locator('.menu-item:has(.menu-check)').allTextContents();
    check(`${layout}: Ordenar shows Personalizado`, checked.some((x) => x.includes('Personalizado')), checked.join('|'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    if (MR) {
      // a drop on a profile of another group moves it to that group, in place
      const fog = card('The Fog', section('Horror'));
      const target = card('[26.2] Vanilla', section('Vanilla'));
      await drag(fog, target, 'after');
      const v = await names(section('Vanilla'));
      check(`modrinth: dropped on a profile of another group, it joins the group in that place`, v.indexOf('The Fog') === v.indexOf('[26.2] Vanilla') + 1 && !(await names(section('Horror'))).includes('The Fog'), v.join());
      await undo();
      check(`modrinth: Deshacer takes it back to its group`, (await names(section('Horror'))).includes('The Fog') && !(await names(section('Vanilla'))).includes('The Fog'));
      // the group header still takes a drop
      await drag(card('Aldea', section('Sin grupo')), section('Horror').locator('.mr-group-head'), 'before');
      await page.waitForTimeout(500);
      check(`modrinth: a drop on a group still moves it there`, (await names(section('Horror'))).includes('Aldea'));
      await size(820, 640);
      await page.waitForTimeout(300);
      await drag(card('Bosque', section('Sin grupo')), card('[1.21.8] PVP', section('Sin grupo')), 'before', true);
      await page.screenshot({ path: path.join(out, `${layout}-line-820.png`) });
      await release(card('Bosque', section('Sin grupo')));
    } else {
      // inside a group, as a list, top or bottom half
      await page.locator('.group-card').filter({ hasText: 'Vanilla' }).first().click();
      await page.waitForSelector('.inst-card');
      await page.evaluate(() => window.havihub.call('app.updateConfig', { libraryView: 'list' }));
      await page.waitForSelector('.inst-row');
      await page.waitForTimeout(500);
      before = await names();
      const cls2 = await drag(card(before[0]), card(before[1]), 'after', true);
      check(`curseforge list: the line is under the row`, /drop-after/.test(cls2), cls2);
      await page.screenshot({ path: path.join(out, `${layout}-list-line.png`) });
      await release(card(before[0]));
      await drag(card(before[0]), card(before[1]), 'after');
      now = await names();
      check(`curseforge list: dropped on the bottom half, it goes under`, now.join() === [before[1], before[0]].join(), now.join());
      // out of the group still works
      await drag(card(before[0]), '.drop-out', 'before');
      await page.waitForTimeout(500);
      check(`curseforge: dropped out of the group, it leaves it`, !(await names()).includes(before[0]));
      await page.evaluate(() => window.havihub.call('app.updateConfig', { libraryView: 'grid' }));
      await page.locator('.lib-breadcrumb button, .lib-breadcrumb a').first().click();
      await page.waitForTimeout(600);
      // onto a group card still moves it there
      await drag(card('Aldea'), page.locator('.group-card').filter({ hasText: 'Horror' }).first(), 'before');
      await page.waitForTimeout(500);
      check(`curseforge: a drop on a group card still moves it there`, !(await names()).includes('Aldea'));
      await size(820, 640);
      await page.waitForTimeout(300);
      const n = await names();
      await drag(card(n[n.length - 1]), card(n[0]), 'before', true);
      await page.screenshot({ path: path.join(out, `${layout}-line-820.png`) });
      await release(card(n[n.length - 1]));
    }
    await size(1440);
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    check(`${layout}: ran without throwing`, false, String(e && e.stack ? e.stack : e).slice(0, 500));
    if (page) await page.screenshot({ path: path.join(out, `${layout}-error.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await run('curseforge');
await run('modrinth');
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
