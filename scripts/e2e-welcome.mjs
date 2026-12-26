// The first start. A new installation gets the welcome, which covers the
// whole window (nothing of the app shows behind it). It asks only for the
// layout: what mods do is noted in every profile and Havikun's channels load
// only when opened, without asking; no instance is needed. Then it waits for
// the game's files to draw its title and grass block from, and the library asks how to start (the tour, only with profiles to show).
//   A: no game on the computer, Mojang out of reach at first, then the
//      download is retried. A later start, still with no instance: no welcome.
//   C: a later start that finds no game files: only the welcome's last step.
//   B: the game already installed: the layout, and straight into the app (no
//      waiting step); quitting before choosing starts again from the greeting;
//      a choice made before about the channels stays.
//   E: a new start over instances that are already there: no dialog over the
//      welcome, nor after it.
//   F: the window's X and Alt+F4 close Havi Hub without asking anything, and
//      save nothing about what the X does (it closes unless Ajustes says otherwise).
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-welcome.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const { clientJar } = require('./mc-standins.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-welcome'));
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-welcome-'));
// a Prism Launcher with instances (its stand-in executable runs the tests)
const oldPrism = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), oldPrism]);
// the game's client .jar, with stand-ins for the pictures Havi Hub draws from
// it (scripts/mc-standins.cjs)
const gameJar = (dir) => path.join(dir, 'libraries', 'com', 'mojang', 'minecraft', '26.2', 'minecraft-26.2-client.jar');

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const configOf = (userData) => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));

async function launch(env) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    // HAVIHUB_SOCIAL_ASK, HAVIHUB_ACTIVITY_ASK: nothing said yet about Havikun's
    // channels nor about what mods do (the other tests start answered)
    env: { ...process.env, HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_PRISM_EXE: path.join(oldPrism, 'prismlauncher'), HAVIHUB_IMPORT_DIRS: '', HAVIHUB_SOCIAL_ASK: '1', HAVIHUB_ACTIVITY_ASK: '1', ...env },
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

// Whether what the app has at that element's place is hidden under the welcome
async function covered(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return 'missing';
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(top && top.closest('.welcome'));
  }, selector);
}

// The game's pictures in the app: its title, and the grass block drawn from the game (150×150)
async function originals(page) {
  return page.evaluate(() => {
    const logo = document.querySelector('.mc-logo');
    const grass = document.querySelector('img.brand-minecraft');
    return {
      title: Boolean(logo && logo.naturalWidth > 0 && /^data:image\/png/.test(logo.src)),
      grass: Boolean(grass && grass.naturalWidth === 150 && grass.naturalHeight === 150 && /^data:image\/png/.test(grass.src)),
    };
  });
}

// the layout step: chosen, then "Continuar"
async function chooseLayout(page, name) {
  await page.waitForSelector('.welcome-hello', { timeout: 30000 });
  await page.locator('.welcome .lp-go', { hasText: 'Empezar' }).click();
  await page.waitForSelector('.welcome-layout .lp-choice');
  await page.locator('.lp-choice', { hasText: name }).click();
  await page.locator('.welcome .lp-go', { hasText: 'Continuar' }).click();
}

// whether the waiting step ("Preparando Minecraft") shows from now on
const watchPrepare = (page) =>
  page.evaluate(() => {
    window.__sawPrepare = false;
    new MutationObserver(() => {
      if (document.querySelector('.welcome-prepare')) window.__sawPrepare = true;
    }).observe(document.body, { childList: true, subtree: true });
  });

// none of the steps the welcome no longer has
const oldSteps = (page) => page.locator('.welcome-socials, .welcome-activity, .welcome-instance, .welcome-card, .welcome .cb-option').count();

