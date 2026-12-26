// Linux: an installation from before, with everything in ~/.config/havihub.
// The first start moves the profiles, the engine, Java and the games'
// consoles to ~/.local/share/havihub and the cache to ~/.cache/havihub; only
// the settings stay. The profiles' Java path follows, and the app opens with
// the profiles as they were, also on the next start.
// Everything happens in a home folder of its own (HOME and the XDG variables),
// without HAVIHUB_USER_DATA, so the real folders are worked out as in normal use.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-xdg.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-xdg'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

if (process.platform !== 'linux') {
  console.log('skipped: Linux only');
  process.exit(0);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-xdg-'));
const config = path.join(home, '.config');
const share = path.join(home, '.local', 'share');
const cacheHome = path.join(home, '.cache');
const oldRoot = path.join(config, 'havihub');
const newRoot = path.join(share, 'havihub');
// the profiles of an earlier version, with a Java downloaded by Havi Hub
const oldLauncher = path.join(oldRoot, 'launcher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), oldLauncher]);
// the engine's stand-in, outside the folders that move
const fakeEngine = path.join(home, 'bin', 'prismlauncher');
fs.mkdirSync(path.dirname(fakeEngine), { recursive: true });
fs.copyFileSync(path.join(oldLauncher, 'prismlauncher'), fakeEngine);
fs.chmodSync(fakeEngine, 0o755);
const javaOld = path.join(oldRoot, 'java', 'temurin-21', 'bin', 'java');
fs.mkdirSync(path.dirname(javaOld), { recursive: true });
fs.writeFileSync(javaOld, '#!/bin/sh\n', { mode: 0o755 });
const instances = fs.readdirSync(path.join(oldLauncher, 'instances')).filter((d) => fs.existsSync(path.join(oldLauncher, 'instances', d, 'instance.cfg')));
const cfgOf = (dir, id) => path.join(dir, 'instances', id, 'instance.cfg');
fs.appendFileSync(cfgOf(oldLauncher, instances[0]), `\nOverrideJavaLocation=true\nJavaPath=${javaOld}\n`);
fs.mkdirSync(path.join(oldRoot, 'consoles'), { recursive: true });
fs.writeFileSync(path.join(oldRoot, 'consoles', `${instances[0]}.log`), 'a game from before\n');
fs.mkdirSync(path.join(oldRoot, 'cache'), { recursive: true });
fs.writeFileSync(path.join(oldRoot, 'cache', 'jarinfo.json'), '{}');
fs.writeFileSync(
  path.join(oldRoot, 'config.json'),
  JSON.stringify({ closeToTray: false, importPromptDone: true, layout: 'curseforge', tourDone: true, welcomeDone: true, seasonNotices: { 'christmas-2026': true }, privacy: { socialAsked: true } }),
);

async function launch() {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    // no HAVIHUB_USER_DATA nor HAVIHUB_PRISM_DIR: the folders as in normal use, in this home
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: config,
      XDG_DATA_HOME: share,
      XDG_CACHE_HOME: cacheHome,
      HAVIHUB_USER_DATA: '',
      HAVIHUB_PRISM_DIR: '',
      HAVIHUB_PRISM_EXE: fakeEngine,
      HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
      HAVIHUB_TEST_CF_KEY: 'test-key',
    },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  return { app, page };
}

for (const run of ['first', 'next']) {
  const { app, page } = await launch();
  try {
    await page.waitForSelector('.group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(out, `${run}-start.png`) });
    const r = await page.evaluate(() => window.havihub.call('app.state'));
    const st = (r && r.value) || {};
    const dataDir = st.prism && st.prism.dataDir;
    check(`${run}: the profiles are read from ~/.local/share/havihub/launcher`, dataDir === path.join(newRoot, 'launcher') && st.prism.defaultDataDir === dataDir, dataDir);
    check(`${run}: the profiles are there`, (await page.locator('.group-card').count()) > 0 && (await page.locator('.welcome').count()) === 0);
    check(`${run}: no dialog`, (await page.locator('.modal').count()) === 0);
  } catch (e) {
    check(`${run}: ${e.message.split('\n')[0]}`, false);
    await page.screenshot({ path: path.join(out, `${run}-failure.png`) }).catch(() => {});
  } finally {
    await app.close();
  }
  if (run !== 'first') continue;
  const left = fs.readdirSync(oldRoot);
  check(
    'the big folders left ~/.config/havihub',
    ['launcher', 'engine', 'java', 'consoles', 'cache'].every((n) => !left.includes(n)),
    left.join(', '),
  );
  check('the settings stayed in ~/.config/havihub', fs.existsSync(path.join(oldRoot, 'config.json')) && JSON.parse(fs.readFileSync(path.join(oldRoot, 'config.json'), 'utf8')).layout === 'curseforge');
  check(
    'profiles, Java and consoles in ~/.local/share/havihub',
    fs.existsSync(cfgOf(path.join(newRoot, 'launcher'), instances[0])) && fs.existsSync(path.join(newRoot, 'java', 'temurin-21', 'bin', 'java')) && fs.existsSync(path.join(newRoot, 'consoles', `${instances[0]}.log`)),
  );
  check('the cache in ~/.cache/havihub', fs.existsSync(path.join(cacheHome, 'havihub', 'jarinfo.json')));
  const javaLine = /^JavaPath=(.*)$/m.exec(fs.readFileSync(cfgOf(path.join(newRoot, 'launcher'), instances[0]), 'utf8'));
  check("the profile's Java path follows", javaLine && javaLine[1] === path.join(newRoot, 'java', 'temurin-21', 'bin', 'java'), javaLine && javaLine[1]);
  const log = fs.readFileSync(path.join(oldRoot, 'logs', 'havihub.log'), 'utf8');
  check("the move is in Havi Hub's log", log.includes(`[folders] ${oldLauncher} -> ${path.join(newRoot, 'launcher')}`));
}

// ("pulse" is the sound server's own folder: seasonal sounds open the audio)
const made = fs.readdirSync(config).filter((n) => n !== 'pulse');
check('two starts leave only "havihub" in ~/.config (an older name: tests/startfolders.test.js)', made.join(',') === 'havihub', made.join(', '));

fs.rmSync(home, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
