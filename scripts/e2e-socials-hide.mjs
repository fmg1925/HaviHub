// Hiding Havikun's channels from the Home page (Ajustes → Privacidad), in both
// layouts, each with its own app and data, at the same time: the channels leave
// the page and nothing connects to them, also after a restart and even if they
// were set to load on their own; shown again, that choice is back.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-socials-hide.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-socials-hide'));
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-socials-hide-'));

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

// stand-in for the networks' embeddable pages (X, Instagram, TikTok)
const socialSite = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<body style="margin:0;background:#fff;font:14px sans-serif"><p style="padding:12px">perfil</p></body>');
});
await new Promise((r) => socialSite.listen(0, '127.0.0.1', r));
const socialOrigin = `http://127.0.0.1:${socialSite.address().port}`;

const SOCIAL_HOSTS = /^(www\.youtube\.com|youtube\.com|gql\.twitch\.tv|www\.twitch\.tv|linktr\.ee)\//;
const asked = (log) =>
  fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter((l) => SOCIAL_HOSTS.test(l))
    : [];
const configOf = (userData) => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));

async function launch(userData, data, log) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: {
      ...process.env,
      HAVIHUB_USER_DATA: userData,
      HAVIHUB_PRISM_DIR: data,
      HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'),
      HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
      HAVIHUB_MOCK_LOG: log,
      HAVIHUB_SOCIAL_TEST: socialOrigin,
      HAVIHUB_TEST_CF_KEY: 'test-key',
      HAVIHUB_IMPORT_DIRS: '',
    },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1536, 864);
    w.center();
  });
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`), clip: { x: 0, y: 0, width: 1536, height: 864 } });
  return { app, page, shot };
}

async function hideAndShow(layout) {
  const tag = layout;
  const userData = path.join(work, `${layout}-userdata`);
  const log = path.join(work, `${layout}.log`);
  const data = path.join(work, `${layout}-data`, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const column = layout === 'modrinth' ? '.mr-socials' : '.cf-socials';
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(
    path.join(userData, 'config.json'),
    JSON.stringify({
      closeToTray: false,
      importPromptDone: true,
      welcomeDone: true,
      layout,
      themePreset: layout === 'modrinth' ? 'modrinth' : 'forge',
      seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))),
      privacy: { socialAutoload: true, socialAsked: true },
    }),
  );
  const openPrivacy = async (page) => {
    await page.locator('[aria-label="Ajustes"]').first().click();
    await page.locator('.settings-item', { hasText: 'Privacidad' }).click();
    const section = page.locator('.set-section', { has: page.locator('h3', { hasText: 'Redes de Havikun en Inicio' }) });
    await section.waitFor();
    return section;
  };
  const hideSwitch = (section) => section.locator('.field', { hasText: 'Ocultarlas de Inicio' }).locator('[role="switch"]');
  const goHome = (page) => page.locator('[aria-label="Inicio"]').first().click();
  let run = await launch(userData, data, log);
  try {
    await goHome(run.page);
    await run.page.waitForSelector(`${column} .mr-social`, { timeout: 30000 });
    const section = await openPrivacy(run.page);
    await hideSwitch(section).click();
    for (let i = 0; i < 30 && configOf(userData).privacy.socialHidden !== true; i++) await run.page.waitForTimeout(100);
    check(`${tag}: hiding them is saved`, configOf(userData).privacy.socialHidden === true && configOf(userData).privacy.socialAutoload === true);
    await section.locator('.field', { hasText: 'Cargarlas automáticamente' }).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    check(`${tag}: hidden, whether they load on their own is not offered`, (await section.locator('.field', { hasText: 'Cargarlas automáticamente' }).count()) === 0);
    await run.shot(`${layout}-1-settings`);
    await run.app.close();
    fs.rmSync(log, { force: true });

    run = await launch(userData, data, log);
    await goHome(run.page);
    await run.page.waitForSelector(layout === 'modrinth' ? '.mr-sidebar' : '.home-main', { timeout: 30000 });
    // the live check would have run 4 s after the panel showed
    await run.page.waitForTimeout(7000);
    check(`${tag}: after a restart they are still gone`, (await run.page.locator('.mr-social, .mr-support').count()) === 0 && (await run.page.locator(column).count()) === 0);
    check(`${tag}: nothing connected to the channels`, asked(log).length === 0, asked(log).join(', '));
    if (layout === 'curseforge') {
      const [cols, main] = await Promise.all(['.home-cols', '.home-main'].map((q) => run.page.locator(q).evaluate((el) => el.getBoundingClientRect().width)));
      check(`${tag}: the home page takes their place`, Math.abs(cols - main) < 2, `${main} of ${cols}`);
    }
    await run.shot(`${layout}-2-home`);

    await hideSwitch(await openPrivacy(run.page)).click();
    for (let i = 0; i < 30 && configOf(userData).privacy.socialHidden !== false; i++) await run.page.waitForTimeout(100);
    await run.page.locator('.mr-settings-close, .settings-close').first().click();
    await run.page.waitForSelector('.mr-social-livedot', { timeout: 15000 });
    check(`${tag}: shown again, they are back and load on their own as before`, (await run.page.locator(`${column} .mr-social`).count()) === 6);
  } catch (e) {
    check(`${tag}: ${e.message.split('\n')[0]}`, false);
    await run.shot(`${layout}-failure`).catch(() => {});
  } finally {
    await run.app.close().catch(() => {});
  }
}

await Promise.all(['modrinth', 'curseforge'].map(hideAndShow));

socialSite.close();
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