// ---------------------------------------------------------------- A
{
  const userData = path.join(work, 'A-userdata');
  const data = path.join(work, 'A-data');
  const down = path.join(work, 'A-mojang-down');
  fs.writeFileSync(down, '');
  const env = { HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_MC_FETCH: '1', HAVIHUB_MOCK_MC_DOWN: down, HAVIHUB_MOCK_SLOW_MC: '5000' };
  let run = await launch(env);
  const { app, page, shot } = run;
  try {
    await page.waitForSelector('.welcome-hello', { timeout: 30000 });
    await page.waitForTimeout(500);
    await shot('A1-hello');
    check('A: the welcome covers the window', await page.evaluate(() => {
      const r = document.querySelector('.welcome').getBoundingClientRect();
      return r.left === 0 && r.top === 0 && r.width === innerWidth && r.height === innerHeight && getComputedStyle(document.querySelector('.welcome')).backgroundColor !== 'rgba(0, 0, 0, 0)';
    }));
    check('A: the game title and the grass block behind it are hidden', (await covered(page, '.game-title')) !== false && (await covered(page, '.side-game')) !== false);
    check('A: the welcome has the window buttons', (await page.locator('.welcome-bar .tb-ctl').count()) === 3);
    await page.locator('.welcome .lp-go', { hasText: 'Empezar' }).click();
    await page.waitForSelector('.welcome-layout .lp-choice');
    await page.waitForTimeout(400);
    await shot('A2-layout');
    check('A: two steps in the bar (the layout, then the game\'s files)', (await page.locator('.welcome-steps span').count()) === 2);
    await page.locator('.lp-choice', { hasText: 'Estilo CurseForge' }).click();
    await page.locator('.welcome .lp-go', { hasText: 'Continuar' }).click();
    // straight to the game's files: Mojang out of reach first
    await page.waitForSelector('.welcome-prepare');
    check('A: nothing else is asked, nor an instance', (await oldSteps(page)) === 0);
    const cfg = configOf(userData);
    check('A: the layout is saved', cfg.layout === 'curseforge');
    check('A: what mods do is noted in every profile', cfg.privacy.activityAll === true && cfg.privacy.activityAsked === true);
    check('A: the channels load only when opened', cfg.privacy.socialAutoload === false && cfg.privacy.socialAsked === true);
    check('A: the welcome counts as done, with no tour over an empty library', cfg.welcomeDone === true && !cfg.tourPending);
    await page.waitForSelector('.welcome-error', { timeout: 20000 });
    await page.waitForTimeout(300);
    await shot('A3-prepare-failed');
    check('A: still covered while the files are missing', (await covered(page, '.game-title')) === true);
    fs.rmSync(down);
    await page.locator('.welcome .lp-go', { hasText: 'Reintentar' }).click();
    await page.waitForFunction(() => / de [\d,.]+ MB/.test((document.querySelector('.welcome-progress-text') || {}).textContent || ''), null, { timeout: 15000 });
    await page.waitForTimeout(1500);
    await shot('A4-prepare-progress');
    const share = await page.evaluate(() => parseFloat(document.querySelector('.welcome-prepare .progress-bar').style.width));
    check('A: the download shows how far it went', share > 0 && share < 100, `${share}%`);
    await page.waitForSelector('.welcome', { state: 'detached', timeout: 30000 });
    // then the ways to start, and the tour from there; skipped
    await page.waitForSelector('.start', { timeout: 10000 });
    check('A: the library asks how to start, with no tour', (await page.locator('.start-way').count()) === 3 && (await page.locator('.tour-card').count()) === 0);
    await page.locator('.start .link-btn', { hasText: 'Ver el tutorial' }).click();
    await page.waitForSelector('.tour-card', { timeout: 10000 });
    check('A: the tour starts on Descubrir, with CurseForge and Modrinth lit', (await page.locator('.tour-card h3', { hasText: 'CurseForge y Modrinth juntos' }).count()) === 1 && (await page.locator('[data-tour="sources"]').count()) === 1);
    await page.locator('.tour-skip').click();
    await page.waitForSelector('.tour-card', { state: 'detached', timeout: 10000 });
    await page.waitForTimeout(800);
    await shot('A5-after');
    check('A: no dialog after the welcome', (await page.locator('.modal').count()) === 0);
    const o = await originals(page);
    check('A: the app shows the game\'s title and grass block', o.title && o.grass, JSON.stringify(o));
    const instances = fs.existsSync(path.join(data, 'instances')) ? fs.readdirSync(path.join(data, 'instances')).filter((d) => fs.existsSync(path.join(data, 'instances', d, 'instance.cfg'))) : [];
    check('A: no instance was made', instances.length === 0, instances.join(', '));
  } catch (e) {
    check(`A: ${e.message.split('\n')[0]}`, false);
    await shot('A-failure').catch(() => {});
  } finally {
    await app.close();
  }
  // a later start, still without any instance: no welcome
  run = await launch(env);
  try {
    await run.page.waitForSelector('.side-game', { timeout: 30000 });
    await run.page.waitForTimeout(2500);
    check('A: a later start with no instance has no welcome', (await run.page.locator('.welcome').count()) === 0 && (await run.page.locator('.modal').count()) === 0);
  } catch (e) {
    check(`A: ${e.message.split('\n')[0]}`, false);
    await run.shot('A6-failure').catch(() => {});
  } finally {
    await run.app.close();
  }

  // ---------------------------------------------------------------- D (its game files gone, and Mojang out of reach)
  fs.rmSync(path.join(userData, 'cache', 'mc'), { recursive: true, force: true });
  fs.writeFileSync(down, '');
  const d = await launch(env);
  try {
    await d.page.waitForSelector('.welcome-error', { timeout: 30000 });
    await d.page.locator('.welcome .link-btn', { hasText: 'Entrar sin esperar' }).click();
    await d.page.waitForSelector('.welcome', { state: 'detached', timeout: 10000 });
    check('D: with no download, Havi Hub can be used anyway', (await d.page.locator('.start').count()) === 1);
  } catch (e) {
    check(`D: ${e.message.split('\n')[0]}`, false);
    await d.shot('D-failure').catch(() => {});
  } finally {
    await d.app.close();
  }
  fs.rmSync(down);

  // ---------------------------------------------------------------- C (the same installation, its game files gone)
  fs.rmSync(path.join(userData, 'cache', 'mc'), { recursive: true, force: true });
  const c = await launch({ HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_MC_FETCH: '1', HAVIHUB_MOCK_SLOW_MC: '7000' });
  try {
    await c.page.waitForSelector('.welcome-prepare', { timeout: 30000 });
    await c.page.waitForTimeout(600);
    await c.shot('C1-prepare-only');
    check('C: only the last step, without the steps bar', (await c.page.locator('.welcome-steps').count()) === 0 && (await c.page.locator('.welcome-hello, .welcome-layout').count()) === 0);
    check('C: the app behind is hidden', (await covered(c.page, '.game-title')) === true);
    await c.page.waitForSelector('.welcome', { state: 'detached', timeout: 30000 });
    await c.page.waitForTimeout(600);
    const o = await originals(c.page);
    check('C: then the game\'s title and grass block', o.title && o.grass, JSON.stringify(o));
  } catch (e) {
    check(`C: ${e.message.split('\n')[0]}`, false);
    await c.shot('C-failure').catch(() => {});
  } finally {
    await c.app.close();
  }
}

