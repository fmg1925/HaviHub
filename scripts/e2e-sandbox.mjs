// The game sandbox in Ajustes → Privacidad:
//   A: on for everyone, even for a setting saved as off by an earlier version
//   B: turning it off asks first, with what a malicious mod could do; keeping
//      it on changes nothing
//   C: turned off past the warning, it stays off (and is saved as chosen)
//   D: a profile left out of it asks first too (Opciones del perfil → Sandbox)
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-sandbox.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-sandbox-ui'));
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sandbox-ui-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
const userData = path.join(work, 'userdata');
fs.mkdirSync(userData, { recursive: true });
// as an earlier version saved it: off, never chosen
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, layout: 'modrinth', themePreset: 'modrinth', seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAutoload: false, socialAsked: true }, sandbox: { enabled: false } }));
const configOf = () => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_IMPORT_DIRS: '' },
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1536, 864);
    w.center();
  });
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
  await page.locator('.mr-navbtn[aria-label="Ajustes"]').click();
  await page.locator('.settings-item', { hasText: 'Privacidad' }).click();
  const field = page.locator('.field', { hasText: 'Aislar el juego del resto del PC' }).first();
  const sw = field.locator('[role="switch"]');
  await sw.waitFor();
  check('A: on, although saved as off by an earlier version', (await sw.getAttribute('aria-checked')) === 'true');
  await field.scrollIntoViewIfNeeded();
  await shot('a-settings');

  await sw.click();
  const dialog = page.locator('.modal', { hasText: '¿Desactivar el aislamiento del juego?' });
  await dialog.waitFor();
  const text = await dialog.innerText();
  check('B: turning it off asks first', /Robar tus cuentas de Minecraft/.test(text) && /contraseñas y sesiones/.test(text) && /fractureiser/.test(text));
  await shot('b-warning');
  await dialog.locator('button', { hasText: 'Mantenerlo activado' }).click();
  await dialog.waitFor({ state: 'detached' });
  check('B: kept on, nothing changes', (await sw.getAttribute('aria-checked')) === 'true' && configOf().sandbox.optedOut !== true);

  await sw.click();
  await dialog.locator('button', { hasText: 'Desactivar de todas formas' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
  const c = configOf().sandbox;
  check('C: turned off past the warning', (await sw.getAttribute('aria-checked')) === 'false' && c.enabled === false && c.optedOut === true, JSON.stringify(c));
  await shot('c-off');
  await sw.click();
  await page.waitForTimeout(500);
  check('C: and on again without asking', (await sw.getAttribute('aria-checked')) === 'true' && configOf().sandbox.optedOut === false);

  // D: one profile
  await page.keyboard.press('Escape');
  await page.locator('.mr-settings-backdrop').waitFor({ state: 'detached' });
  await page.locator('.mr-inst, .inst-card, .inst-row', { hasText: '[1.21.8] PVP' }).first().click();
  await page.locator('.mr-icon-btn[aria-label="Opciones del perfil"]').click();
  await page.waitForSelector('.options-layout');
  await page.locator('.options-nav-item', { hasText: 'Aislamiento' }).click();
  const row = page.locator('.override', { hasText: 'Aislar el juego del resto del PC' });
  await row.waitFor();
  await row.locator('.override-head [role="switch"]').click();
  const pd = page.locator('.modal', { hasText: '¿Abrir este perfil sin aislamiento?' });
  await pd.waitFor();
  check('D: a profile left out asks first too', /tendrán acceso a todo tu PC/.test(await pd.innerText()));
  await shot('d-profile-warning');
  await pd.locator('button', { hasText: 'Mantenerlo activado' }).click();
  await pd.waitFor({ state: 'detached' });
  check('D: kept on', (configOf().sandbox.off || []).length === 0);
} finally {
  await app.close();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
