// Switching between the Contenido subsections keeps everything in place: the
// header, the toolbar and the list don't move sideways or down, nothing blinks
// (no spinner, no list swapped for a loader) once a subsection was seen, and
// the header row with "+ Agregar contenido" stays inside the window at any size,
// in both layouts.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-steady.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-steady'));
fs.mkdirSync(out, { recursive: true });
const PROBE = process.env.PROBE === '1';

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout, lang = 'es') {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-st-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, language: lang, welcomeDone: true, tourDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_NO_MIN: '1' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    if (MR) {
      await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.mr-tabs');
      const tab = page.locator('.mr-tab', { hasText: lang === 'en' ? 'Content' : 'Contenido' });
      if (await tab.count()) await tab.click();
    } else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
    }
    await page.waitForTimeout(1500);
    const SUB = MR ? '.mr-ct-bar .mr-pill:not(.ghost)' : '.subtab';
    const subtab = (name) => page.locator(SUB, { hasText: new RegExp('^\\s*' + name) }).first();
    // where things sit
    const where = () =>
      page.evaluate((MR) => {
        const r = (sel) => {
          const e = document.querySelector(sel);
          if (!e) return null;
          const b = e.getBoundingClientRect();
          return { x: Math.round(b.left), y: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) };
        };
        const scrollers = [...document.querySelectorAll('*')]
          .filter((e) => {
            const s = getComputedStyle(e);
            return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1 && e.clientHeight > 200;
          })
          .map((e) => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')} ${e.offsetWidth - e.clientWidth}`);
        return {
          play: r(MR ? '.mr-play-group' : '.play-btn'),
          add: r(MR ? '.mr-ct-top' : '.add-content'),
          toolbar: r(MR ? '.mr-ct-bar' : '.content-toolbar'),
          list: r(MR ? '.mr-tr' : '.ctable-row, .ccard, .content-grid > *'),
          scrollers,
          vw: document.documentElement.clientWidth,
        };
      }, MR);
    const tabs = MR ? ['Mods', 'Data packs', 'Resource packs', 'Shaders', 'Mods'] : ['Mods', 'Data packs', 'Resource packs', 'Shaders', 'Mods'];
    let first = null;
    const near = (a, b) => (a === null || b === null ? true : Math.abs(a - b) <= 1);
    for (const name of tabs) {
      await subtab(name).click();
      await page.waitForTimeout(1200);
      const w = await where();
      if (PROBE) console.log(layout, name, JSON.stringify(w));
      await page.screenshot({ path: path.join(out, `${layout}-${lang}-${name.replace(/ /g, '')}.png`) });
      if (!first) {
        first = w;
        continue;
      }
      const g = (o, k) => (o ? o[k] : null);
      const moved = [
        ['Jugar', g(w.play, 'x'), g(first.play, 'x')],
        [MR ? 'la fila de arriba' : 'Agregar contenido', g(w.add, 'r'), g(first.add, 'r')],
        ['la barra', g(w.toolbar, 'y'), g(first.toolbar, 'y')],
        ['el borde derecho de la barra', g(w.toolbar, 'r'), g(first.toolbar, 'r')],
        ['la lista', g(w.list, 'y'), g(first.list, 'y')],
      ].filter(([, a, b]) => !near(a, b));
      check(`${layout} ${lang}: Mods → ${name} keeps everything in place`, !moved.length, moved.map(([n, a, b]) => `${n} ${b}→${a}`).join(', '));
    }
    // ---------------------------------------------------------------- no blinking
    // once a subsection was seen, going back shows it at once: no wheel, no list
    // that empties and fills again, no texts that change on their own
    const watch = async (go) => {
      await page.evaluate((MR) => {
        const host = () => document.querySelector(MR ? '.mr-content' : '.sub-content');
        const rows = () => [...document.querySelectorAll(MR ? '.mr-tr:not(.mr-th)' : '.ctable-row, .ccard')].map((r) => r.textContent).join('¦');
        window.__seen = [];
        window.__timer = setInterval(() => {
          const h = host();
          window.__seen.push({ spin: !!(h && h.querySelector('.spinner')), rows: h ? rows() : '' });
        }, 15);
      }, MR);
      await go();
      await page.waitForTimeout(1600);
      return page.evaluate(() => {
        clearInterval(window.__timer);
        const seen = window.__seen.slice(2); // the click itself
        const states = [];
        for (const x of seen) if (states[states.length - 1] !== x.rows) states.push(x.rows);
        return { spin: seen.some((x) => x.spin), changes: states.length - 1, n: seen.length };
      });
    };
    for (const name of ['Data packs', 'Mods', 'Resource packs', 'Mods']) {
      const r = await watch(() => subtab(name).click());
      check(`${layout} ${lang}: back to ${name} without blinking`, !r.spin && r.changes <= 1, `wheel ${r.spin}, list changed ${r.changes}× (${r.n} looks)`);
    }
    // to another tab of the profile and back
    const other = MR ? page.locator('.mr-tab', { hasText: lang === 'en' ? 'Screenshots' : 'Capturas' }) : page.locator('.tab', { hasText: lang === 'en' ? 'Screenshots' : 'Capturas' });
    const content = MR ? page.locator('.mr-tab', { hasText: lang === 'en' ? 'Content' : 'Contenido' }) : page.locator('.tab', { hasText: lang === 'en' ? 'Content' : 'Contenido' });
    await other.first().click();
    await page.waitForTimeout(800);
    const back = await watch(() => content.first().click());
    check(`${layout} ${lang}: back to Contenido without blinking`, !back.spin && back.changes <= 1, `wheel ${back.spin}, list changed ${back.changes}×`);

    // ---------------------------------------------------------------- any window size
    // (a tiling window manager on Linux lets the window get narrower than its minimum)
    await subtab('Mods').click();
    for (const [w, h] of [[1440, 900], [1200, 900], [1050, 800], [985, 1050], [950, 700], [820, 900], [700, 1000], [600, 700]]) {
      await size(w, h);
      await page.waitForTimeout(700);
      const bad = await page.evaluate((MR) => {
        const host = document.querySelector(MR ? 'main.mr-viewport' : '.page.instance-page');
        const box = host.getBoundingClientRect();
        const right = box.left + host.clientWidth + 1;
        const out = [];
        const scrollsX = (e) => {
          for (let p = e.parentElement; p && p !== host; p = p.parentElement) {
            const s = getComputedStyle(p);
            if (/(auto|scroll|hidden)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return true;
          }
          return false;
        };
        for (const e of host.querySelectorAll('button, a, input, .select, .tab, .subtab, .mr-pill, h1, h2, strong')) {
          const r = e.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (r.right > right && !scrollsX(e)) out.push(`${e.className || e.tagName} "${(e.textContent || '').trim().slice(0, 24)}" ${Math.round(r.right - right)}px`);
        }
        return { out: out.slice(0, 6), scrollX: host.scrollWidth > host.clientWidth + 1 };
      }, MR);
      check(`${layout} ${lang} ${w}x${h}: nothing sticks out on the right`, !bad.out.length && !bad.scrollX, bad.out.join(' | ') + (bad.scrollX ? ' [scrolls sideways]' : ''));
      await page.screenshot({ path: path.join(out, `${layout}-${lang}-${w}x${h}.png`) });
    }
  } finally {
    if (errors.length) console.log('page errors:', errors.slice(0, 3));
    await app.close().catch(() => {});
  }
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) for (const lang of ['es', 'en']) await run(layout, lang);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
