// The profile page in the real app, at the widths people use: its header
// holds all it shows (a mod with notes adds a line of tags, and a long tab
// must not squeeze it), and the tabs start below it, in both layouts.
//   xvfb-run -a node scripts/e2e-simple.mjs [outDir] [curseforge|modrinth]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-simple'));
const LAYOUT = process.argv[3] || 'curseforge';
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-simple-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);

// the profile gets a mod Havi Hub's list has notes about (Essential)
const PROFILE = '1.21.8 PVP';
const NAME = '[1.21.8] PVP';
const profileDir = ['minecraft', '.minecraft'].map((d) => path.join(data, 'instances', PROFILE, d)).find((d) => fs.existsSync(d));
fs.mkdirSync(path.join(profileDir, 'mods'), { recursive: true });
await new Promise((resolve, reject) => {
  const zip = new (require('yazl').ZipFile)();
  zip.addBuffer(Buffer.from(JSON.stringify({ schemaVersion: 1, id: 'essential', version: '1.3.5', name: 'Essential' })), 'fabric.mod.json');
  zip.end();
  zip.outputStream.pipe(fs.createWriteStream(path.join(profileDir, 'mods', 'essential.jar'))).on('close', resolve).on('error', reject);
});
const userData = path.join(work, 'userdata');
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, language: 'es', layout: LAYOUT, themePreset: LAYOUT === 'modrinth' ? 'modrinth' : 'forge' }));

const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const WIDTHS = [1440, 1200, 1050, 950, 820];
const resize = (w, h = 900) =>
  app.evaluate(({ BrowserWindow }, [w, h]) => {
    const b = BrowserWindow.getAllWindows()[0];
    b.unmaximize();
    b.setContentSize(w, h);
  }, [w, h]);
const HEAD = LAYOUT === 'modrinth' ? '.mr-inst-head' : '.inst-header';

