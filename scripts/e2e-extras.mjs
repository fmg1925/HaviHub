// The mods of every profile updated together, what takes room on the disk, the
// videos the mods exported next to the screenshots, and the year played.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-extras.mjs [layout] [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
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
// a second of a webm the page plays (VP8, 64 x 36)
const CLIP = path.join(root, 'tests', 'fixtures', 'clip.webm');

for (const layout of LAYOUTS) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-extras-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const user = path.join(work, 'userdata');
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout }));
  const insts = path.join(data, 'instances');
  const mc = (n) => [path.join(insts, n, 'minecraft'), path.join(insts, n, '.minecraft')].find((d) => fs.existsSync(d));
  const played = 'Survival 1.20.1';
  // games of the year, from the logs (the fixtures bring one more, of 4 minutes)
  fs.mkdirSync(path.join(mc(played), 'logs'), { recursive: true });
  for (const [day, from, to] of [['2026-02-03', '18', '21'], ['2026-02-04', '18', '20'], ['2026-02-05', '20', '23'], ['2026-05-01', '10', '11']]) {
    const f = path.join(mc(played), 'logs', `${day}-1.log.gz`);
    fs.writeFileSync(f, zlib.gzipSync(`[${from}:00:00] [main/INFO]: a\n[${to}:00:00] [main/INFO]: b\n`));
    fs.utimesSync(f, new Date(`${day}T23:30:00`), new Date(`${day}T23:30:00`));
  }
  // videos, in <Videos>/Havi Hub/<profile>
  const videos = path.join(work, 'Videos');
  fs.mkdirSync(path.join(videos, 'Havi Hub', played), { recursive: true });
  fs.copyFileSync(CLIP, path.join(videos, 'Havi Hub', played, 'jefe final.webm'));
  fs.writeFileSync(path.join(videos, 'Havi Hub', played, 'viejo.avi'), 'RIFF');
  // a Java nobody uses
  fs.mkdirSync(path.join(user, 'java', 'temurin-11', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(user, 'java', 'temurin-11', 'bin', 'java'), Buffer.alloc(3 << 20));

  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'k', HAVIHUB_FAKE_DATE: '2026-06-15T12:00:00' },
  });
  await app.evaluate(({ app: a, shell }, dir) => {
    a.setPath('videos', dir);
    globalThis.trashed = [];
    shell.trashItem = async (p) => {
      globalThis.trashed.push(p);
      process.getBuiltinModule('fs').rmSync(p, { recursive: true, force: true });
    };
  }, videos).catch(() => {});
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const shot = async (n) => out && page.screenshot({ path: path.join(out, `${layout}-${n}.png`) });
  const wait = (ms) => page.waitForTimeout(ms);
  const more = async (name) => {
    await page.locator('.header-more, [aria-label="Más opciones"], [title="Más opciones"]').first().click();
    await page.getByText(name, { exact: true }).click();
  };
  try {
    await page.waitForSelector('.page, .mr-page', { timeout: 30000 });

    // ---- the year
    await more('Tu año en Minecraft');
    await page.waitForSelector('.year');
    const year = await page.locator('.year').innerText();
    check(`${layout}: the year adds up what the logs say`, /^9,1\s/.test(year) && year.includes('5 partidas en 5 días') && year.includes('3 días seguidos') && year.includes(played), year.replace(/\s+/g, ' ').slice(0, 160));
    await wait(400);
    await shot('year');
    for (const w of [1440, 1050, 820]) {
      await app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].setSize(x, 800), w);
      await wait(250);
      const bad = await page.evaluate(() => {
        const m = document.querySelector('.year').getBoundingClientRect();
        return [...document.querySelectorAll('.year *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > m.right + 1 || r.left < m.left - 1); }).length;
      });
      check(`and it fits at ${w}`, bad === 0, bad ? String(bad) : '');
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.locator('.modal .btn-primary').click();

    // ---- the mods of every profile
    for (const [projectId, versionId] of [['EsAfCjCV', 'EsAfCjCV-2-26_2'], ['AANobbMI', 'AANobbMI-1-26_2']]) {
      const r = await page.evaluate((o) => window.havihub.call('platforms.install', o), { source: 'modrinth', projectId, versionId, instanceId: '26.2 Vanilla', type: 'mod' });
      if (!r.ok) throw new Error(r.error.message);
    }
    await more('Actualizar los mods de todos los perfiles…');
    await page.waitForFunction(() => document.querySelector('.modal .ua-note'), null, { timeout: 40000 });
    const rows = await page.locator('.ua-row').count();
    check('it finds the mods with a newer version', rows > 0, (await page.locator('.ua-list').innerText()).replace(/\s+/g, ' ').slice(0, 200));
    await page.locator('.ua-count').first().click();
    await shot('updateall');
    const button = page.locator('.modal .btn-primary');
    const label = await button.innerText();
    const before = await page.evaluate(async () => {
      const list = (await window.havihub.call('instances.list')).value.instances;
      return Promise.all(list.map(async (i) => [i.id, (await window.havihub.call('history.list', i.id)).value]));
    });
    await button.click();
    await page.waitForSelector('.ua-list', { state: 'detached', timeout: 40000 });
    await wait(500);
    const after = await page.evaluate(async () => {
      const list = (await window.havihub.call('instances.list')).value.instances;
      return Promise.all(list.map(async (i) => [i.id, (await window.havihub.call('history.list', i.id)).value]));
    });
    check('and updates them, each profile with its point in the history first', JSON.stringify(before) !== JSON.stringify(after) && /"reason":"update"/.test(JSON.stringify(after)), label);
    await shot('updated');
    for (let i = 0; i < 3 && (await page.locator('.modal').count()); i++) await page.keyboard.press('Escape');

    // ---- the videos
    const go = layout === 'curseforge' ? page.locator('.top-tabs').getByText('Capturas', { exact: true }) : page.getByRole('button', { name: 'Capturas', exact: true });
    await go.first().click();
    await page.waitForSelector('.gallery-video-mark');
    check('the exported videos are among the screenshots', (await page.locator('.gallery-video-mark').count()) === 2);
    await page.locator('.gf-kind').click();
    await page.getByText('Solo videos', { exact: true }).click();
    await wait(300);
    check('and can be looked at alone', (await page.locator('.gallery-shot').count()) === 2 && (await page.locator('.gallery-day-count').first().textContent()) === '2 vídeos');
    // and in the profile they are of, next to its own screenshots
    await page.evaluate((id) => window.havihub.call('instances.list').then((r) => localStorage.setItem('havihub.route', JSON.stringify({ page: 'instance', id: (Array.isArray(r.value) ? r.value : r.value.instances).find((x) => x.name === id).id, tab: 'screenshots' }))), played);
    const here = await page.evaluate(() => localStorage.getItem('havihub.route'));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].loadURL('havihub://app/index.html?tab#resume'));
    await page.waitForSelector('.shots-tab .shot', { timeout: 15000 });
    check("the profile's own tab has its videos too", (await page.locator('.shots-tab .gallery-video-mark').count()) === 2, here);
    await page.evaluate(() => localStorage.setItem('havihub.route', JSON.stringify({ page: 'screenshots' })));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].loadURL('havihub://app/index.html?all#resume'));
    await page.waitForSelector('.gallery-shot');
    await page.locator('.gf-kind').click();
    await page.getByText('Solo videos', { exact: true }).click();
    await shot('videos');
    await page.locator('.gallery-shot', { has: page.locator('video') }).first().click();
    await page.waitForFunction(() => document.querySelector('.lightbox video') && document.querySelector('.lightbox video').currentTime > 0.2);
    check('one plays right there', true);
    await shot('video');
    const code = await page.evaluate(async () => {
      const u = document.querySelector('.lightbox video').src;
      return [await fetch(u, { headers: { Range: 'bytes=0-9' } }).then((r) => r.status), await fetch(u.replace(/[0-9a-f]{20}$/, '0'.repeat(20))).then((r) => r.status)];
    });
    check('it is given in parts, and nothing that is not of the list', code.join() === '206,404', code.join());
    await page.keyboard.press('Escape');
    await page.locator('.gallery-shot', { has: page.locator('.gallery-video-name') }).click();
    check('one that the page can’t play is offered to the person’s player', await page.getByRole('button', { name: 'Ver en tu reproductor' }).isVisible());
    await page.keyboard.press('Escape');

    // ---- the disk
    await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
    await page.locator('.settings-item', { hasText: 'Descargas' }).click();
    await page.getByRole('button', { name: 'Ver qué ocupa espacio' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.space-row').length >= 5 && document.querySelector('.space-list').getAttribute('aria-busy') === 'false');
    check('each profile says what it takes', /[KM]B/.test(await page.locator('.space-list').innerText()), (await page.locator('.space-list').innerText()).replace(/\s+/g, ' ').slice(0, 120));
    await page.locator('.space-list').scrollIntoViewIfNeeded();
    await wait(300);
    await shot('space');
    const free = async (what) => {
      await page.locator('.field, .setting-row', { hasText: what }).last().getByRole('button', { name: /Liberar/ }).click();
      await page.locator('.modal').getByRole('button', { name: 'Eliminar' }).click();
      await page.waitForFunction((w) => ![...document.querySelectorAll('.settings-content *, .modal *')].some((e) => e.children.length === 0 && e.textContent === w), what);
    };
    await free('Versiones de Java que ningún perfil usa');
    check('a Java nobody uses goes', !fs.existsSync(path.join(user, 'java', 'temurin-11')));
    await free('Logs de hace más de dos semanas');
    const trashed = await app.evaluate(() => globalThis.trashed.length);
    check('the old logs go to the trash', trashed === 4 && !fs.readdirSync(path.join(mc(played), 'logs')).some((n) => n.endsWith('.gz')), String(trashed));
    const y = await page.evaluate(async () => (await window.havihub.call('year.get', 2026)).value.stats.ms / 3600000);
    check('and the year still has its hours', y > 9 && y < 9.1, String(y));
  } catch (e) {
    check(`${layout}: went through`, false, String(e.message).split('\n').slice(0, 4).join(' '));
    await shot('error').catch(() => {});
  }
  await app.close().catch(() => {});
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
