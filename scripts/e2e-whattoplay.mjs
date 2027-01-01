// "¿Qué quiero jugar?", in both layouts: the button in Descubrir opens it; it
// asks what you like (up to three), how strong your PC is (already chosen
// from its memory) and who you play with; then modpacks that fit, each saying
// why, with its trust mark and Instalar. A heavy pack never leads on a modest
// PC. Every step at several window widths.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-whattoplay.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-whattoplay'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-wtp-'));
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
  let page;
  // the dialog inside the window, nothing sideways, every choice readable
  const fits = async (label, shot) => {
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await size(w, w < 900 ? 640 : 900);
      await page.waitForTimeout(250);
      const f = await page.evaluate(() => {
        const m = document.querySelector('.wtp-dialog');
        const r = m.getBoundingClientRect();
        const body = m.querySelector('.modal-body') || m;
        const items = [...m.querySelectorAll('.wtp-choice, .wtp-result')].map((x) => {
          const q = x.getBoundingClientRect();
          const s = x.querySelector('strong, .link-btn');
          return { inside: q.left >= r.left - 1 && q.right <= r.right + 1, name: s ? s.getBoundingClientRect().width : 0, clipped: s ? s.scrollWidth > s.clientWidth + 1 && !x.classList.contains('wtp-result') : false };
        });
        return { ok: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, noScrollX: body.scrollWidth <= body.clientWidth + 1, items };
      });
      check(`${layout} ${label} @${w}: fits, nothing cut`, f.ok && f.noScrollX && f.items.length > 0 && f.items.every((x) => x.inside && x.name >= 50 && !x.clipped), JSON.stringify(f).slice(0, 300));
      if (w === 820 && shot) await page.screenshot({ path: path.join(out, `${layout}-${shot}-820.png`) });
    }
    await size(1440);
    await page.waitForTimeout(250);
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
    if (MR) await page.locator('.mr-navbtn[aria-label="Descubrir"]').click();
    else await page.locator('button, a', { hasText: /^Descubrir$/ }).first().click();
    const cta = page.locator('.wtp-link');
    await cta.waitFor();
    check(`${layout}: the button is in Descubrir`, (await cta.textContent()).includes('¿Qué quiero jugar?'));
    await page.screenshot({ path: path.join(out, `${layout}-discover.png`) });
    await cta.click();
    const dlg = page.locator('.wtp-dialog');
    await dlg.waitFor();
    const next = dlg.locator('.modal-foot .btn-primary');

    // 1. what you like: up to three
    check(`${layout}: first question`, (await dlg.locator('.wtp-head h3').textContent()) === '¿Qué te gusta hacer?');
    check(`${layout}: can't go on with nothing chosen`, await next.isDisabled());
    for (const name of ['Aventura', 'Magia', 'Máquinas', 'Como el original']) await dlg.locator('.wtp-choice', { hasText: name }).click();
    const on = await dlg.locator('.wtp-choice.on strong').allTextContents();
    check(`${layout}: at most three (the first one gives way)`, on.length === 3 && !on.includes('Aventura'), on.join(', '));
    await dlg.locator('.wtp-choice', { hasText: 'Magia' }).click();
    await dlg.locator('.wtp-choice', { hasText: 'Máquinas' }).click();
    await dlg.locator('.wtp-choice', { hasText: 'Aventura' }).click();
    const on2 = await dlg.locator('.wtp-choice.on strong').allTextContents();
    check(`${layout}: a click undoes a choice`, on2.join(',') === 'Aventura,Como el original', on2.join(', '));
    await page.screenshot({ path: path.join(out, `${layout}-step1.png`) });
    await fits('step 1', 'step1');
    await next.click();

    // 2. the PC, already chosen from its memory
    check(`${layout}: second question`, (await dlg.locator('.wtp-head h3').textContent()) === '¿Cómo es tu PC?');
    const hint = (await dlg.locator('.wtp-hint').textContent()).trim();
    check(`${layout}: says the PC's memory`, /^Tu PC tiene \d+ GB de memoria\.$/.test(hint), hint);
    check(`${layout}: one already chosen`, (await dlg.locator('.wtp-choice.on').count()) === 1);
    await dlg.locator('.wtp-choice', { hasText: 'Gama baja' }).click();
    await fits('step 2');
    await next.click();

    // 3. who
    check(`${layout}: third question`, (await dlg.locator('.wtp-head h3').textContent()) === '¿Con quién vas a jugar?');
    await dlg.locator('.wtp-choice', { hasText: 'Con amigos' }).click();
    check(`${layout}: last step says where it goes`, (await next.textContent()).trim() === 'Ver recomendaciones');
    await next.click();

    // 4. results
    await dlg.locator('.wtp-result').first().waitFor({ timeout: 20000 });
    const titles = await dlg.locator('.wtp-result .link-btn').allTextContents();
    check(`${layout}: some modpacks`, titles.length >= 2 && titles.length <= 6, titles.join(' | '));
    check(`${layout}: each one once`, new Set(titles).size === titles.length);
    check(`${layout}: a heavy pack does not lead on a modest PC`, titles[0] !== 'All the Mods 10', titles[0]);
    const why = await dlg.locator('.wtp-result').first().locator('.wtp-tag').allTextContents();
    check(`${layout}: the first says why it fits`, why.length >= 1 && why.every((w) => ['Aventura', 'Como el original', 'Liviano', 'Para jugar con amigos'].includes(w)), why.join(', '));
    check(`${layout}: every result has its trust mark and Instalar`, (await dlg.locator('.wtp-result .trust-mark').count()) === titles.length && (await dlg.locator('.wtp-result .btn', { hasText: 'Instalar' }).count()) === titles.length);
    await page.screenshot({ path: path.join(out, `${layout}-results.png`) });
    await fits('results', 'results');

    // back to change the answers, then install the first one
    await dlg.locator('.modal-foot .btn', { hasText: 'Cambiar respuestas' }).click();
    check(`${layout}: "Cambiar respuestas" goes back`, (await dlg.locator('.wtp-head h3').textContent()) === '¿Con quién vas a jugar?');
    await next.click();
    await dlg.locator('.wtp-result').first().waitFor({ timeout: 20000 });
    const first = (await dlg.locator('.wtp-result .link-btn').first().textContent()).trim();
    await dlg.locator('.wtp-result').first().locator('.btn', { hasText: 'Instalar' }).click();
    await dlg.waitFor({ state: 'detached' });
    const toast = await page.locator('.toast', { hasText: first }).first().textContent({ timeout: 10000 }).catch(() => '');
    check(`${layout}: Instalar starts the modpack's install`, toast.includes(first), toast);
    // the card's name opens the page
    await cta.click();
    await dlg.waitFor();
    await dlg.locator('.wtp-choice', { hasText: 'Magia' }).click();
    for (let i = 0; i < 3; i++) await next.click();
    await dlg.locator('.wtp-result').first().waitFor({ timeout: 20000 });
    const name = (await dlg.locator('.wtp-result .link-btn').first().textContent()).trim();
    await dlg.locator('.wtp-result .link-btn').first().click();
    await page.waitForSelector('.project-head');
    check(`${layout}: a name opens its page`, (await page.locator('.project-head h1').textContent()).trim() === name, name);
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
