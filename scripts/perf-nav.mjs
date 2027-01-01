// How fast the sections open (first visit and coming back) and how much CPU
// each one uses while left alone, in both layouts.
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/perf-nav.mjs [outFile.json]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = process.argv[2] || null;
const layouts = (process.env.LAYOUTS || 'curseforge,modrinth').split(',');
const results = {};

const SECTIONS = {
  curseforge: [
    ['library', '.top-tabs .lib-tab, .top-tabs > :first-child'],
    ['discover', '.top-tab:has-text("Descubrir")'],
    ['browse', '.top-tab:has-text("Explorar")'],
    ['servers', '.top-tab:has-text("Servidores")'],
    ['screenshots', '.top-tab:has-text("Capturas")'],
    ['skins', '.top-tab:has-text("Skins")'],
  ],
  modrinth: [
    ['library', '.mr-navbtn[aria-label="Inicio"]'],
    ['discover', '.mr-navbtn[aria-label="Descubrir"]'],
    ['browse', '.mr-navbtn[aria-label="Explorar"]'],
    ['servers', '.mr-navbtn[aria-label="Servidores"]'],
    ['screenshots', '.mr-navbtn[aria-label="Capturas"]'],
    ['skins', '.mr-navbtn[aria-label="Skins"]'],
  ],
};

for (const layout of layouts) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-perf-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), ...(process.env.NOSEASON ? { seasons: { halloween: false, christmas: false, newyear: false, scares: false } } : {}) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: process.env.MOCK || path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const r = (results[layout] = { open: {}, back: {}, cpu: {} });
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.waitForSelector(layout === 'curseforge' ? '.group-card, .inst-card' : '.mr-groups .mr-inst', { timeout: 20000 });
    await page.waitForTimeout(2000);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    // click → the section is on screen with nothing left loading
    const visit = async (sel) => {
      await page.locator(sel).first().click({ noWaitAfter: true, trial: true });
      const t0 = await page.evaluate(() => performance.now());
      await page.locator(sel).first().click();
      return page.evaluate(
        (t0) =>
          new Promise((done) => {
            let quiet = 0;
            const tick = () => {
              const main = document.querySelector('.main, .mr-main, main') || document.body;
              const busy = main.querySelector('.spinner, .skeleton, .loading, [aria-busy="true"]');
              quiet = busy ? 0 : quiet + 1;
              if (quiet >= 3 || performance.now() - t0 > 12000) done(Math.round(performance.now() - t0));
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
        t0,
      );
    };
    const cpu = async () => {
      const m0 = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, t: m.cpu.cumulativeCPUUsage || 0 })));
      const w0 = Date.now();
      await page.waitForTimeout(4000);
      const m1 = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, t: m.cpu.cumulativeCPUUsage || 0 })));
      const secs = (Date.now() - w0) / 1000;
      const by = {};
      for (const b of m1) {
        const a = m0.find((x) => x.pid === b.pid);
        if (!a) continue;
        by[b.type] = Math.round(((by[b.type] || 0) + ((b.t - a.t) / secs) * 100) * 10) / 10;
      }
      return by;
    };
    for (const [name, sel] of SECTIONS[layout]) {
      r.open[name] = await visit(sel);
      await page.waitForTimeout(600);
      r.cpu[name] = await cpu();
    }
    for (const [name, sel] of SECTIONS[layout]) {
      r.back[name] = await visit(sel);
      await page.waitForTimeout(400);
    }
    const mem = await app.evaluate(({ app }) => app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0));
    r.memoryMB = Math.round(mem / 1024);
  } finally {
    r.errors = errors;
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(results, null, 1));
if (outFile) fs.writeFileSync(outFile, JSON.stringify(results, null, 1));
