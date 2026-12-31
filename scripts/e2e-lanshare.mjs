// A profile shared over the local network with one code, received by two other
// Havi Hubs at once, and by one of them again later (src/main/app/lan.js,
// dialogs/LanDialogs.jsx): each one finds it, "Actualizar" searches again from
// the start, and the code goes on working. In both layouts.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-lanshare.mjs [outDir] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-lanshare'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-lanshare-'));

async function open(name, layout) {
  const dir = path.join(work, `${name}-${layout}`);
  const data = path.join(dir, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const userData = path.join(dir, 'userdata');
  fs.mkdirSync(userData);
  const seasons = Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true])));
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', seasonNotices: seasons }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.waitForSelector(layout === 'modrinth' ? '.mr-inst' : '.group-card');
  const profiles = () => fs.readdirSync(path.join(data, 'instances')).filter((n) => /PVP/.test(n) && fs.existsSync(path.join(data, 'instances', n, 'instance.cfg'))).length;
  return { app, page, profiles, names: () => fs.readdirSync(path.join(data, 'instances')) };
}
const call = (page, m, ...a) => page.evaluate(([x, y]) => window.havihub.call(x, ...y), [m, a]).then((r) => r.value);

// the receiving dialog, opened from where the person does
async function receiveDialog(page, layout) {
  await page.locator(layout === 'modrinth' ? '.mr-btn' : '.toolbar button', { hasText: 'Importar' }).first().click();
  await page.getByText(/[Dd]esde la red local/).first().click();
  await page.locator('.modal', { hasText: 'Recibir un perfil de la red local' }).waitFor();
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const all = await Promise.all(['sender', 'ana', 'beto'].map((n) => open(n, layout)));
  const [sender, ...others] = all;
  try {
    const share = await call(sender.page, 'lan.share', '1.21.8 PVP', {});
    await Promise.all(others.map(({ page }) => receiveDialog(page, layout)));
    const row = (page) => page.locator('.lan-list li', { hasText: 'PVP' }).first();
    await Promise.all(others.map(({ page }) => row(page).waitFor()));
    check(`${layout}: both find it`, true);

    // "Actualizar", in line and whole, with the window narrow too
    const { page, app } = others[0];
    for (const w of [1440, 1050, 820]) {
      await app.evaluate(({ BrowserWindow }, width) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setMinimumSize(400, 400);
        win.setSize(width, 800);
      }, w);
      await page.waitForTimeout(300);
      const r = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const b = box(document.querySelector('.lan-head > button'));
        const p = box(document.querySelector('.lan-head > p'));
        const h = box(document.querySelector('.lan-head'));
        const el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return { middle: b.y + b.height / 2 - (p.y + p.height / 2), gap: b.x - p.right, right: h.right - b.right, seen: Boolean(el && el.closest('.lan-head > button')) };
      });
      check(`${layout} ${w}: "Actualizar" in line, whole and not covered`, Math.abs(r.middle) < 0.6 && r.gap >= 0 && r.right >= -0.5 && r.seen, JSON.stringify(r));
    }
    await page.locator('.lan-head > button').click();
    await page.locator('.empty', { hasText: 'Buscando' }).waitFor();
    await row(page).waitFor();
    check(`${layout}: "Actualizar" searches from the start, and finds it again`, true);
    await page.locator('.lan-head > button.busy').waitFor({ state: 'detached' });

    const receive = async (who) => {
      const before = who.profiles();
      await row(who.page).click();
      await who.page.locator('.modal input[inputmode="numeric"]').fill(share.code);
      await who.page.screenshot({ path: path.join(out, `${layout}-receive.png`) });
      await who.page.locator('.modal button', { hasText: 'Recibir' }).last().click();
      // (what each one is asked when importing, if anything)
      for (let i = 0; i < 60 && who.profiles() === before; i++) {
        const sure = who.page.locator('.modal button', { hasText: /^Importar|Sí, es ese/ }).last();
        if (await sure.isVisible().catch(() => false)) await sure.click({ timeout: 1000 }).catch(() => {});
        await who.page.waitForTimeout(300);
      }
      return who.profiles() === before + 1;
    };
    const got = await Promise.all(others.map(receive));
    for (const [i, x] of others.entries()) await x.page.screenshot({ path: path.join(out, `${layout}-received-${i}.png`) });
    check(`${layout}: two people with the same code, at once`, got.every(Boolean), JSON.stringify(got.every(Boolean) ? got : others.map((o) => o.names())));
    const now = await call(sender.page, 'lan.shareStatus');
    check(`${layout}: still shared, with the same code`, now && now.code === share.code && now.downloads === 2, JSON.stringify(now));
  } catch (e) {
    check(`${layout}: ran to the end`, false, e.message);
    for (const [i, x] of all.entries()) await x.page.screenshot({ path: path.join(out, `${layout}-failure-${i}.png`) }).catch(() => {});
  } finally {
    await Promise.all(all.map((x) => x.app.close().catch(() => {})));
  }
}
fs.rmSync(work, { recursive: true, force: true, maxRetries: 10 });
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
