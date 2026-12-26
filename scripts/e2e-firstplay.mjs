// From the first start to a game open, as someone new, in both layouts: the
// welcome ends in "¿Cómo quieres empezar?", with no tour and no other notice
// over it; one click makes a profile with the newest Minecraft, asks for the
// sign-in and, once signed in, starts the game without another click. Closing
// the sign-in starts nothing, and Jugar asks for it again.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-firstplay.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-firstplay'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-fp-'));
  const fixtures = path.join(work, 'fixtures');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), fixtures]);
  // the engine: its sign-in gives an account (unless told not to), and the
  // rest of its starts are games, written down in games.log
  const engine = path.join(work, 'engine');
  fs.writeFileSync(
    engine,
    `#!/bin/sh
case "$*" in
  *__havihub_login__*)
    sleep 1
    [ -e "${work}/closes" ] || cp "${fixtures}/accounts.json" "$2/accounts.json"
    sleep 5 ;;
  *) echo "$@" >> "${work}/games.log"; sleep 4 ;;
esac
`,
  );
  fs.chmodSync(engine, 0o755);
  const games = () => (fs.existsSync(path.join(work, 'games.log')) ? fs.readFileSync(path.join(work, 'games.log'), 'utf8').trim().split('\n') : []);
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: path.join(work, 'data'), HAVIHUB_PRISM_EXE: engine, HAVIHUB_IMPORT_DIRS: '', HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  let page;
  const shot = (name) => page.screenshot({ path: path.join(out, `${layout}-${name}.png`) });
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 720));
    await page.waitForSelector('.welcome-hello', { timeout: 30000 });
    await page.locator('.welcome .lp-go').click();
    await page.locator('.lp-choice', { hasText: layout === 'modrinth' ? 'Estilo Modrinth' : 'Estilo CurseForge' }).click();
    await page.locator('.welcome .lp-go').click();
    await page.waitForSelector('.welcome', { state: 'detached', timeout: 30000 });
    await page.waitForSelector('.start');
    await page.waitForTimeout(1500);
    await shot('1-start');
    check(`${layout}: the welcome ends asking how to start`, (await page.locator('.start-way').count()) === 3);
    check(`${layout}: with no tour, dialog nor notice over it`, (await page.locator('.tour-card, .modal, .season-notice').count()) === 0);
    check(`${layout}: and nothing to sort or filter yet`, (await page.locator('[data-tour="filter"]').count()) === 0);
    const main = await page.locator('.start-way.main strong').innerText();
    check(`${layout}: the first way names the newest Minecraft`, /^Jugar Minecraft \d/.test(main), main);

    // the sign-in window closed without signing in: nothing starts
    fs.writeFileSync(path.join(work, 'closes'), '');
    await page.locator('.start-way.main').click();
    await page.waitForSelector('.add-account');
    await page.waitForTimeout(500);
    await shot('2-sign-in');
    check(`${layout}: the sign-in is asked for before the game`, (await page.locator('.modal').innerText()).includes('Inicia sesión para jugar') && games().length === 0);
    await page.locator('.add-account .btn-primary').click();
    await page.waitForSelector('.add-account-wait');
    await page.locator('.add-account .btn', { hasText: 'Cancelar' }).click();
    await page.waitForSelector('.modal', { state: 'detached' });
    await page.waitForTimeout(1500);
    check(`${layout}: without signing in, no game`, games().length === 0);

    // Jugar again, signing in this time
    fs.rmSync(path.join(work, 'closes'));
    await page.locator('button', { hasText: /^\s*Jugar\s*$/ }).first().click();
    await page.locator('.add-account .btn-primary').click();
    for (let i = 0; i < 60 && !games().length; i++) await page.waitForTimeout(250);
    await page.waitForTimeout(300);
    await shot('3-playing');
    const started = games();
    check(`${layout}: signed in, the game starts by itself, once`, started.length === 1 && /--launch \S*26|--launch Minecraft/.test(started[0]), started.join(' | '));
    check(`${layout}: with the account that signed in`, /--profile havikun/.test(started[0] || ''));
    const toast = await page.locator('.toast', { hasText: 'La primera vez' }).allInnerTexts();
    check(`${layout}: and says the first time takes longer`, toast.length === 1 && toast[0].includes('Minecraft'), toast.join(' | '));
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    check(`${layout}: ran without throwing`, false, String(e && e.stack ? e.stack : e).slice(0, 500));
    if (page) await shot('error').catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await Promise.all(['curseforge', 'modrinth'].map(run));
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