// ---------------------------------------------------------------- B
{
  const userData = path.join(work, 'B-userdata');
  const data = path.join(work, 'B-data');
  fs.mkdirSync(path.dirname(gameJar(data)), { recursive: true });
  fs.writeFileSync(gameJar(data), await clientJar());
  // the channels already said to load on their own (Ajustes, before the welcome)
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ privacy: { socialAutoload: true, socialAsked: true } }));
  const env = { HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data };
  let run = await launch(env);
  try {
    await run.page.waitForSelector('.welcome-hello', { timeout: 30000 });
    await run.page.locator('.welcome .lp-go', { hasText: 'Empezar' }).click();
    await run.page.waitForSelector('.welcome-layout .lp-choice');
  } catch (e) {
    check(`B: ${e.message.split('\n')[0]}`, false);
    await run.shot('B-failure').catch(() => {});
  } finally {
    await run.app.close();
  }
  // quit before choosing: the next start greets again
  run = await launch(env);
  try {
    await run.page.waitForSelector('.welcome-hello', { timeout: 30000 });
    check('B: quitting before the layout starts again from the greeting', (await run.page.locator('.welcome-layout').count()) === 0);
    await watchPrepare(run.page);
    await run.page.locator('.welcome .lp-go', { hasText: 'Empezar' }).click();
    await run.page.waitForSelector('.welcome-layout .lp-choice');
    await run.page.locator('.lp-choice', { hasText: 'Estilo Modrinth' }).click();
    await run.page.locator('.welcome .lp-go', { hasText: 'Continuar' }).click();
    await run.page.waitForSelector('.welcome', { state: 'detached', timeout: 20000 });
    check('B: the game was already there, so no waiting step', !(await run.page.evaluate(() => window.__sawPrepare)));
    await run.page.waitForSelector('.start', { timeout: 10000 });
    check('B: the library asks how to start, with no tour', (await run.page.locator('.tour-card').count()) === 0);
    await run.page.waitForTimeout(800);
    await run.shot('B2-after');
    check('B: the game\'s grass block in the app', (await run.page.evaluate(() => {
      const grass = document.querySelector('img.brand-minecraft');
      return !grass || (grass.naturalWidth === 150 && /^data:image\/png/.test(grass.src));
    })));
    const cfg = configOf(userData);
    check('B: the Modrinth layout is saved, the welcome done', cfg.layout === 'modrinth' && cfg.welcomeDone === true);
    check('B: the channels keep loading on their own (chosen before)', cfg.privacy.socialAutoload === true && cfg.privacy.socialAsked === true);
    check('B: what mods do is noted in every profile', cfg.privacy.activityAll === true && cfg.privacy.activityAsked === true);
    check('B: nothing saved about the X', cfg.closeToTray !== true);
  } catch (e) {
    check(`B: ${e.message.split('\n')[0]}`, false);
    await run.shot('B-failure').catch(() => {});
  } finally {
    await run.app.close();
  }
  // a later start: no welcome at all
  run = await launch(env);
  try {
    await run.page.waitForSelector('.mr-titlebar', { timeout: 30000 });
    await run.page.waitForTimeout(2500);
    check('B: a later start has no welcome', (await run.page.locator('.welcome').count()) === 0);
  } catch (e) {
    check(`B: ${e.message.split('\n')[0]}`, false);
  } finally {
    await run.app.close();
  }
}

