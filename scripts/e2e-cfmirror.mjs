// With no CurseForge key, CurseForge's data comes from the MCIM mirror: Explorar
// shows CurseForge's projects without the "you need a key" banner, nothing is
// asked of CurseForge's own API, and Ajustes → Addons says so and can turn it off.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-cfmirror.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-cfmirror'));
fs.mkdirSync(out, { recursive: true });

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cfmirror-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
const cfgFile = path.join(work, 'userdata', 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ closeToTray: false, importPromptDone: true, tourDone: true, layout: 'curseforge', themePreset: 'forge' }));
const log = path.join(work, 'net.log');
const env = { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_MOCK_LOG: log };
delete env.HAVIHUB_TEST_CF_KEY; // no key: that is the point
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
  env,
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
const cap = async (n, wait = 300) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(out, `${n}.png`) });
};
const hosts = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').split('\n').map((l) => l.split('/')[0]);
const BANNER = 'Para ver CurseForge necesitas';

try {
  await page.waitForSelector('.top-tab', { timeout: 30000 });
  // Explorar, CurseForge only: its projects, through the mirror
  await page.locator('.top-tab', { hasText: 'Explorar' }).click();
  await page.locator('.proj-row').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1000);
  check('Explorar lists projects', (await page.locator('.proj-row').count()) > 0, `${await page.locator('.proj-row').count()} rows`);
  check('no "you need a key" banner', (await page.locator(`text=${BANNER}`).count()) === 0);
  const h = hosts();
  check('CurseForge asked through the mirror', h.includes('mod.mcimirror.top'));
  check("CurseForge's own API not asked", !h.includes('api.curseforge.com'));
  await cap('01-explore');

  // Ajustes → Addons: the mirror said, and turned off
  await page.locator('.side-btn[aria-label="Ajustes"]').click();
  await page.locator('.settings-item', { hasText: 'Addons' }).click();
  const note = page.locator('.warn-text', { hasText: 'Sin key' });
  await note.waitFor({ timeout: 10000 });
  check('Addons says what works without a key', /puedes buscar en CurseForge/.test(await note.innerText()), (await note.innerText()).trim());
  const field = page.locator('.field', { hasText: 'Sin key, usar un mirror de CurseForge' });
  const sw = field.locator('[role="switch"]');
  check('the mirror switch is on', (await sw.getAttribute('aria-checked')) === 'true');
  await cap('02-addons');
  await sw.click();
  await page.waitForTimeout(800);
  check('turned off, it is saved', JSON.parse(fs.readFileSync(cfgFile, 'utf8')).curseforgeMirror === false);
  check('turned off, only Modrinth', /solo se usará Modrinth/.test(await page.locator('.warn-text', { hasText: 'Sin key' }).innerText()));
  await cap('03-addons-off');

  // with it off, Explorar asks for a key again
  await page.keyboard.press('Escape');
  await page.locator('.settings-close').click().catch(() => {});
  await page.locator('.top-tab', { hasText: 'Explorar' }).click();
  // (a new search: the one on screen was made with the mirror)
  await page.locator('input[placeholder^="Buscar mods"]').fill('jei');
  await page.locator(`text=${BANNER}`).first().waitFor({ timeout: 15000 }).catch(() => {});
  check('mirror off: the key banner is back', (await page.locator(`text=${BANNER}`).count()) > 0);
  await cap('04-explore-off');
  check('no errors in the page', !errors.length);
} catch (e) {
  console.error('failed:', e.message);
  await cap('zz-failure', 0).catch(() => {});
  failed++;
} finally {
  if (errors.length) console.log('--- renderer errors ---\n' + [...new Set(errors)].join('\n'));
  const proc = app.process();
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 8000))]);
  try {
    proc.kill('SIGKILL');
  } catch {}
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `exit ${failed} failed` : 'exit ok');
process.exit(failed ? 1 : 0);
