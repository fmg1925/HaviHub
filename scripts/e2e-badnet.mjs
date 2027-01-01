// The page when the internet is slow or gone, and when people click twice: late
// answers don't replace newer ones, nothing opens or installs twice, and who
// didn't answer is said in words.
//   xvfb-run -a node scripts/e2e-badnet.mjs [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `  ${extra}` : ''}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(layout) {
  const cf = layout === 'curseforge';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-badnet-'));
  const data = path.join(work, 'PrismLauncher');
  const user = path.join(work, 'userdata');
  const ctl = path.join(work, 'net.json');
  const net = (x) => fs.writeFileSync(ctl, JSON.stringify(x));
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const accounts = path.join(data, 'accounts.json');
  fs.writeFileSync(accounts, JSON.stringify({ ...JSON.parse(fs.readFileSync(accounts, 'utf8')), accounts: [] }));
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, privacy: { socialAsked: true, socialHidden: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_NET_CTL: ctl, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/slow-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const nav = (to) => page.click(cf ? `.top-tab[data-tour="${to}"]` : `.mr-navbtn[data-tour="${to}"]`);
  const texts = (sel) => page.$$eval(sel, (l) => l.map((e) => e.innerText));
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  try {
    await page.waitForSelector('.inst-card, .mr-inst');
    await page.$eval(cf ? '.card-play' : '.mr-jump-item .mr-btn', (b) => (b.click(), b.click()));
    await page.waitForSelector('.modal');
    await wait(500);
    check(`${layout}: Play twice with no account opens one window`, (await page.$$('.modal')).length === 1);
    await page.keyboard.press('Escape');

    // Modrinth's categories come after CurseForge was chosen
    net({ late: [['modrinth.com/v2/tag/category', 2500]] });
    await nav('browse');
    await page.click('.pills .pill:has-text("Modrinth")');
    await wait(200);
    await page.click('.pills .pill:has-text("CurseForge")');
    await wait(1000);
    const cats = cf ? '.cat-list .checkbox-label' : '.mr-filter .checkbox-label';
    const first = await texts(cats);
    await wait(2500);
    check(`${layout}: late categories don't replace the ones chosen`, first.length > 0 && String(first) === String(await texts(cats)));
    await page.click('.pills .pill >> nth=0');

    // the kind chosen in Discover is there on the way back; the last picture closes with Escape
    net({});
    await nav('discover');
    const kinds = cf ? '.discover .tab' : '.mr-discover .mr-tab';
    await page.click(`${kinds} >> nth=1`);
    await page.click('.disc-card >> nth=0');
    await page.click('.project-page .tab:has-text("Galería")');
    await page.click('.gallery-item >> nth=-1');
    await page.focus('.lightbox');
    await page.$eval('.lightbox', () => document.activeElement.blur());
    await page.keyboard.press('Escape');
    await wait(300);
    check(`${layout}: Escape closes a project's picture wherever the focus is`, !(await page.$('.lightbox')));
    await page.click('.back-link');
    await page.waitForSelector(kinds);
    check(`${layout}: back in Discover, the same kind`, (await page.$eval(`${kinds} >> nth=1`, (e) => e.className)).match(/active|on/) !== null);

    // no internet at all
    net({ down: ['https://'] });
    for (const to of ['servers', 'browse']) {
      await nav(to);
      if (to === 'browse') await page.fill(cf ? '.browse-filters .search input' : '.mr-browse .mr-search input', 'algo nuevo');
      await page.waitForSelector('.service-note, .banner.err', { timeout: 30000 });
      const said = (await texts('.service-note, .banner, .empty, .mr-empty')).join(' ');
      check(`${layout}: without internet, ${to} says it in words`, !/https?:|fetch failed/.test(said), said.replace(/\s+/g, ' ').slice(0, 120));
    }
  } catch (e) {
    check(`${layout}: no error`, false, e.stack);
  } finally {
    await app.close().catch(() => {});
  }
}

for (const layout of process.argv[2] ? [process.argv[2]] : ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `${failed} checks failed` : 'all ok');
process.exit(failed ? 1 : 0);
