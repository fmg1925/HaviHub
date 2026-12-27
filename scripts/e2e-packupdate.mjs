// Updating a modpack and deleting a profile, in both layouts: the button that
// shows up when a newer version is out, the dialog to choose it, the update
// itself (the profile ends on the new version, its options.txt untouched),
// and deleting: asked twice, for good (not to the trash).
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-packupdate.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-packupdate'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-packupd-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasons: { halloween: false, christmas: false, newyear: false } /* the layout's own colors: New Year's Jugar is gold, with dark letters */ }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(20000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.waitForTimeout(3000);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    // an older version of a modpack
    const r = await page.evaluate(() => window.havihub.call('platforms.installModpack', { source: 'modrinth', projectId: '1KVo5zza', versionId: '1KVo5zza-2-26_2', name: 'Fabulously Optimized', group: 'Vanilla' }));
    if (!r.ok) throw new Error(`install: ${r.error && r.error.message}`);
    const id = r.value.id;
    const instRoot = path.join(data, 'instances', id);
    check(`${layout}: the install keeps a record of what the pack placed`, fs.existsSync(path.join(instRoot, '.havihub-pack.json')));
    fs.writeFileSync(path.join(instRoot, 'minecraft', 'options.txt'), 'renderDistance:4\nkey_key.jump:key.keyboard.space\n');
    // a mod the person added: the preview counts it, the update keeps it
    fs.copyFileSync(fs.readdirSync(path.join(instRoot, 'minecraft', 'mods')).filter((f) => f.endsWith('.jar')).map((f) => path.join(instRoot, 'minecraft', 'mods', f))[0], path.join(instRoot, 'minecraft', 'mods', 'my-own-mod.jar'));
    await page.waitForTimeout(800);
    if (layout === 'curseforge') {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: 'Fabulously Optimized' }).click();
    } else {
      await page.locator('.mr-groups .mr-inst', { hasText: 'Fabulously Optimized' }).click();
    }
    await page.waitForSelector('.pack-update-btn');
    // it reads like Jugar beside it (same typeface and weight), and steps
    // back from it: dimmer, without Jugar's colour
    const look = await page.evaluate((layout) => {
      const st = (e) => (e ? getComputedStyle(e) : null);
      const upd = document.querySelector('.pack-update-btn');
      const label = upd.querySelector('.puc-label');
      const play = document.querySelector(layout === 'curseforge' ? '.play-btn' : '.mr-play-group .mr-btn');
      const [u, l, p] = [st(upd), st(label), st(play)];
      const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) * (m[3] === undefined ? 1 : m[3]); };
      return { font: [l.fontFamily, p.fontFamily], weight: [l.fontWeight, p.fontWeight], size: [l.fontSize, p.fontSize], height: [upd.getBoundingClientRect().height, play.getBoundingClientRect().height], label: lum(l.color) * +u.opacity, play: lum(p.color), bg: [u.backgroundColor, p.backgroundColor] };
    }, layout);
    check(`${layout}: Actualizar uses Jugar's typeface, weight and size, at its height`, look.font[0] === look.font[1] && look.weight[0] === look.weight[1] && look.size[0] === look.size[1] && Math.abs(look.height[0] - look.height[1]) <= 1, JSON.stringify([look.font, look.weight, look.size, look.height]));
    check(`${layout}: and is dimmer than it, without its colour`, look.label < look.play * 0.85 && look.bg[0] !== look.bg[1], JSON.stringify(look));
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${layout}-1-button.png`) });
    check(`${layout}: an older modpack shows "Actualizar modpack"`, true);
    await page.locator('.pack-update-btn').click();
    await page.waitForSelector('.update-modpack .sv-item');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${layout}-2-dialog.png`) });
    check(`${layout}: the dialog marks the installed version`, (await page.locator('.update-modpack .sv-chip.current').count()) === 1);
    // what the new version changes, before updating
    await page.waitForSelector('.pack-changes', { timeout: 20000 });
    const pills = (await page.locator('.pc-summary .pc-pill').allTextContents()).map((x) => x.trim());
    check(`${layout}: the preview counts what comes, what changes and what goes`, pills.includes('1 nuevo') && pills.includes('1 se actualiza') && pills.includes('1 se quita') && pills.includes('1 sin cambios'), pills.join(' | '));
    check(`${layout}: and what the person added`, pills.includes('1 agregado por ti'), pills.join(' | '));
    const group = async (tone) => (await page.locator(`.pc-group.${tone} li`).allTextContents()).map((x) => x.trim());
    check(`${layout}: Iris comes in`, (await group('add')).join() === 'Iris Shaders', (await group('add')).join());
    check(`${layout}: Fabric API gets a new version`, (await group('upd')).join() === 'Fabric API', (await group('upd')).join());
    check(`${layout}: Lithium goes`, (await group('del')).join() === 'Lithium', (await group('del')).join());
    await page.screenshot({ path: path.join(out, `${layout}-2b-preview.png`) });
    for (const w of [1050, 820]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 700), w);
      await page.waitForTimeout(400);
      const fit = await page.evaluate(() => {
        const m = document.querySelector('.update-modpack').getBoundingClientRect();
        const pills = [...document.querySelectorAll('.pc-pill, .pc-view')].every((e) => e.getBoundingClientRect().right <= m.right + 1);
        return { inside: m.left >= 0 && m.right <= window.innerWidth + 1, pills };
      });
      check(`${layout}: the preview fits at ${w}px`, fit.inside && fit.pills, JSON.stringify(fit));
      await page.screenshot({ path: path.join(out, `${layout}-2c-preview-${w}.png`) });
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.locator('.pc-view', { hasText: 'Notas de cambios' }).click();
    check(`${layout}: the changelog is one click away`, /Cambios de la versión/.test(await page.locator('.sv-log').textContent()));
    await page.locator('.update-modpack .modal-footer .btn-primary, .update-modpack button.btn-primary').last().click();
    await page.waitForFunction(() => document.body.innerText.includes('Modpack actualizado'), null, { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(out, `${layout}-3-updated.png`) });
    const cfg = fs.readFileSync(path.join(instRoot, 'instance.cfg'), 'utf8');
    check(`${layout}: the profile is on the new version`, /ManagedPackVersionID=1KVo5zza-0-26_2/.test(cfg), (cfg.match(/ManagedPackVersionID=.*/) || [''])[0]);
    check(`${layout}: its options.txt is untouched`, fs.readFileSync(path.join(instRoot, 'minecraft', 'options.txt'), 'utf8').startsWith('renderDistance:4'));
    check(`${layout}: the mods are there`, fs.readdirSync(path.join(instRoot, 'minecraft', 'mods')).filter((f) => f.endsWith('.jar') && f !== 'my-own-mod.jar').length === 3);
    check(`${layout}: the mod the person added stays`, fs.existsSync(path.join(instRoot, 'minecraft', 'mods', 'my-own-mod.jar')));
    check(`${layout}: what the preview said went, went`, !fs.readdirSync(path.join(instRoot, 'minecraft', 'mods')).some((f) => /^lithium/.test(f)));
    await page.waitForTimeout(1000);
    check(`${layout}: no button once up to date`, (await page.locator('.pack-update-btn').count()) === 0);

    // deleting: asked once, for good (without typing the name)
    if (layout === 'curseforge') await page.locator('.inst-header .kebab').click();
    else await page.locator('.mr-inst-head .mr-icon-btn.quiet').click();
    await page.locator('.menu-item', { hasText: 'Eliminar perfil' }).click();
    await page.waitForSelector('.delete-profiles');
    await page.screenshot({ path: path.join(out, `${layout}-4-delete-1.png`) });
    const del = page.locator('.delete-profiles button', { hasText: 'Eliminar para siempre' });
    check(`${layout}: it says it is for good, and can be deleted straight away`, (await page.locator('.delete-profiles').innerText()).includes('para siempre') && !(await del.isDisabled()));
    await del.click();
    await page.waitForTimeout(1500);
    check(`${layout}: the profile's folder is gone`, !fs.existsSync(instRoot));
    const trash = path.join(os.homedir(), '.local/share/Trash/files');
    check(`${layout}: nothing went to the trash`, !fs.existsSync(trash) || !fs.readdirSync(trash).some((f) => f.startsWith(id)));
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    failed++;
    console.log(`FAIL ${layout}: ${e.message}`);
    const page = await app.firstWindow().catch(() => null);
    if (page) await page.screenshot({ path: path.join(out, `${layout}-error.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