// ---------------------------------------------------------------- E
{
  const data = path.join(work, 'E-data');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.dirname(gameJar(data)), { recursive: true });
  fs.writeFileSync(gameJar(data), await clientJar());
  const fresh = path.join(work, 'E-fresh');
  const run = await launch({ HAVIHUB_USER_DATA: fresh, HAVIHUB_PRISM_DIR: data });
  try {
    await chooseLayout(run.page, 'Estilo CurseForge');
    await run.page.waitForSelector('.welcome', { state: 'detached', timeout: 30000 });
    await run.page.waitForTimeout(1500);
    check('E: no dialog over the welcome', (await run.page.locator('.modal').count()) === 0);
    // the tour, then the profiles that were already there
    await run.page.waitForSelector('.tour-card', { timeout: 10000 });
    await run.page.locator('.tour-skip').click();
    await run.page.waitForSelector('.tour-card', { state: 'detached', timeout: 10000 });
    await run.page.waitForTimeout(1000);
    check('E: nor after it', (await run.page.locator('.modal').count()) === 0);
    check('E: the welcome ends into the app with the instances that were there', configOf(fresh).welcomeDone === true && (await run.page.locator('.inst-card').count()) > 0);
  } catch (e) {
    check(`E: ${e.message.split('\n')[0]}`, false);
    await run.shot('E-failure').catch(() => {});
  } finally {
    await run.app.close();
  }
}

// ---------------------------------------------------------------- F
// Nothing set about the X (an update from a version that asked it the first
// time): the X, or Alt+F4, closes Havi Hub straight away, and nothing is saved.
for (const how of ['x', 'alt-f4']) {
  const data = path.join(work, `F-${how}-data`);
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const dir = path.join(work, `F-${how}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ layout: how === 'x' ? 'curseforge' : 'modrinth', closeToTray: null, importPromptDone: true, privacy: { socialAsked: true } }));
  const run = await launch({ HAVIHUB_USER_DATA: dir, HAVIHUB_PRISM_DIR: data });
  let exited = false;
  run.app.process().on('exit', () => (exited = true));
  const closeWindow = () => run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {});
  try {
    await run.page.waitForSelector(how === 'x' ? '.inst-card' : '.mr-inst', { timeout: 30000 });
    await run.page.waitForTimeout(1000);
    if (how === 'alt-f4') {
      // what the window gets from Alt+F4, then the close the system does with it
      await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F4', modifiers: ['alt'] }));
      await run.page.waitForTimeout(100);
    }
    await closeWindow();
    for (let i = 0; i < 50 && !exited; i++) await new Promise((r) => setTimeout(r, 200));
    check(how === 'x' ? 'F: the X closes Havi Hub without asking' : 'F: Alt+F4 closes Havi Hub without asking', exited);
    check(`F (${how}): nothing is saved about the X`, configOf(dir).closeToTray == null);
  } catch (e) {
    check(`F (${how}): ${e.message.split('\n')[0]}`, false);
    await run.shot(`F-${how}-failure`).catch(() => {});
  } finally {
    await run.app.close().catch(() => {});
  }
}

console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
