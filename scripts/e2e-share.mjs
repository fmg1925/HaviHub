// "Compartir perfil": three ways (another launcher, a server, the local
// network); "Otro launcher" offers six launchers, each saying how its file
// is opened there, and the same choice of what goes for all of them.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-share.mjs [outDir]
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
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-share'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-share-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const game = path.join(data, 'instances', '26.2 Vanilla', 'minecraft');
  fs.writeFileSync(path.join(game, 'options.txt'), 'lang:es_cl\n');
  fs.mkdirSync(path.join(game, 'config'), { recursive: true });
  fs.writeFileSync(path.join(game, 'config', 'mod.json'), '{}');
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge' }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const dest = path.join(work, 'out.zip');
  await app.evaluate(({ dialog, shell }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    shell.showItemInFolder = () => {};
  }, dest);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const L = `${layout}:`;
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const b = BrowserWindow.getAllWindows()[0];
      b.unmaximize();
      b.setContentSize(1440, 900);
    });
    await page.waitForSelector('.mr-inst, .inst-card', { timeout: 30000 });
    await page.waitForTimeout(800);
    const notice = page.locator('button', { hasText: /^Entendido$/ });
    if (await notice.count()) await notice.first().click();
    const openShare = async () => {
      if (layout === 'modrinth') {
        if (!(await page.locator('.mr-inst-head').count())) await page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
        await page.locator('.mr-inst-head .mr-icon-btn[aria-label="Más opciones"]').click();
      } else {
        if (!(await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).count())) await page.locator('.group-card', { hasText: 'Vanilla' }).click();
        await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click({ button: 'right' });
      }
      await page.locator('.menu-item', { hasText: 'Compartir perfil' }).click();
    };
    await openShare();
    const dlg = page.locator('.share-dialog');
    await dlg.waitFor();
    const tabs = (await dlg.locator('.pills .pill').allInnerTexts()).map((s) => s.trim());
    check(`${L} three ways to share`, JSON.stringify(tabs) === JSON.stringify(['Otro launcher', 'Servidor', 'Red local']), tabs.join(' | '));
    const names = (await dlg.locator('.share-launcher-name').allInnerTexts()).map((s) => s.trim());
    check(`${L} seven launchers to choose from`, JSON.stringify(names) === JSON.stringify(['CurseForge', 'Modrinth', 'Prism Launcher', 'ATLauncher', 'FTB App', 'Technic', 'Minecraft']), names.join(' | '));
    check(`${L} CurseForge comes chosen`, (await dlg.locator('.share-launcher.active .share-launcher-name').innerText()) === 'CurseForge');
    await dlg.locator('.share-part-row').first().waitFor();
    const parts = (await dlg.locator('.share-part-text strong').allInnerTexts()).map((s) => s.trim());
    check(`${L} every part of the profile can be picked`, ['Mods', 'Resource packs', 'Ajustes del juego', 'Configuración de los mods', 'Servidores guardados', 'Mundos'].every((p) => parts.includes(p)), parts.join(' | '));
    const worlds = dlg.locator('.share-part', { hasText: 'Mundos' });
    check(`${L} worlds start out`, /Ninguno/.test(await worlds.locator('.share-part-count').innerText()));
    check(`${L} no redundant "X:" labels`, !/\b(Mods|Mundos|Formato|Launcher):/.test(await dlg.innerText()));
    await page.screenshot({ path: path.join(out, `${layout}-1-curseforge.png`) });

    // each launcher says how its file opens there, with the fields it keeps
    const how = {};
    for (const n of names) {
      await dlg.locator('.share-launcher', { hasText: n }).click();
      how[n] = { text: await dlg.locator('.share-how').innerText(), fields: (await dlg.locator('.share-field .label').allInnerTexts()).map((s) => s.trim()) };
    }
    check(`${L} ATLauncher opens a .mrpack`, /ATLauncher.*\.mrpack/.test(how.ATLauncher.text), how.ATLauncher.text);
    check(`${L} the FTB App opens a .zip`, /FTB.*\.zip/.test(how['FTB App'].text), how['FTB App'].text);
    check(`${L} Technic explains it is published online`, /technicpack\.net/.test(how.Technic.text) && how.Technic.fields.length === 0, how.Technic.text);
    check(`${L} CurseForge asks name, version and author`, JSON.stringify(how.CurseForge.fields) === JSON.stringify(['Nombre', 'Versión', 'Autor']), how.CurseForge.fields.join(','));
    check(`${L} Minecraft alone: its installer scripts`, /instalar-windows\.bat/.test(how.Minecraft.text) && /sh instalar\.sh/.test(how.Minecraft.text) && JSON.stringify(how.Minecraft.fields) === JSON.stringify(['Nombre']), how.Minecraft.text);
    check(`${L} Prism asks only the name`, JSON.stringify(how['Prism Launcher'].fields) === JSON.stringify(['Nombre']), how['Prism Launcher'].fields.join(','));
    await page.screenshot({ path: path.join(out, `${layout}-2-technic.png`) });

    // Modrinth's format can't carry disabled mods: shown, but not pickable
    await dlg.locator('.share-launcher', { hasText: 'Modrinth' }).click();
    const mods = dlg.locator('.share-part', { hasText: 'Mods' }).first();
    await mods.locator('.share-part-pick').click();
    const blocked = mods.locator('.share-item.blocked');
    check(`${L} a disabled mod can't go in a .mrpack`, (await blocked.count()) === 1 && /desactivado/.test(await blocked.innerText()));
    await page.screenshot({ path: path.join(out, `${layout}-3-modrinth-mods.png`) });

    // Technic: leave a mod and the game settings out, take one world
    await dlg.locator('.share-launcher', { hasText: 'Technic' }).click();
    await mods.locator('.share-item', { hasText: 'Capes' }).click();
    const count = await mods.locator('.share-part-count').innerText();
    check(`${L} the count follows the list`, /^\d+ de \d+$/.test(count.trim()), count);
    check(`${L} a part half picked shows a dash`, (await mods.locator('.share-part-row .checkbox-box.indeterminate').count()) === 1);
    await dlg.locator('.share-part', { hasText: 'Ajustes del juego' }).locator('.share-part-row').click();
    await worlds.locator('.share-part-pick').click();
    await worlds.locator('.share-item', { hasText: 'Mundo creativo' }).click();
    check(`${L} a world picked`, /1 de 3/.test(await worlds.locator('.share-part-count').innerText()));
    await page.screenshot({ path: path.join(out, `${layout}-4-choice.png`) });

    // it fits at every width
    for (const w of [1200, 1050, 950, 820]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 760), w);
      await page.waitForTimeout(350);
      const r = await page.evaluate(() => {
        const d = document.querySelector('.share-dialog').getBoundingClientRect();
        const spill = [...document.querySelectorAll('.share-dialog *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0).map((e) => e.className).slice(0, 3);
        const tiles = [...document.querySelectorAll('.share-launcher')].map((e) => e.getBoundingClientRect());
        const rows = new Set(tiles.map((t) => Math.round(t.top)));
        return { left: d.left, right: d.right, vw: window.innerWidth, spill, rows: rows.size };
      });
      check(`${L} fits at ${w}px`, r.left >= 0 && r.right <= r.vw + 1 && r.spill.length === 0, JSON.stringify(r));
      await page.screenshot({ path: path.join(out, `${layout}-5-${w}.png`) });
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));

    await dlg.locator('.btn', { hasText: 'Exportar' }).click();
    for (let i = 0; i < 60 && !fs.existsSync(dest); i++) await page.waitForTimeout(250);
    await page.waitForTimeout(600);
    const files = fs.existsSync(dest) ? await zip.listEntries(dest) : [];
    check(`${L} the Technic pack has what starts Fabric`, files.includes('bin/version.json'), files.slice(0, 5).join(','));
    check(`${L} …the mods at its top, without the one left out`, files.some((n) => n.startsWith('mods/fabric-api')) && !files.some((n) => n.startsWith('mods/capes')));
    check(`${L} …the world picked and not the others`, files.some((n) => n.startsWith('saves/Creativo/')) && !files.some((n) => n.startsWith('saves/Hardcore')));
    check(`${L} …without the game settings`, !files.includes('options.txt') && files.includes('config/mod.json'));

    // the official Minecraft Launcher alone: the game folder, Fabric's version file and the installers
    fs.rmSync(dest, { force: true });
    await dlg.waitFor({ state: 'detached' });
    await openShare();
    await dlg.waitFor();
    await dlg.locator('.share-launcher', { hasText: 'Minecraft' }).click();
    await dlg.locator('.share-field input').first().fill('Para el launcher');
    await dlg.locator('.btn', { hasText: 'Exportar' }).click();
    for (let i = 0; i < 60 && !fs.existsSync(dest); i++) await page.waitForTimeout(250);
    await page.waitForTimeout(600);
    const plain = fs.existsSync(dest) ? await zip.listEntries(dest) : [];
    check(`${L} the Minecraft .zip has its installers`, ['instalar-windows.bat', 'instalar.ps1', 'instalar.sh', 'LEEME.txt'].every((n) => plain.includes(n)), plain.slice(0, 6).join(','));
    check(`${L} …Fabric as its installer leaves it`, plain.some((n) => /^versions\/fabric-loader-[^/]+\/fabric-loader-[^/]+\.json$/.test(n)));
    check(`${L} …the game folder under game/`, plain.some((n) => n.startsWith('game/mods/fabric-api')) && plain.includes('game/options.txt'));
    const readme = plain.includes('LEEME.txt') ? (await zip.readEntry(dest, 'LEEME.txt')).toString('utf8') : '';
    check(`${L} …instructions with the profile's name`, /Para el launcher: un perfil para el launcher de Minecraft/.test(readme) && /modpacks\/para-el-launcher/.test(readme), readme.slice(0, 120));
  } catch (e) {
    check(`${L} ran without errors`, false, e.message.split('\n')[0]);
    await page.screenshot({ path: path.join(out, `${layout}-fail.png`) }).catch(() => {});
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await run('curseforge');
await run('modrinth');
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
