// Downloads can be paused, resumed and cancelled from the downloads panel, in
// both layouts: paused, nothing advances; resumed, it finishes; cancelled, the
// half-installed profile is removed.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-pause.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-pause'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-pz-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, welcomeDone: true, tourDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_MOCK_SLOW_FILES: '1800' },
  });
  const errors = [];
  const profiles = () => fs.readdirSync(path.join(data, 'instances')).filter((d) => !d.startsWith('.') && !d.startsWith('_'));
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const tasks = async () => (await page.evaluate(() => window.havihub.call('tasks.list'))).value || [];
    const panel = async () => {
      if (!(await page.locator('.downloads').count())) await page.locator(MR ? '.mr-tb-btn[aria-label="Descargas"]' : '.side-btn[aria-label="Descargas"]').click();
      await page.waitForSelector('.downloads');
    };
    const install = async () => {
      const before = profiles();
      page.evaluate(() => window.havihub.call('platforms.installModpack', { source: 'modrinth', projectId: '1KVo5zza', name: 'Fabulously Optimized' })).catch(() => {});
      for (let i = 0; i < 100 && profiles().length === before.length; i++) await page.waitForTimeout(150);
      return profiles().filter((d) => !before.includes(d))[0];
    };

    // ---------------------------------------------------------- pause, then resume
    const dir = await install();
    check(`${layout}: the install started`, Boolean(dir));
    await panel();
    const item = page.locator('.dl-item.running').first();
    await item.locator('.dl-pause').waitFor({ timeout: 10000 });
    check(`${layout}: a download shows Pausar and Cancelar`, (await item.locator('.dl-pause[aria-label="Pausar"]').count()) === 1 && (await item.locator('.dl-cancel[aria-label="Cancelar"]').count()) === 1);
    await item.locator('.dl-pause').click();
    await page.waitForSelector('.dl-item.paused');
    const p1 = (await tasks())[0];
    check(`${layout}: paused, it says so`, p1.paused === true && (await page.locator('.dl-item.paused .dl-detail').textContent()).trim() === 'En pausa');
    check(`${layout}: paused, the button says Seguir`, (await page.locator('.dl-item.paused .dl-pause[aria-label="Seguir"]').count()) === 1);
    check(`${layout}: paused, the bar doesn't spin`, (await page.locator('.dl-item.paused .progress.indeterminate').count()) === 0);
    await page.screenshot({ path: path.join(out, `${layout}-paused.png`) });
    await page.waitForTimeout(3500);
    const p2 = (await tasks())[0];
    check(`${layout}: nothing advances while paused`, p2.progress === p1.progress && p2.status === 'running', `${p1.progress} → ${p2.progress}`);
    await page.locator('.dl-item.paused .dl-pause').click();
    await page.waitForSelector('.dl-item.paused', { state: 'detached' });
    let t = null;
    for (let i = 0; i < 200; i++) {
      t = (await tasks())[0];
      if (t.status !== 'running') break;
      await page.waitForTimeout(300);
    }
    check(`${layout}: resumed, it finishes`, t.status === 'done', `${t.status} ${t.error || ''}`);
    const mods = path.join(data, 'instances', dir, 'minecraft', 'mods');
    const left = fs.existsSync(mods) ? fs.readdirSync(mods).filter((f) => f.endsWith('.part')) : [];
    check(`${layout}: no half files left`, left.length === 0, left.join(', '));

    // ---------------------------------------------------------- pause, then cancel
    // (the first install's files are in the shared store now: without it, they are downloaded again)
    fs.rmSync(path.join(data, 'havihub-store'), { recursive: true, force: true });
    const dir2 = await install();
    await panel();
    const item2 = page.locator('.dl-item.running').first();
    await item2.locator('.dl-pause').waitFor({ timeout: 10000 });
    await item2.locator('.dl-pause').click();
    await page.waitForSelector('.dl-item.paused');
    await page.locator('.dl-item.paused .dl-cancel').click();
    let c = null;
    for (let i = 0; i < 50; i++) {
      c = (await tasks())[0];
      if (c.status !== 'running') break;
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(1500);
    check(`${layout}: a paused download can be cancelled`, c.status === 'cancelled' && !c.paused, c.status);
    check(`${layout}: cancelled, the half-made profile is gone`, !profiles().includes(dir2), dir2);
    await page.screenshot({ path: path.join(out, `${layout}-cancelled.png`) });
    check(`${layout}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  } finally {
    await app.close().catch(() => {});
  }
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
