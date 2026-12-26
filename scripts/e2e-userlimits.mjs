// What a person can do by mistake, on the real app and in both layouts: an
// empty or false picture for a group, a group called "constructor", numbers
// that make no sense, a theme file that isn't one, false mods dropped on a profile.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-userlimits.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-userlimits-'));
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const file = (name, content) => {
  fs.writeFileSync(path.join(work, name), content);
  return path.join(work, name);
};
const empty = file('vacia.png', '');
const program = file('programa.png', Buffer.concat([Buffer.from('MZ\x90\0', 'latin1'), Buffer.alloc(500, 1)]));
const good = path.join(root, 'build', 'icon.png');
const badTheme = file('tema.json', JSON.stringify({ preset: 'constructor', colors: { accent: 'red;x' } }));
const badMod = file('mod.jar', '');

for (const layout of ['curseforge', 'modrinth']) {
  const data = path.join(work, layout, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const user = path.join(work, layout, 'userdata');
  fs.mkdirSync(user, { recursive: true });
  const seasons = Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true])));
  fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, seasonNotices: seasons }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const say = (name, ...rest) => check(`${layout}: ${name}`, ...rest);
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const broken = [];
    page.on('pageerror', (e) => broken.push(e.message));
    const home = layout === 'modrinth' ? '.mr-group' : '.inst-card, .group-card';
    await page.waitForSelector(home, { timeout: 30000 });
    const call = (method, ...args) => page.evaluate(([m, a]) => window.havihub.call(m, ...a), [method, args]);
    const groupBox = (name) => page.locator(layout === 'modrinth' ? '.mr-group' : '.group-card', { hasText: name });
    const { instances } = (await call('instances.list')).value;
    const id = instances[0].id;

    // ---- a group with a name of JavaScript's own, with its picture
    const made = await call('instances.createGroup', 'constructor');
    const put = await call('instances.setGroup', id, 'constructor');
    say('a group can be called "constructor"', made.ok !== false && put.ok !== false, JSON.stringify([made.error, put.error]));
    await groupBox('constructor').first().waitFor();
    say('and the library shows it', !broken.length && (await groupBox('constructor').count()) >= 1, broken.join(' | '));

    // ---- its picture: an empty file, a program with .png at the end, a real one
    await groupBox('constructor').first().locator(layout === 'modrinth' ? 'button[aria-label="Opciones del grupo"]' : 'button').last().click();
    await page.locator('.menu-item', { hasText: 'Cambiar imagen' }).click();
    await page.locator('.ie-upload').click();
    const input = page.locator('.cropper input[type=file]');
    await input.waitFor({ state: 'attached' });
    await input.setInputFiles(empty);
    await page.locator('.toast', { hasText: 'Esa imagen está vacía' }).waitFor();
    say('an empty picture is said in plain words', true);
    await input.setInputFiles(program);
    await page.locator('.toast', { hasText: 'no es una imagen' }).waitFor();
    say('so is a program renamed to .png', await page.locator('.modal .btn-primary', { hasText: 'Guardar' }).isDisabled());
    await input.setInputFiles(good);
    await page.locator('.cropper-view.has-img').waitFor();
    await page.locator('.modal .btn-primary', { hasText: 'Guardar' }).click();
    await page.locator('.cropper').waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    const pictures = (await call('instances.list')).value.groupImages;
    say('and a good one is kept', Object.keys(pictures).includes('constructor') && !broken.length, broken.join(' | '));

    // ---- the same from outside the window that checks them
    const refused = await page.evaluate(
      async (i) => [await window.havihub.call('instances.setImage', i, new Uint8Array(0)), await window.havihub.call('instances.setGroupImage', '__proto__', new Uint8Array([1]))].map((r) => r.ok === false || Boolean(r.error)),
      id,
    );
    say('the main process refuses them on its own', refused.every(Boolean), JSON.stringify(refused));
    const mod = await call('content.addFiles', id, 'mods', { paths: [badMod] }).catch((e) => ({ error: e.message }));
    say('an empty .jar is not added', !fs.existsSync(path.join(data, 'instances', id, 'minecraft', 'mods', 'mod.jar')), JSON.stringify(mod.error || mod.value || ''));

    // ---- numbers
    await call('prism.setSettings', { MinecraftWinWidth: '-40', MinecraftWinHeight: '', ProxyPort: 999999 });
    const cfg = (await call('prism.getSettings')).value;
    say('impossible numbers are put right', String(cfg.MinecraftWinWidth) === '100' && cfg.MinecraftWinHeight === undefined && String(cfg.ProxyPort) === '65535', JSON.stringify([cfg.MinecraftWinWidth, cfg.MinecraftWinHeight, cfg.ProxyPort]));

    // ---- a theme that would leave the app without colors, saved by an earlier version
    await call('app.updateConfig', { themePreset: 'constructor' });
    await call('app.setConfigKey', 'palette', JSON.parse(fs.readFileSync(badTheme, 'utf8')).colors);
    await page.reload();
    await page.waitForSelector(home, { timeout: 20000 });
    say('a false theme does not stop the app from opening', !broken.length, broken.join(' | '));
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `userlimits-${layout}.png`) });
  } catch (e) {
    say('FAILED', false, e.message.slice(0, 600));
    if (process.env.SHOTS) await (await app.firstWindow()).screenshot({ path: path.join(process.env.SHOTS, `userlimits-${layout}.png`) }).catch(() => {});
  }
  await app.close();
}
fs.rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
