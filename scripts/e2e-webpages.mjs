// What a project's description and the pages inside it (YouTube's player) may
// do in the real app, and that Havi Hub's own pictures, the 3D skin, copying
// and its links go on working (src/main/app/web-guard.js, lib/richText.js).
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-webpages.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-web-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout: 'curseforge', welcomeDone: true, tourDone: true, privacy: { socialAsked: true, activityAsked: true, sealAccounts: false } }));
// a description with a big block of its own, a wide table and a video
const BODY = `<div class="modal-backdrop" id="root" style="position:fixed;inset:0;z-index:2147483647;background:#111">un cuadro grande</div>
<p style="text-align:center">centrado</p><p style="background:u\\72l(https://author.example/a.png)">a</p><p style="background-image:url(https://author.example/b.png)">b</p>
<table background="https://author.example/c.png"><tr><td>c</td></tr></table>
<p><a href="https://ok.example/sitio">Sitio del proyecto</a></p>
<table><tr>${'<td>una columna ancha</td>'.repeat(30)}</tr></table>
<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>`;
const mock = path.join(work, 'net.cjs');
fs.writeFileSync(
  mock,
  `const m = require(${JSON.stringify(path.join(root, 'scripts/mock-net.cjs'))});
module.exports = { ...m, fetch: async (url, opts) => {
  const r = await m.fetch(url, opts);
  if (!/\\/project\\/[^/?]+$/.test(String(url)) || r.status !== 200) return r;
  return new Response(JSON.stringify({ ...(await r.json()), body: ${JSON.stringify(BODY)} }), { status: 200, headers: { 'content-type': 'application/json' } });
} };`,
);
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: mock, HAVIHUB_TEST_CF_KEY: 'test-key' },
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.waitForSelector('.inst-card, .group-card');
  await app.evaluate(({ shell, session }) => {
    global.__opened = [];
    shell.openExternal = async (u) => global.__opened.push(u);
    session.defaultSession.protocol.handle('https', () => new Response('<!doctype html><title>player</title><video id="v"></video>', { headers: { 'content-type': 'text/html' } }));
  });
  const opened = () => app.evaluate(() => global.__opened.splice(0));
  const broken = () => page.evaluate(() => [...document.images].filter((i) => i.complete && !i.naturalWidth && i.src.startsWith('havihub:')).map((i) => i.src));
  check("the profiles' pictures show", (await broken()).length === 0, (await broken()).join(' '));

  // ---- the 3D skin: its picture is read by the page's own script
  await page.locator('.side-game').click();
  await page.locator('.top-tab', { hasText: 'Skins' }).click();
  await page.waitForSelector('canvas');
  await page.waitForTimeout(2500);
  // (its colors, in a screenshot: another skin gives another picture)
  const colors = async () => {
    const shot = (await page.locator('canvas').first().screenshot()).toString('base64');
    return page.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
      c.drawImage(img, 0, 0);
      const d = c.getImageData(0, 0, img.width, img.height).data;
      const seen = new Set();
      for (let i = 0; i < d.length; i += 4) seen.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
      return seen.size;
    }, shot);
  };
  const n = await colors();
  check('the 3D skin is drawn', n > 20, `${n} colors`);
  check('its pictures load', (await broken()).length === 0);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'skins.png') });

  // ---- copying, some time after the click
  await page.waitForTimeout(2500);
  check('the page copies text', (await page.evaluate(() => navigator.clipboard.writeText('hola').then(() => 'ok', (e) => e.name))) === 'ok' && (await app.evaluate(({ clipboard }) => clipboard.readText())) === 'hola');

  // ---- a description
  await page.evaluate(() => window.havihub.call('app.updateConfig', { discoverSource: 'modrinth' }));
  await page.locator('.top-tab', { hasText: 'Explorar' }).first().click();
  await page.locator('.proj-title', { hasText: /^Sodium$/ }).first().click();
  await page.waitForSelector('.markdown iframe.video-player');
  await page.waitForTimeout(800);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'project.png') });
  const over = await page.evaluate(() => {
    const at = (x, y) => Boolean(document.elementFromPoint(x, y)?.closest('.markdown'));
    const md = document.querySelector('.markdown').getBoundingClientRect();
    return { corner: at(20, 20), top: at(innerWidth / 2, 12), side: at(12, innerHeight / 2), wide: [...document.querySelectorAll('.markdown table')].at(-1).getBoundingClientRect().right <= md.right + 1, names: document.querySelectorAll('.markdown .modal-backdrop, .markdown #root').length };
  });
  const hidden = await page.evaluate(() => ({ asks: document.querySelector('.markdown').innerHTML.includes('author.example'), centered: getComputedStyle([...document.querySelectorAll('.markdown p')].find((p) => p.textContent === 'centrado')).textAlign }));
  check('it asks no server for what nobody sees, and keeps its look', !hidden.asks && hidden.centered === 'center', JSON.stringify(hidden));
  check('it stays inside its place', !over.corner && !over.top && !over.side && over.wide && over.names === 0, JSON.stringify(over));
  await page.evaluate(() => document.querySelector('.markdown div').remove());
  await opened();
  await page.locator('.markdown a', { hasText: 'Sitio del proyecto' }).click();
  await page.waitForTimeout(300);
  const links = await opened();
  check('its links open in the browser, once', links.length === 1 && links[0] === 'https://ok.example/sitio', links.join(' '));

  // ---- the player
  const player = page.frames().find((f) => f.url().startsWith('https://www.youtube.com/embed/'));
  check('the player is there', Boolean(player));
  const inside = await player.evaluate(async (p) => {
    const read = await fetch(`havihub://local/${encodeURIComponent(p)}`).then((r) => `read ${r.status}`, () => 'no');
    const picture = await new Promise((r) => {
      const i = new Image();
      i.onload = () => r('loads');
      i.onerror = () => r('no');
      i.src = 'havihub://app/static/icon.png';
    });
    const o = {};
    for (const name of ['geolocation', 'camera', 'clipboard-read']) o[name] = (await navigator.permissions.query({ name })).state;
    return { read, picture, permissions: Object.values(o).join(',') };
  }, path.join(data, 'icons', 'havihub-vanilla.png'));
  check("it can't read the person's files nor the app's", inside.read === 'no' && inside.picture === 'no', JSON.stringify(inside));
  check('it is given no permission', inside.permissions === 'denied,denied,denied', inside.permissions);
  await page.waitForTimeout(2200);
  await opened();
  await player.evaluate(() => void window.open('https://ok.example/solo'));
  await page.waitForTimeout(400);
  check("it can't open the browser by itself", (await opened()).length === 0);
  // a file to save, with a name like Havi Hub's own: only Havi Hub's page may
  const saves = async (where) => {
    const seen = app.evaluate(({ session }) => new Promise((ok) => {
      session.defaultSession.once('will-download', (e, item) => {
        ok(e.defaultPrevented ? 'refused' : `offered ${item.getFilename()}`);
        e.preventDefault();
      });
      setTimeout(() => ok('none'), 4000);
    }));
    await page.waitForTimeout(200);
    await where.evaluate(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['x']));
      a.download = 'havihub-tema.json';
      a.click();
    });
    return seen;
  };
  const byPlayer = await saves(player);
  check('it offers no file to save', byPlayer === 'refused', byPlayer);
  const byPage = await saves(page);
  check("Havi Hub's own page does", byPage === 'offered havihub-tema.json', byPage);
  await page.locator('.markdown iframe.video-player').scrollIntoViewIfNeeded();
  await player.evaluate(() => {
    document.body.innerHTML = '<a target="_blank" href="https://ok.example/ver" style="position:fixed;inset:0;background:#fff">Ver en YouTube</a>';
  });
  await page.waitForTimeout(600); // (a frame that has just moved: its clicks go to the page a moment)
  await page.locator('.markdown iframe.video-player').click();
  await page.waitForTimeout(400);
  const there = (await opened()).join(' ');
  check('a link of it, clicked, opens there', there === 'https://ok.example/ver', there);
  const full = await player.evaluate(() => {
    document.body.innerHTML = '<video id="v" style="position:fixed;inset:0;width:100%;height:100%"></video>';
    document.getElementById('v').onclick = (e) => e.target.requestFullscreen().then(() => (document.title = 'full'), (x) => (document.title = String(x)));
    return true;
  });
  await page.locator('.markdown iframe.video-player').click();
  await page.waitForTimeout(1200);
  check('a video goes to full screen', full && (await player.evaluate(() => document.title)) === 'full', await player.evaluate(() => document.title));
} catch (e) {
  console.error('FAILED', e.message.slice(0, 600));
  failed++;
}
await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
fs.rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