try {
  const page = await app.firstWindow();
  await resize(1440);
  await page.waitForSelector('.mr-inst, .inst-card', { timeout: 30000 });
  await page.waitForTimeout(800);
  const notice = page.locator('button', { hasText: /^Entendido$/ });
  if (await notice.count()) await notice.first().click();
  if (LAYOUT === 'modrinth') await page.locator('.mr-inst', { hasText: NAME }).first().click();
  else await page.locator('.inst-card', { hasText: NAME }).first().locator('.inst-card-img').click();
  await page.waitForSelector(HEAD, { timeout: 10000 });
  await page.waitForSelector(`${HEAD} .modnote`, { timeout: 10000 });

  // the header: everything in it ends inside it, and what follows starts below
  const header = () =>
    page.evaluate((sel) => {
      const h = document.querySelector(sel);
      const hb = h.getBoundingClientRect();
      let worst = null;
      for (const e of h.querySelectorAll('*')) {
        const b = e.getBoundingClientRect();
        if (!b.height || getComputedStyle(e).position === 'fixed') continue;
        if (b.bottom > hb.bottom + 1 && (!worst || b.bottom > worst.bottom)) worst = { cls: e.className && e.className.baseVal === undefined ? e.className : e.tagName, bottom: Math.round(b.bottom) };
      }
      let next = h.nextElementSibling;
      while (next && !next.getBoundingClientRect().height) next = next.nextElementSibling;
      return { bottom: Math.round(hb.bottom), worst, next: next ? Math.round(next.getBoundingClientRect().top) : null };
    }, HEAD);
  // the notes' tags under the profile's name: quiet (a tinted background,
  // no hard border), low, a count only when there is more than one, and
  // inside the header's text column without touching the name
  for (const w of WIDTHS) {
    await resize(w);
    await page.waitForTimeout(250);
    const tags = await page.evaluate((sel) => {
      const zoom = window.__zoom || 1;
      const head = document.querySelector(sel);
      const col = head.querySelector('.inst-header-titles, .mr-inst-head-text');
      const name = col.querySelector('h1, h2, .mr-inst-name');
      const cb = col.getBoundingClientRect();
      const nb = name.getBoundingClientRect();
      return [...head.querySelectorAll('.modnote')].map((e) => {
        const st = getComputedStyle(e);
        const b = e.getBoundingClientRect();
        const bg = st.backgroundColor.match(/[\d.]+/g).map(Number);
        return {
          text: e.innerText.trim(),
          height: b.height,
          border: st.borderTopStyle === 'none' || st.borderTopWidth === '0px' || (e.classList.contains('local') && st.borderTopStyle === 'dashed'),
          tinted: (bg.length > 3 ? bg[3] : 1) > 0 && !/^rgba?\(0, 0, 0, 0\)$/.test(st.backgroundColor),
          inside: b.left >= cb.left - 1 && b.right <= cb.right + 1,
          clear: b.top >= nb.bottom - 1 || b.bottom <= nb.top + 1,
        };
      });
    }, HEAD);
    const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    check(`tags at ${w}: a tinted background and no hard border`, tags.length && tags.every((x) => x.tinted && x.border), JSON.stringify(tags.map((x) => [x.text, x.tinted, x.border])));
    check(`tags at ${w}: 20px high at most on screen, no "· 1"`, tags.every((x) => x.height * zoom <= 20.5 && !/·\s*1$/.test(x.text)), JSON.stringify(tags.map((x) => [x.text, +(x.height * zoom).toFixed(1)])));
    check(`tags at ${w}: inside the header's text, clear of the name`, tags.every((x) => x.inside && x.clear), JSON.stringify(tags));
  }
  await resize(1440);

  for (const tab of ['Rendimiento', 'Historial', 'Seguridad']) {
    await page.locator('[role="tab"]', { hasText: new RegExp(`^${tab}`) }).first().click();
    await page.waitForTimeout(600);
    for (const w of WIDTHS) {
      await resize(w);
      await page.waitForTimeout(250);
      const h = await header();
      check(`${tab} at ${w}: the header holds what it shows, and the tabs start below it`, !h.worst && (h.next === null || h.next >= h.bottom), JSON.stringify(h));
    }
    await resize(1440);
    await page.screenshot({ path: path.join(out, `simple-header-${tab}-${LAYOUT}.png`) });
    // readable on screen (CSS size × the interface's zoom, 0.8 by default):
    // a section's description at 14px or more, nothing under 12.8px
    const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    const sizes = await page.evaluate((zoom) => {
      const tab = document.querySelector('.bench-tab, .history-tab, .safety-tab') || document.querySelector('.instance-page, .mr-inst-page');
      const small = [];
      const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent.trim();
        const e = n.parentElement;
        if (!text || !e.getClientRects().length) continue;
        const px = parseFloat(getComputedStyle(e).fontSize) * zoom;
        if (px < 12.75) small.push(`${px.toFixed(1)}px «${text.slice(0, 40)}»`);
      }
      const desc = [...tab.querySelectorAll('.bench-text')].map((e) => +(parseFloat(getComputedStyle(e).fontSize) * zoom).toFixed(1));
      const titles = [...tab.querySelectorAll('.bench-card h3')].map((e) => +(parseFloat(getComputedStyle(e).fontSize) * zoom).toFixed(1));
      return { small: [...new Set(small)].slice(0, 8), desc, titles };
    }, zoom);
    check(`${tab}: no text under 12.8px on screen`, !sizes.small.length, sizes.small.join(' | '));
    check(`${tab}: section titles larger than their descriptions`, sizes.titles.every((px) => px > Math.max(...sizes.desc, 0)), JSON.stringify(sizes.titles));
    check(`${tab}: section descriptions at 14px or more`, sizes.desc.every((px) => px >= 13.95), JSON.stringify(sizes.desc));
  }

  // Seguridad: a few clear sections, each with a title and one short line,
  // the network chosen right there
  await page.locator('[role="tab"]', { hasText: /^Seguridad/ }).first().click();
  await page.waitForSelector('.safety-tab .bench-card h3', { timeout: 10000 });
  await page.waitForTimeout(800);
  const safety = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.safety-tab .bench-card')];
    return {
      titles: cards.map((c) => c.querySelector('h3').innerText.trim()),
      lines: cards.flatMap((c) => [...c.querySelectorAll('.bench-text')].map((p) => p.innerText.trim())),
      all: document.querySelector('.safety-tab').innerText,
      netSelect: !!document.querySelector('.safety-tab .bench-card.safety-net .bench-head .select, .safety-tab .bench-card.safety-net .bench-head select, .safety-tab .bench-card.safety-net .bench-head [role="combobox"]'),
    };
  });
  check('Seguridad: its sections, in order', JSON.stringify(safety.titles.slice(0, 4)) === JSON.stringify(['Mods desconocidos', 'Avisos de sus mods', 'Vigilar lo que hacen los mods', 'Red del juego']), JSON.stringify(safety.titles));
  check('Seguridad: one short line per section (140 characters at most)', safety.lines.every((l) => l.length <= 140), JSON.stringify(safety.lines.filter((l) => l.length > 140).map((l) => l.length)));
  check('Seguridad: never "Havi Hub" as who does things', !/Havi Hub/.test(safety.all), (safety.all.match(/[^.]*Havi Hub[^.]*/) || [''])[0].slice(0, 120));
  check('Seguridad: the network is chosen in its own section', safety.netSelect);
  await page.screenshot({ path: path.join(out, `simple-safety-${LAYOUT}.png`), fullPage: true });
} catch (e) {
  console.error('FAILED', e.message.slice(0, 800));
  failed++;
}
await app.close().catch(() => {});
fs.rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
