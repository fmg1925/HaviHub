// A profile's desktop shortcut pressed with Havi Hub open: it starts that
// profile. Pressed again, it says the game is open already. And a start that
// fails before the engine opens is told once, not twice.
//   xvfb-run -a node scripts/e2e-shortcut.mjs [folder for the screenshots] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-shortcut'));
fs.mkdirSync(out, { recursive: true });
if (process.platform !== 'linux') {
  console.log('Linux only (its stand-in engine is a script)');
  process.exit(0);
}
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true;
    } catch {
      /* not yet */
    }
  }
  return false;
};
const ID = '26.2 Vanilla';

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-shortcut-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const engine = path.join(data, 'prismlauncher');
  const log = path.join(work, 'starts.log');
  fs.writeFileSync(engine, `#!/bin/sh\necho "$@" >> '${log}'\nexec sleep 60\n`, { mode: 0o755 });
  const starts = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData);
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, autoJava: false, minimizeOnLaunch: false, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', sandbox: { enabled: false, optedOut: true }, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const env = { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: engine, HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_SECOND_ANSWER: 'stay' };
  const args = [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const app = await electron.launch({ executablePath: require('electron'), args, env });
  // what the shortcut runs: a second copy, that leaves it to the open one and ends
  const shortcut = () => new Promise((r) => spawn(require('electron'), [...args, '--launch', ID], { env, stdio: 'ignore' }).on('exit', r));
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.waitForSelector(layout === 'modrinth' ? '.mr-inst' : '.group-card');
    await page.evaluate(() => {
      window.told = [];
      new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
        const x = n.nodeType === 1 && (n.matches('.toast') ? n : n.querySelector('.toast'));
        if (x) window.told.push(x.innerText);
      }))).observe(document.body, { childList: true, subtree: true });
    });
    const told = (re) => page.evaluate((s) => window.told.filter((x) => new RegExp(s).test(x)).length, re.source);
    // (its mods changed since they were installed, the fixtures' always have: it asks first)
    const anyway = () => page.locator('.modal button', { hasText: 'Jugar igual' }).click({ timeout: 6000 }).catch(() => {});

    fs.renameSync(engine, `${engine}.off`);
    await shortcut();
    await anyway();
    check(`${layout}: a start without its engine is told`, await until(() => told(/No encuentro el motor/)));
    await page.waitForTimeout(1500);
    check(`${layout}: …once`, (await told(/No encuentro el motor/)) === 1, JSON.stringify(await page.evaluate(() => window.told)));
    await page.screenshot({ path: path.join(out, `${layout}-1-no-engine.png`) });
    fs.renameSync(`${engine}.off`, engine);

    await shortcut();
    await anyway();
    check(`${layout}: the shortcut starts its profile`, await until(() => starts().length === 1 && starts()[0].includes(`--launch ${ID}`)), JSON.stringify([starts(), await page.evaluate(() => window.told)]));
    check(`${layout}: …and no profile is missing`, !(await told(/ya no existe/)));

    const running = () => page.evaluate(() => window.havihub.call('instances.running')).then((r) => r.value);
    await until(async () => (await running()).length === 1);
    // (its log says that the game is there)
    const game = fs.existsSync(path.join(data, 'instances', ID, 'minecraft')) ? 'minecraft' : '.minecraft';
    fs.mkdirSync(path.join(data, 'instances', ID, game, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(data, 'instances', ID, game, 'logs', 'latest.log'), '[00:00:00] [main/INFO]: Setting user: Ana\n');
    await page.waitForTimeout(4000);
    const before = await told(/Iniciando/);
    await shortcut();
    check(`${layout}: pressed again, it says the game is open`, await until(() => told(/ya está abierto/)), JSON.stringify(await page.evaluate(() => window.told)));
    check(`${layout}: …and not that it starts`, (await told(/Iniciando/)) === before && starts().length === 1);
    await page.screenshot({ path: path.join(out, `${layout}-2-open.png`) });
    await page.evaluate((id) => window.havihub.call('instances.stop', id), ID);
    check(`${layout}: closed`, await until(async () => !(await running()).length));
  } catch (e) {
    check(`${layout}: ran to the end`, false, e.message);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
