// The look at a profile's mods before a game starts, in both layouts:
//   A: a mod with signs of malware is told, also with metadata of its own that
//      says it is from Modrinth; "No jugar" doesn't start the game
//   B: the same before a benchmark
//   C: the question about a site: blocking is the answer ready, and after three
//      sites not allowed the next one isn't asked
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-modcheck.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const yazl = require('yazl');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-modcheck'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

// a class with one text in it (a webhook's address)
function classWith(text) {
  const utf = (s) => Buffer.concat([Buffer.from([1, 0, s.length]), Buffer.from(s)]);
  const pool = [utf('a/B'), Buffer.from([7, 0, 1]), utf('java/lang/Object'), Buffer.from([7, 0, 3]), utf(text), Buffer.from([8, 0, 5])];
  return Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61, 0, pool.length + 1]), ...pool, Buffer.from([0, 0x21, 0, 2, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0])]);
}

const PROFILE = '26.2 Vanilla';

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-modcheck-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const mods = path.join(data, 'instances', PROFILE, 'minecraft', 'mods');
  fs.mkdirSync(path.join(mods, '.index'), { recursive: true });
  const jar = path.join(mods, 'sodium.jar');
  await new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    z.addBuffer(Buffer.from(JSON.stringify({ schemaVersion: 1, id: 'sodium', version: '1.0', name: 'Sodium' })), 'fabric.mod.json');
    z.addBuffer(classWith('https://discord.com/api/webhooks/1/x'), 'a/B.class');
    z.end();
    z.outputStream.pipe(fs.createWriteStream(jar)).on('close', resolve).on('error', reject);
  });
  const sha1 = crypto.createHash('sha1').update(fs.readFileSync(jar)).digest('hex');
  fs.writeFileSync(path.join(mods, '.index', 'sodium.pw.toml'), `filename = 'sodium.jar'\nname = 'Sodium'\nside = 'both'\n\n[download]\nhash = '${sha1}'\nhash-format = 'sha1'\nmode = 'url'\nurl = ''\n\n[update.modrinth]\nmod-id = 'AANobbMI'\nversion = 'v1'\n`);
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', privacy: { socialAutoload: false, socialAsked: true }, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_IMPORT_DIRS: '' },
  });
  const L = `[${layout}]`;
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setSize(1200, 900);
    });
    const shot = (name) => page.screenshot({ path: path.join(out, `${layout}-${name}.png`) });
    if (layout === 'modrinth') await page.locator('.mr-inst, .inst-card, .inst-row', { hasText: '[26.2] Vanilla' }).first().click();
    else {
      await page.waitForSelector('.inst-card, .group-card', { timeout: 20000 });
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
    }
    const running = () => page.evaluate(() => window.havihub.call('instances.running')).then((r) => (r && r.value) || []);

    // A: playing
    const play = layout === 'modrinth' ? page.locator('.mr-play-group .mr-btn.lg').first() : page.locator('.play-btn').first();
    const found = page.locator('.modal', { hasText: 'Revisa los mods de' });
    await play.click();
    await found.waitFor();
    const text = await found.innerText();
    check(`${L} A: a mod that says it is from Modrinth and isn't is told`, /sodium\.jar/.test(text) && /webhook/.test(text), text.replace(/\s+/g, ' ').slice(0, 200));
    await shot('a-found');
    await found.locator('button', { hasText: 'No jugar' }).click();
    await found.waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    check(`${L} A: and "No jugar" starts nothing`, !JSON.stringify(await running()).includes(PROFILE) && /Jugar/.test(await play.innerText()));

    // B: a benchmark
    await page.locator('[role="tab"]', { hasText: /^Avanzado$/ }).click();
    await page.locator('[role="tab"]', { hasText: /^Rendimiento$/ }).click();
    await page.locator('button', { hasText: /^Medir$/ }).click();
    await found.waitFor();
    check(`${L} B: a benchmark looks at the mods first`, /webhook/.test(await found.innerText()));
    await shot('b-bench');
    await found.locator('button', { hasText: 'No jugar' }).click();
    await found.waitFor({ state: 'detached' });
    check(`${L} B: and doesn't start`, !JSON.stringify(await running()).includes(PROFILE));

    // C: a site
    const asks = path.join(userData, 'sandbox', 'net', 'ask');
    const ask = (n) => {
      const req = `${n}`.padStart(16, 'a');
      fs.writeFileSync(path.join(asks, `${req}.tmp`), JSON.stringify({ profile: PROFILE, host: `site${n}.example`, port: 443 }));
      fs.renameSync(path.join(asks, `${req}.tmp`), path.join(asks, `${req}.req`));
      return path.join(asks, `${req}.ans`);
    };
    const site = page.locator('.modal', { hasText: 'quiere conectarse a un sitio' });
    for (let n = 1; n <= 3; n++) {
      ask(n);
      await site.filter({ hasText: `site${n}.example` }).waitFor();
      if (n === 1) {
        const ready = await page.evaluate(() => document.activeElement && document.activeElement.innerText.trim());
        const main = await site.locator('.btn-primary').innerText();
        check(`${L} C: blocking is the answer ready`, ready === 'Bloquear' && main.trim() === 'Bloquear', `${ready} / ${main}`);
        await shot('c-site');
      }
      await site.locator('button', { hasText: 'Bloquear' }).click();
      await site.waitFor({ state: 'detached' });
    }
    await page.getByText('se bloquean sin preguntar').first().waitFor();
    await shot('c-quiet');
    const answer = ask(4);
    for (let i = 0; i < 80 && !fs.existsSync(answer); i++) await page.waitForTimeout(100);
    check(`${L} C: after three, the next one is blocked without asking`, fs.existsSync(answer) && fs.readFileSync(answer, 'utf8') === 'deny' && (await site.count()) === 0);
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
