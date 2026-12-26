// "Compartir perfil" → "Servidor (.zip)": the list of mods comes already
// chosen (client-only ones unchecked), a mod can be changed by hand, and the
// .zip carries what was chosen.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-serverpack.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const zip = require('../src/main/util/zip.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-serverpack'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-serverpack-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
fs.mkdirSync(path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'config'), { recursive: true });
fs.writeFileSync(path.join(data, 'instances', '26.2 Vanilla', 'minecraft', 'config', 'clumps.toml'), 'maxClumps = 64\n');
fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout: 'curseforge', themePreset: 'forge' }));
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
  env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_MC_ASSETS: process.env.HAVIHUB_MC_ASSETS || '' },
});
const page = await app.firstWindow();
page.setDefaultTimeout(10000);
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 864));
const dest = path.join(work, 'servidor.zip');
await app.evaluate(({ dialog, shell }, file) => {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  shell.showItemInFolder = () => {};
}, dest);
try {
  await page.waitForSelector('.inst-card, .group-card', { timeout: 20000 });
  await page.locator('.group-card', { hasText: 'Vanilla' }).click();
  await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Compartir perfil' }).click();
  await page.locator('.share-dialog .pill', { hasText: /^Servidor$/ }).click();
  await page.waitForSelector('.server-list .import-row');
  const rows = await page.$$eval('.server-list .import-row', (els) => els.map((e) => ({ name: e.querySelector('strong').textContent, on: e.classList.contains('on'), side: e.querySelector('.server-side').textContent })));
  const row = (n) => rows.find((r) => r.name === n) || {};
  check('client-only mods come unchecked', !row('Sodium Extra').on && !row('Continuity').on && row('Sodium Extra').side === 'Solo cliente', JSON.stringify(row('Sodium Extra')));
  check('the others come checked', row('Fabric API').on && row('Clumps').on, JSON.stringify([row('Fabric API'), row('Clumps')]));
  check('disabled mods are not listed', !rows.some((r) => r.name === 'Enchantment Descriptions'));
  check('the configuration folder is mentioned', /config\//.test(await page.locator('.share-dialog').innerText()));
  await page.screenshot({ path: path.join(out, 'server-export.png') });
  // the person adds one by hand
  await page.locator('.server-list .import-row', { hasText: 'Continuity' }).click();
  check('"Volver a lo recomendado" shows once something changed', (await page.locator('.share-dialog .link-btn', { hasText: 'Volver a lo recomendado' }).count()) === 1);
  await page.locator('.share-dialog .btn', { hasText: 'Exportar' }).click();
  for (let i = 0; i < 40 && !fs.existsSync(dest); i++) await page.waitForTimeout(250);
  await page.waitForTimeout(500);
  const names = await zip.listEntries(dest);
  check('the .zip has the chosen mods', names.includes('mods/fabric-api-0.161.0+26.2.jar') && names.includes('mods/continuity-3.0.1+26.2.jar'), names.filter((n) => n.startsWith('mods/')).join(', '));
  check('…and not the client-only ones left unchecked', !names.includes('mods/sodium-extra-fabric-0.9.4+mc26.2.jar'));
  check('…with the configuration and the instructions', names.includes('config/clumps.toml') && names.includes('LEEME-SERVIDOR.txt'));
} catch (e) {
  console.error('FAILED', e.message.slice(0, 500));
  await page.screenshot({ path: path.join(out, 'server-export-failed.png') }).catch(() => {});
  failed++;
}
await app.close().catch(() => {});
fs.rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
