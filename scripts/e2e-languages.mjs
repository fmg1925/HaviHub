// Havi Hub in Portuguese: chosen in Ajustes, and by itself on a computer that
// is in Portuguese. Every page says it in Portuguese, none of them with a text
// left in Spanish, and nothing goes out of its place at any width.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-languages.mjs [layout] [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUTS = ['curseforge', 'modrinth'].filter((l) => !['curseforge', 'modrinth'].includes(process.argv[2]) || process.argv[2] === l);
const out = process.argv[3] || '';
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (what, ok, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};
const read = (l) => JSON.parse(/\{[\s\S]*\}/.exec(fs.readFileSync(path.join(root, `src/renderer/lib/i18n-${l}.js`), 'utf8'))[0]);
const PT = read('pt');
// texts of the interface that are said another way in Portuguese (one without
// values, and that isn't the Portuguese of another)
const said = new Set(Object.values(PT));
const SPANISH = Object.keys(PT).filter((k) => PT[k] !== k && !said.has(k) && !k.includes('{') && k.length > 3 && k !== 'Español'); // (a language is called as it calls itself)

for (const layout of LAYOUTS) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-lang-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=pt-BR', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR', HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'k', HAVIHUB_FAKE_DATE: '2026-06-15T12:00:00' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const shot = async (n) => out && page.screenshot({ path: path.join(out, `${layout}-${n}.png`) });
  const wait = (ms) => page.waitForTimeout(ms);
  const left = async (where) => {
    await wait(500);
    const texts = await page.evaluate(() => {
      const o = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) o.push(w.currentNode.textContent.trim());
      for (const e of document.querySelectorAll('[aria-label],[title],[placeholder],[data-tip]')) for (const a of ['aria-label', 'title', 'placeholder', 'data-tip']) if (e.getAttribute(a)) o.push(e.getAttribute(a).trim());
      return o.filter(Boolean);
    });
    const bad = [...new Set(texts.filter((x) => SPANISH.includes(x)))];
    check(`${layout}: ${where}, all in Portuguese`, texts.length > 5 && !bad.length, bad.slice(0, 6).join(' | '));
    await shot(where.replace(/\W+/g, '-'));
  };
  const fits = async (where) => {
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].setSize(x, 800), w);
      await wait(200);
      const bad = await page.evaluate(() =>
        [...document.querySelectorAll('button, .toolbar > *, .mr-toolbar > *, .top-tabs > *, .settings-item, .field > *')]
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.sidebar, .side-btn, .side-game, .gallery-days, .carousel, [class*=row-scroll], .ie-bgs') && (r.right > innerWidth + 1 || (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX === 'visible' && e.tagName === 'BUTTON'));
          })
          .map((e) => `${e.className || e.tagName}: ${e.innerText.slice(0, 30)}`)
          .slice(0, 4),
      );
      check(`${where} fits at ${w}`, !bad.length, bad.join(' | '));
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  };
  try {
    await page.waitForSelector('.page, .mr-page', { timeout: 30000 });
    const T = (k) => PT[k];
    const go = async (n) => {
      await (layout === 'curseforge' ? page.locator('.top-tabs').getByText(T(n), { exact: true }) : page.getByRole('button', { name: T(n), exact: true })).first().click();
    };
    await left('the start');
    await fits('the start');
    for (const n of layout === 'curseforge' ? ['Descubrir', 'Explorar', 'Servidores', 'Capturas', 'Skins'] : ['Servidores', 'Capturas', 'Skins']) {
      await go(n);
      await left({ Descubrir: 'discover', Explorar: 'browse', Servidores: 'servers', Capturas: 'pictures', Skins: 'skins' }[n]);
    }
    await page.getByRole('button', { name: T('Ayuda'), exact: true }).first().click();
    await left('help');
    await page.getByRole('button', { name: T('Ajustes'), exact: true }).first().click();
    await page.waitForSelector('.settings-item');
    const n = await page.locator('.settings-item').count();
    for (let i = 0; i < n; i++) {
      await page.locator('.settings-item').nth(i).click();
      await left(`settings ${i + 1}`);
    }
    await fits('settings');
    // found by its Portuguese name, and the language changed there
    await page.locator('.settings-search input, .settings-nav input').first().fill('idioma');
    check('a setting is found in Portuguese', (await page.locator('.settings-nav').first().innerText()).includes(T('Idioma de Havi Hub')));
    await page.locator('.settings-nav').first().getByText(T('Idioma de Havi Hub'), { exact: true }).click();
    const offered = await page.locator('.lang-list').innerText();
    check('the three languages are offered', ['Español', 'English', 'Português (Brasil)'].every((x) => offered.includes(x)), offered.replace(/\s+/g, ' '));
    await page.locator('.lang-item', { hasText: 'Español' }).click();
    await wait(400);
    check('and it changes at once', (await page.locator('body').innerText()).includes('Idioma de Havi Hub'));
  } catch (e) {
    check(`${layout}: went through`, false, String(e.message).split('\n').slice(0, 4).join(' '));
    await shot('error').catch(() => {});
  }
  await app.close().catch(() => {});
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
