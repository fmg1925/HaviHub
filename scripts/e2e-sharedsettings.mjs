// "Mismos ajustes en todos los perfiles" (main/sharedsettings.js), in both
// layouts: turned on in Ajustes → Minecraft; what a game changed (a stand-in
// game edits its options.txt) reaches another profile when it starts; that
// profile can go back to what it had, from Opciones del perfil → Opciones del juego.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-sharedsettings.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-sharedsettings'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sh-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // the stand-in game: the player raises the FOV and moves Jump to J
  fs.writeFileSync(
    path.join(data, 'prismlauncher'),
    `#!/bin/sh\necho "fake prism $@" >> "$(dirname "$0")/launch.log"\nsleep 1\nopt="$(dirname "$0")/instances/26.2 Vanilla/minecraft/options.txt"\ncase "$*" in *"26.2 Vanilla"*) sed -i -e 's/^fov:.*/fov:1.0/' -e 's/^key_key.jump:.*/key_key.jump:key.keyboard.j/' "$opt"; grep -q '^key_key.jump' "$opt" || echo 'key_key.jump:key.keyboard.j' >> "$opt";; esac\nsleep 1\n`,
  );
  const opts = (dir) => Object.fromEntries(fs.readFileSync(path.join(data, 'instances', dir, 'minecraft', 'options.txt'), 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
  // the other profile has its own FOV and a pack of its own
  const pvp = path.join(data, 'instances', '1.21.8 PVP', 'minecraft');
  fs.mkdirSync(pvp, { recursive: true });
  fs.writeFileSync(path.join(pvp, 'options.txt'), 'version:4440\nfov:0.25\nresourcePacks:["vanilla","file/PVP.zip"]\n');
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: { 'christmas-2026': true }, privacy: { socialAsked: true } }));
  const cfgFile = path.join(work, 'userdata', 'config.json');
  const store = path.join(work, 'userdata', 'shared-game', 'store.json');
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(20000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');

    // ---------------------------------------------------------- Ajustes → Minecraft
    await page.locator(MR ? '.mr-navbtn[aria-label="Ajustes"]' : '.side-btn[aria-label="Ajustes"]').click();
    await page.locator('.settings-item', { hasText: 'Minecraft' }).click();
    const sec = page.locator('.set-section', { hasText: 'Mismos ajustes en todos los perfiles' });
    await sec.scrollIntoViewIfNeeded();
    check(`${layout}: off at first, its options greyed`, (await sec.locator('.disabled-block').count()) === 1);
    await sec.locator('.field', { hasText: 'Llevar los ajustes del juego' }).locator('.toggle, [role="switch"], input').first().click();
    await page.waitForTimeout(600);
    check(`${layout}: turned on, it is saved`, JSON.parse(fs.readFileSync(cfgFile, 'utf8')).sharedGameSettings?.enabled === true);
    check(`${layout}: it says when it starts`, (await sec.innerText()).includes('Empieza la próxima vez que juegues.'));
    await sec.screenshot({ path: path.join(out, `${layout}-1-settings.png`) });
    // environment variables for every profile, on the page the notice about them
    // opens (what is saved, in every case: tests/envsettings.test.js)
    const until = async (ok) => {
      for (let i = 0; i < 50 && !ok(); i++) await page.waitForTimeout(100);
      return ok();
    };
    const engineCfg = () => fs.readFileSync(path.join(data, 'prismlauncher.cfg'), 'utf8');
    if (!MR) {
      await page.locator('.settings-item', { hasText: 'Java y memoria' }).click();
      const all = page.locator('.env-vars');
      await all.scrollIntoViewIfNeeded();
      await all.getByText('Añadir variable').click();
      await all.locator('.env-name input').last().fill('MESA_GL_VERSION_OVERRIDE');
      await page.waitForTimeout(300);
      check(`${layout}: a variable half written is not saved`, !/MESA/.test(engineCfg()));
      await all.locator('.env-value input').last().fill('4.6');
      await all.locator('.env-value input').last().press('Enter');
      check(`${layout}: a variable for every profile is saved`, await until(() => /^Env=.*MESA_GL_VERSION_OVERRIDE.*4\.6/m.test(engineCfg())));
    }
    if (MR) await page.keyboard.press('Escape');
    else await page.locator('.settings-close').click();
    await page.waitForTimeout(500);

    // ---------------------------------------------------------- a game in one profile, then another
    const play = async (id) => {
      const r = await page.evaluate((id) => window.havihub.call('instances.launch', id), id);
      if (!r.ok) throw new Error(`launch ${id}: ${r.error && r.error.message}`);
      for (let i = 0; i < 60; i++) {
        await page.waitForTimeout(250);
        const running = (await page.evaluate(() => window.havihub.call('instances.running'))).value || [];
        if (i > 8 && !running.includes(id)) break;
      }
      await page.waitForTimeout(1200);
    };
    await play('26.2 Vanilla');
    const kept = JSON.parse(fs.readFileSync(store, 'utf8')).options.modern || {};
    check(`${layout}: what the game changed is kept for the others`, kept.fov === '1.0' && kept['key_key.jump'] === 'key.keyboard.j', `${kept.fov} ${kept['key_key.jump']}`);
    await play('1.21.8 PVP');
    const p = opts('1.21.8 PVP');
    check(`${layout}: another profile gets it when it starts`, p.fov === '1.0' && p['key_key.jump'] === 'key.keyboard.j', `${p.fov} ${p['key_key.jump']}`);
    check(`${layout}: its own packs stay`, p.resourcePacks === '["vanilla","file/PVP.zip"]', p.resourcePacks);

    // ---------------------------------------------------------- back to what it had
    if (MR) await page.locator('.mr-inst', { hasText: '[1.21.8] PVP' }).first().click();
    else {
      await page.locator('.side-game').click();
      const g = page.locator('.group-card', { hasText: 'Vanilla' });
      if (!(await page.locator('.inst-card', { hasText: '[1.21.8] PVP' }).count()) && (await g.count())) await g.first().click();
      await page.locator('.inst-card', { hasText: '[1.21.8] PVP' }).first().click();
    }
    if (MR) await page.locator('.mr-icon-btn[aria-label="Opciones del perfil"]').click();
    else {
      await page.locator('.kebab').first().click();
      await page.getByText('Opciones del perfil', { exact: true }).click();
    }
    await page.waitForSelector('.options-layout');
    await page.locator('.options-nav-item', { hasText: 'Opciones del juego' }).click();
    await page.waitForSelector('.shared-here');
    const sw = page.locator('.shared-here [role="switch"]');
    check(`${layout}: the profile says it uses the same settings`, (await sw.getAttribute('aria-checked')) === 'true');
    await page.screenshot({ path: path.join(out, `${layout}-2-profile.png`) });
    await page.locator('.shared-here button', { hasText: 'Volver a los ajustes que tenía' }).click();
    await page.locator('.modal button', { hasText: 'Recuperar' }).click();
    await page.waitForTimeout(1000);
    const back = opts('1.21.8 PVP');
    check(`${layout}: back to its own options`, back.fov === '0.25' && !('key_key.jump' in back), JSON.stringify(back));
    check(`${layout}: and from now on it keeps them`, (await sw.getAttribute('aria-checked')) === 'false' && (await page.locator('.shared-here button', { hasText: 'Volver' }).count()) === 0);
    await page.screenshot({ path: path.join(out, `${layout}-3-own.png`) });

    // ---------------------------------------------------------- the profile's environment variables
    if (!MR) {
      const cfg = () => fs.readFileSync(path.join(data, 'instances', '1.21.8 PVP', 'instance.cfg'), 'utf8');
      const block = page.locator('.override', { hasText: 'Variables de entorno' });
      const advanced = () => page.locator('.options-nav-item', { hasText: 'Avanzado' }).click();
      await advanced();
      await block.scrollIntoViewIfNeeded();
      check(`${layout}: its own variables are off until asked`, (await block.locator('.env-vars.disabled').count()) === 1);
      await block.locator('.override-toggle').click();
      // (it starts with everyone's: the new one goes last)
      await block.getByText('Añadir variable').click();
      await block.locator('.env-name input').last().fill('MI RUTA');
      await block.locator('.env-value input').last().fill('C:\\x; "dos", a=b');
      check(`${layout}: a name with a space is pointed out`, /espacios/.test(await block.locator('.env-problem').innerText()));
      await block.locator('.env-name input').last().fill('MI_RUTA');
      await page.locator('.modal .btn-primary', { hasText: 'Guardar' }).click();
      await page.waitForSelector('.options-layout', { state: 'detached' });
      check(`${layout}: saved in the profile`, await until(() => /^OverrideEnv=true$/m.test(cfg()) && /^Env=.*MI_RUTA/m.test(cfg())), (/^Env=.*$/m.exec(cfg()) || [''])[0]);
      // opened again: the rows are there, and one is taken out
      await page.locator('.kebab').first().click();
      await page.getByText('Opciones del perfil', { exact: true }).click();
      await advanced();
      check(`${layout}: opened again, the row is there`, (await block.locator('.env-value input').last().inputValue()) === 'C:\\x; "dos", a=b');
      await block.locator('.env-remove').last().click();
      await page.locator('.modal .btn-primary', { hasText: 'Guardar' }).click();
      await page.waitForSelector('.options-layout', { state: 'detached' });
      check(`${layout}: a row taken out is gone`, await until(() => /^Env=/m.test(cfg()) && !/MI_RUTA/.test(cfg())));
    }
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    failed++;
    console.log(`FAIL ${layout}: ${e.message.split('\n')[0]}`);
    const page = await app.firstWindow().catch(() => null);
    if (page) await page.screenshot({ path: path.join(out, `${layout}-error.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
