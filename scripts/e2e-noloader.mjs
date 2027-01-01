// Mods for a profile with no loader, in both layouts: "Mods" is there and says
// why there are none; "Poner mods" gives it a loader and goes to the mods made
// for it. What is installed from that list stays in its place, as "Instalado":
// taken out at once, the next one would come under the mouse.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-noloader.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-noloader'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const mr = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-noloader-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const user = path.join(work, 'userdata');
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_FAKE_DATE: '2026-06-15T12:00:00' },
  });
  let page;
  try {
    page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800));
    await page.locator(mr ? '.mr-inst' : '.inst-card', { hasText: 'PVP' }).first().click();
    const mods = page.locator(mr ? '.mr-pill' : '.subtab', { hasText: /^\s*Mods\s*$/ });
    await mods.click();
    const give = page.locator('.empty .btn', { hasText: 'Poner mods' });
    await give.waitFor();
    check(`${layout}: Mods says how to have them`, (await page.locator('.empty').innerText()).includes('Este perfil todavía no usa mods'));
    // the same from "Agregar contenido", which opens on what a vanilla profile can use
    await page.locator('button', { hasText: mr ? 'Explorar contenido' : 'Agregar contenido' }).first().click();
    await give.waitFor();
    check(`${layout}: and so does adding content, from there`, true);
    await give.click();
    const dlg = page.locator('.modal', { hasText: 'Poner mods en' });
    await dlg.locator('.sid-row.on').waitFor();
    check(`${layout}: four loaders, Fabric chosen`, (await dlg.locator('.sid-row').count()) === 4 && (await dlg.locator('.sid-row.on strong').innerText()) === 'Fabric');
    await page.screenshot({ path: path.join(out, `${layout}-1-loader.png`) });
    await dlg.locator('.btn-primary').click();
    await dlg.waitFor({ state: 'detached' });
    const pack = JSON.parse(fs.readFileSync(path.join(data, 'instances', '1.21.8 PVP', 'mmc-pack.json'), 'utf8'));
    check(`${layout}: the profile has Fabric, in its Minecraft`, pack.components.some((c) => c.uid === 'net.fabricmc.fabric-loader' && c.version) && pack.components.some((c) => c.uid === 'net.minecraft' && c.version === '1.21.8'), pack.components.map((c) => c.uid).join());

    const row = page.locator(mr ? '.mr-result' : '.ac-row').filter({ has: page.locator('button:enabled', { hasText: /^\s*Instalar\s*$/ }) }).first();
    await row.waitFor();
    const name = (await row.locator('strong, h3').first().innerText()).trim();
    const names = () => page.locator(mr ? '.mr-result' : '.ac-row').evaluateAll((l) => l.map((e) => e.querySelector('strong, h3').textContent.trim()));
    const before = await names();
    await row.locator('button', { hasText: 'Instalar' }).click();
    const same = page.locator(mr ? '.mr-result' : '.ac-row').filter({ hasText: name }).first();
    await same.getByText('Instalado', { exact: true }).waitFor();
    await page.waitForTimeout(1500);
    check(`${layout}: what was installed stays in its place`, (await names()).indexOf(name) === before.indexOf(name) && (await same.getByText('Instalado', { exact: true }).count()) === 1, name);
    await page.screenshot({ path: path.join(out, `${layout}-2-installed.png`) });
  } catch (e) {
    check(`${layout}: ${e.message.split('\n')[0]}`, false);
    if (page) await page.screenshot({ path: path.join(out, `${layout}-failure.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
