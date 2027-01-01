// A resource pack in every profile, in both layouts: "Poner en todos los
// perfiles" links it into the other profiles (one copy on disk) and marks
// it "En todos"; a profile it was removed from does not get it back; and
// "Dejar solo en este perfil" takes it out of the others (to the trash).
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-sharedpacks.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-sharedpacks'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const PACK = 'Soft Shadows Pack.zip';

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-sharedpacks-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const instRoot = path.join(data, 'instances');
  const others = fs.readdirSync(instRoot).filter((d) => d !== '26.2 Vanilla' && fs.existsSync(path.join(instRoot, d, 'instance.cfg')));
  const gameOf = (id) => (fs.existsSync(path.join(instRoot, id, 'minecraft')) ? path.join(instRoot, id, 'minecraft') : path.join(instRoot, id, '.minecraft'));
  const packIn = (id) => path.join(gameOf(id), 'resourcepacks', PACK);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => {
      const b = BrowserWindow.getAllWindows()[0];
      b.unmaximize();
      b.setContentSize(1440, 900);
    });
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const ROW = MR ? '.mr-tr:not(.mr-th)' : '.ctable-row';
    if (MR) {
      await page.locator('.mr-groups .mr-inst', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector('.mr-tabs');
      const tab = page.locator('.mr-tab', { hasText: 'Contenido' });
      if (await tab.count()) await tab.click();
      await page.waitForSelector(ROW);
      await page.locator('.mr-pill', { hasText: /^Resource packs/ }).first().click();
    } else {
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).click();
      await page.waitForSelector(ROW);
      await page.locator('.subtab', { hasText: /^Resource packs/ }).first().click();
    }
    await page.waitForSelector(`${ROW}:has-text("Soft Shadows")`);
    const row = (n) => page.locator(ROW, { hasText: n }).first();
    const menuOn = async (n, label) => {
      await row(n).click({ button: 'right', position: { x: 400, y: 18 } });
      await page.locator('.menu-item', { hasText: label }).first().click();
    };
    check(`${layout}: nothing is marked before`, (await page.locator('.dep-tag.shared').count()) === 0);

    await menuOn('Soft Shadows', 'Poner en todos los perfiles');
    await page.waitForSelector('.confirm-message');
    const msg = await page.locator('.confirm-message').textContent();
    check(`${layout}: the question says how many profiles and that it takes no space`, new RegExp(`tus otros ${others.length} perfiles`).test(msg) && /sin ocupar más espacio/.test(msg), msg);
    check(`${layout}: the button says what it does`, (await page.locator('.modal .btn-primary').textContent()).trim() === 'Poner en todos');
    await page.screenshot({ path: path.join(out, `${layout}-ask.png`) });
    for (const w of [820]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 700), w);
      await page.waitForTimeout(300);
      const box = await page.locator('.modal').boundingBox();
      check(`${layout}: the question fits at ${w}px`, box && box.x >= 0 && box.x + box.width <= w + 1, JSON.stringify(box));
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    }
    await page.locator('.modal .btn-primary').click();
    await page.waitForSelector('.dep-tag.shared', { timeout: 10000 });
    const toast = (await page.locator('.toast').allTextContents()).join(' | ');
    check(`${layout}: a short message says where it went`, new RegExp(`Soft Shadows Pack está en ${others.length} perfiles más`).test(toast), toast);
    const tag = row('Soft Shadows').locator('.dep-tag.shared');
    check(`${layout}: the pack says "En todos"`, (await tag.textContent()).trim() === 'En todos');
    check(`${layout}: the other packs are not marked`, (await row('Dark UI').locator('.dep-tag').count()) === 0);
    await tag.hover();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${layout}-shared.png`) });
    const master = fs.statSync(path.join(data, 'havihub-shared', 'resourcepacks', PACK));
    const inAll = others.every((id) => fs.existsSync(packIn(id)));
    check(`${layout}: every other profile has it`, inAll, others.filter((id) => !fs.existsSync(packIn(id))).join(','));
    check(`${layout}: as the same file on disk, not copies`, others.every((id) => fs.statSync(packIn(id)).ino === master.ino));

    // removed from one profile: it stays removed there
    const one = others[0];
    await page.evaluate((id) => window.havihub.call('content.remove', id, 'resourcepacks', ['Soft Shadows Pack.zip']), one);
    await page.evaluate((id) => window.havihub.call('content.list', id, 'resourcepacks'), one);
    check(`${layout}: a profile it was removed from does not get it back`, !fs.existsSync(packIn(one)));
    // a profile made later gets it
    const fresh = path.join(instRoot, 'Nuevo');
    fs.mkdirSync(path.join(fresh, 'minecraft'), { recursive: true });
    fs.copyFileSync(path.join(instRoot, one, 'instance.cfg'), path.join(fresh, 'instance.cfg'));
    fs.copyFileSync(path.join(instRoot, one, 'mmc-pack.json'), path.join(fresh, 'mmc-pack.json'));
    const listed = await page.evaluate(() => window.havihub.call('content.list', 'Nuevo', 'resourcepacks'));
    const items = (listed.value || listed.result || listed).items || [];
    check(`${layout}: a profile made later gets it`, items.some((i) => i.fileName === PACK && i.shared), items.map((i) => i.fileName).join(','));

    // back to only this one
    await menuOn('Soft Shadows', 'Dejar solo en este perfil');
    await page.waitForSelector('.confirm-message');
    check(`${layout}: it says the others go to the trash and this one stays`, /papelera/.test(await page.locator('.confirm-message').textContent()) && /Aquí se queda/.test(await page.locator('.confirm-message').textContent()));
    await page.locator('.modal .btn-primary').click();
    await page.waitForSelector('.dep-tag.shared', { state: 'detached', timeout: 10000 });
    check(`${layout}: the others don't have it anymore`, others.slice(1).every((id) => !fs.existsSync(packIn(id))) && !fs.existsSync(path.join(fresh, 'minecraft', 'resourcepacks', PACK)));
    check(`${layout}: this profile keeps it`, fs.existsSync(packIn('26.2 Vanilla')));
    check(`${layout}: the shared copy is gone`, !fs.existsSync(path.join(data, 'havihub-shared', 'resourcepacks', PACK)));
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check(`${layout}: ran without errors`, false, e.message.split('\n')[0]);
    const page = await app.firstWindow();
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
