// The window's page ends all at once (no memory left, the graphics driver): it
// is drawn again where it was, with what happened meanwhile, and when it goes on
// and on the person is asked instead of being left with an empty window.
//   xvfb-run -a node scripts/e2e-pagegone.mjs [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-gone-'));
const data = path.join(work, 'PrismLauncher');
const user = path.join(work, 'userdata');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
fs.mkdirSync(user, { recursive: true });
fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout: process.argv[2] || 'curseforge' }));
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `  ${extra}` : ''}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const inPage = (code) => app.evaluate(({ BrowserWindow }, c) => Promise.race([BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(c, true), new Promise((r) => setTimeout(r, 2000))]), code).catch(() => null);
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if (await fn()) return true;
  return false;
};
const crash = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
const settings = () => inPage(`Boolean(document.querySelector('.settings, .mr-settings-window'))`);
try {
  const page = await app.firstWindow();
  await page.waitForSelector('.inst-card, .group-card, .mr-inst', { timeout: 20000 });
  await app.evaluate(({ dialog }) => {
    globalThis.asked = [];
    dialog.showMessageBox = async (_w, o) => (globalThis.asked.push(o.message), { response: 0 });
  });
  await inPage(`document.querySelector('[aria-label="Ajustes"]').click()`);
  check('on the settings', await until(settings));
  for (let i = 1; i <= 3; i++) {
    await inPage('window.__before = true');
    await crash();
    check(`gone ${i}: back, on the same page`, await until(async () => (await settings()) && (await inPage('!window.__before'))));
  }
  check('and it works', (await inPage(`window.havihub.call('instances.list').then((r) => r.ok)`)) === true);
  check('nobody was asked anything', (await app.evaluate(() => globalThis.asked.length)) === 0);
  await inPage('window.__before = true');
  await crash();
  check('a fourth time: the person is asked', await until(() => app.evaluate(() => globalThis.asked.length === 1)), await app.evaluate(() => globalThis.asked.join()));
  check('and it opens again', await until(async () => (await settings()) && (await inPage('!window.__before'))));
} catch (e) {
  check('no error', false, e.stack);
} finally {
  await app.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
