// What an isolated profile's game may use (Opciones del perfil → Sandbox),
// in both layouts:
//   A: every permission listed, blocked, with the mods that use each one
//   B: allowing one shows its risks first; keeping it blocked saves nothing
//   C: allowed past the warning it is saved for that profile only; taking it
//      back asks nothing
//   D: playing a profile with an unverified mod that needs something blocked
//      says so first; "Dejarlo bloqueado" is remembered (not asked again)
//   E: the rows fit at every window width
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-sandbox-perms.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const yazl = require('yazl');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-sandbox-perms'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

// a mod whose code calls the camera (webcam-capture) and one that records the microphone
const cls = (...s) => Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61]), ...s.map((x) => Buffer.from(`\u0001${x}`))]);
const makeJar = (file, entries) =>
  new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    for (const [name, body] of entries) z.addBuffer(Buffer.isBuffer(body) ? body : Buffer.from(body), name, { forceDosTimestamp: true });
    z.end();
    const ws = fs.createWriteStream(file);
    z.outputStream.pipe(ws);
    ws.on('close', resolve);
    ws.on('error', reject);
  });

const PROFILE = '26.2 Vanilla';
const PERMS = process.platform === 'win32' ? ['Micrófono', 'Cámara web'] : ['Micrófono', 'Cámara web', 'Dispositivos USB', 'Discos', 'Pantalla y portapapeles', 'Identidad del equipo'];

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sandbox-perms-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const mods = path.join(data, 'instances', PROFILE, 'minecraft', 'mods');
  fs.mkdirSync(mods, { recursive: true });
  await makeJar(path.join(mods, 'camcraft-1.0.jar'), [
    ['fabric.mod.json', JSON.stringify({ schemaVersion: 1, id: 'camcraft', version: '1.0', name: 'CamCraft' })],
    ['com/example/camcraft/Cam.class', cls('com/github/sarxos/webcam/Webcam', 'getDefault')],
  ]);
  await makeJar(path.join(mods, 'talkie-2.0.jar'), [
    ['fabric.mod.json', JSON.stringify({ schemaVersion: 1, id: 'talkie', version: '2.0', name: 'Talkie' })],
    ['com/example/talkie/Rec.class', cls('javax/sound/sampled/TargetDataLine', 'open')],
  ]);
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', privacy: { socialAutoload: false, socialAsked: true }, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const configOf = () => JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8'));
  const allowOf = () => ((configOf().sandbox || {}).allow || {})[PROFILE] || {};

  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_IMPORT_DIRS: '' },
  });
  const L = `[${layout}]`;
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const size = (w, h = 900) =>
      app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.unmaximize();
        win.setSize(w, h);
      }, [w, h]);
    await size(1440);
    const shot = (name) => page.screenshot({ path: path.join(out, `${layout}-${name}.png`) });

    const openProfile = async () => {
      if (layout === 'modrinth') {
        await page.locator('.mr-inst, .inst-card, .inst-row', { hasText: '[26.2] Vanilla' }).first().click();
      } else {
        await page.waitForSelector('.inst-card, .group-card', { timeout: 20000 });
        await page.locator('.group-card', { hasText: 'Vanilla' }).click();
        await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      }
    };
    const openOptions = async () => {
      if (layout === 'modrinth') await page.locator('.mr-icon-btn[aria-label="Opciones del perfil"]').click();
      else {
        await page.locator('.kebab').first().click();
        await page.getByText('Opciones del perfil', { exact: true }).click();
      }
      await page.waitForSelector('.options-layout');
      await page.locator('.options-nav-item', { hasText: 'Sandbox' }).click();
    };

    await openProfile();
    await openOptions();
    const block = page.locator('.override', { hasText: 'Aislar el juego del resto del equipo' });
    await block.locator('.sandbox-perm').first().waitFor();
    const rows = block.locator('.sandbox-perm');
    const titles = await rows.locator('.sandbox-perm-title strong').allInnerTexts();
    check(`${L} A: every permission listed`, JSON.stringify(titles) === JSON.stringify(PERMS), JSON.stringify(titles));
    const allOff = await rows.locator('[role="switch"]').evaluateAll((els) => els.every((e) => e.getAttribute('aria-checked') === 'false'));
    check(`${L} A: all blocked`, allOff);
    const cam = rows.filter({ hasText: 'Cámara web' });
    const mic = rows.filter({ hasText: 'Micrófono' });
    check(`${L} A: the camera row names the mod that won't work`, /No funcionará hasta que lo permitas: CamCraft/.test(await cam.innerText()));
    check(`${L} A: the microphone row too`, /No funcionará hasta que lo permitas: Talkie/.test(await mic.innerText()));
    await block.scrollIntoViewIfNeeded();
    await shot('a-perms');

    // B: the risks first
    await cam.locator('[role="switch"]').click();
    const risk = page.locator('.modal', { hasText: '¿Permitir la cámara en este perfil?' });
    await risk.waitFor();
    const rt = await risk.innerText();
    check(`${L} B: allowing the camera shows its risks`, /Encender tu cámara/.test(rt) && /extorsionarte/.test(rt) && /Lo usa: CamCraft/.test(rt));
    await shot('b-camera-risks');
    await risk.locator('button', { hasText: 'Mantenerlo bloqueado' }).click();
    await risk.waitFor({ state: 'detached' });
    check(`${L} B: kept blocked, nothing saved`, !allowOf().camera && (await cam.locator('[role="switch"]').getAttribute('aria-checked')) === 'false');

    // the disks have a warning of their own (Linux)
    if (PERMS.includes('Discos')) {
      await rows.filter({ hasText: 'Discos' }).locator('[role="switch"]').click();
      const dr = page.locator('.modal', { hasText: '¿Permitir ver los discos en este perfil?' });
      await dr.waitFor();
      check(`${L} B: the disks have their own risks`, /número de serie de tus discos/.test(await dr.innerText()));
      await shot('b-disks-risks');
      await dr.locator('button', { hasText: 'Mantenerlo bloqueado' }).click();
      await dr.waitFor({ state: 'detached' });
    }

    // C: allowed, for this profile only
    await cam.locator('[role="switch"]').click();
    await risk.waitFor();
    await risk.locator('button', { hasText: 'Permitir de todas formas' }).click();
    await risk.waitFor({ state: 'detached' });
    await page.waitForTimeout(400);
    const allow = (configOf().sandbox || {}).allow || {};
    check(`${L} C: allowed past the warning, for this profile only`, allowOf().camera === true && Object.keys(allow).length === 1, JSON.stringify(allow));
    check(`${L} C: shown as allowed`, (await cam.locator('[role="switch"]').getAttribute('aria-checked')) === 'true' && /Permitido/.test(await cam.innerText()));
    await shot('c-camera-allowed');

    // E: widths (the options dialog is open)
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await size(w);
      await page.waitForTimeout(250);
      const bad = await page.evaluate(() => {
        const box = document.querySelector('.options-content').getBoundingClientRect();
        const issues = [];
        for (const r of document.querySelectorAll('.sandbox-perm')) {
          const b = r.getBoundingClientRect();
          if (b.right > box.right + 1 || b.left < box.left - 1) issues.push(`row ${Math.round(b.left)}-${Math.round(b.right)} outside ${Math.round(box.left)}-${Math.round(box.right)}`);
          const sw = r.querySelector('[role="switch"]').getBoundingClientRect();
          if (sw.right > b.right + 1 || sw.width < 20) issues.push('switch cut');
          for (const p of r.querySelectorAll('p, strong')) if (p.scrollWidth > p.clientWidth + 1) issues.push(`text overflows: ${p.textContent.slice(0, 30)}`);
        }
        return issues;
      });
      check(`${L} E: fits at ${w}px`, bad.length === 0, bad.join('; '));
      if (w === 820) await shot('e-820');
    }
    await size(1440);

    // C: taken back without asking
    await cam.locator('[role="switch"]').click();
    await page.waitForTimeout(400);
    check(`${L} C: taken back without asking`, (await page.locator('.modal', { hasText: '¿Permitir' }).count()) === 0 && !allowOf().camera);
    // and given again for D
    await cam.locator('[role="switch"]').click();
    await risk.locator('button', { hasText: 'Permitir de todas formas' }).click();
    await risk.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.options-layout', { state: 'detached' });

    // D: playing says so first: only the microphone (the camera is allowed now)
    const playBtn = layout === 'modrinth' ? page.locator('.mr-play-group .mr-btn.lg').first() : page.locator('.play-btn').first();
    await playBtn.click();
    const warn = page.locator('.modal', { hasText: 'Talkie necesita: Micrófono' });
    await warn.waitFor();
    const wt = await warn.innerText();
    check(`${L} D: an unverified mod that needs the microphone is said before playing`, /No es un mod verificado/.test(wt) && !/CamCraft/.test(wt));
    await shot('d-launch-warning');
    await warn.locator('button', { hasText: 'Dejarlo bloqueado' }).click();
    await warn.waitFor({ state: 'detached' });
    await page.waitForTimeout(600);
    const ack = ((configOf().sandbox || {}).ack || {})[PROFILE] || {};
    check(`${L} D: "Dejarlo bloqueado" is remembered`, Array.isArray(ack.mic) && ack.mic.includes('talkie-2.0.jar'), JSON.stringify(ack));
    check(`${L} D: and the microphone stays blocked`, !allowOf().mic);
    await page.keyboard.press('Escape').catch(() => {});
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
