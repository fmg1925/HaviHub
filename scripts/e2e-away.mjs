// Playing on Linux: the engine opens the game without its own windows, what it
// downloads shows in Descargas, Havi Hub gets out of the way once the game is
// there (the tray, on a tiling desktop: they don't minimize) and comes back
// when it closes. An engine with something to ask opens again with its windows.
//   xvfb-run -a node scripts/e2e-away.mjs [folder for the screenshots] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-away'));
fs.mkdirSync(out, { recursive: true });
if (process.platform !== 'linux' || process.arch !== 'x64') {
  console.log('Linux x64 only (its stand-in engine is a script)');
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

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-away-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const started = path.join(work, 'started.log');
  const asks = path.join(work, 'asks'); // there: the engine has something to ask
  const releases = path.join(work, 'releases');
  const build = path.join(work, 'build');
  fs.mkdirSync(releases);
  fs.mkdirSync(build);
  const game = fs.existsSync(path.join(data, 'instances', '26.2 Vanilla', 'minecraft')) ? 'minecraft' : '.minecraft';
  fs.writeFileSync(
    path.join(build, 'PrismLauncher'),
    `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(started)}, a.join(' ') + '|' + (process.env.QT_QPA_PLATFORM || '') + '\\n');
const play = () => {
  const logs = path.join(${JSON.stringify(path.join(data, 'instances', '26.2 Vanilla', game))}, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'latest.log'), '[00:00:00] [main/INFO]: Setting user: Ana\\n');
  require('node:child_process').spawn('sleep', ['5']).on('exit', () => process.exit(0));
};
if (!a.includes('--launch')) process.exit(0);
if (a.includes('offscreen') && fs.existsSync(${JSON.stringify(asks)})) setInterval(() => {}, 1e6);
else if (!a.includes('offscreen')) play();
else {
  let i = 0;
  const t = setInterval(() => {
    fs.writeFileSync(path.join(${JSON.stringify(work)}, 'object'), Buffer.alloc(2e6));
    if (++i === 12) { clearInterval(t); play(); }
  }, 350);
}
${'/'.repeat(2048)}
`,
    { mode: 0o755 },
  );
  execFileSync('tar', ['-czf', path.join(releases, 'PrismLauncher-Linux-Qt6-Portable-12.0.0.tar.gz'), '-C', build, '.']);
  const userData = path.join(work, 'userdata');
  const engine = path.join(work, 'engine');
  fs.mkdirSync(userData);
  // (minimizing is what it does as it comes)
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ importPromptDone: true, welcomeDone: true, tourDone: true, layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge', sandbox: { enabled: false, optedOut: true }, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const env = { ...process.env, HYPRLAND_INSTANCE_SIGNATURE: 'test', HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_ENGINE_DIR: engine, HAVIHUB_MOCK_ENGINE_DIR: releases, HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs') };
  delete env.HAVIHUB_PRISM_EXE;
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'], env });
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible()));
  const starts = () => fs.readFileSync(started, 'utf8').trim().split('\n').filter((l) => l.includes('--launch'));
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await until(() => JSON.parse(fs.readFileSync(path.join(engine, 'engine.json'), 'utf8')).version === '12.0.0');
    const call = (m, ...args) => page.evaluate(([name, a]) => window.havihub.call(name, ...a), [m, args]);
    const play = () => call('instances.launch', '26.2 Vanilla', { offline: true, offlineName: 'Ana' });

    let r = await play();
    check(`${layout}: the engine opens the game without windows, and the game gets no variable for it`, r.ok && (await until(() => /-platform offscreen\|$/.test(starts()[0]))), JSON.stringify(r).slice(0, 200));
    const task = async () => (await call('tasks.list')).value.find((x) => x.kind === 'launch');
    check(`${layout}: what it downloads is in Descargas`, await until(async () => /Descargando los archivos de Minecraft · \d+ MB/.test((await task()).detail)));
    check(`${layout}: Havi Hub is still there meanwhile`, await visible());
    await page.locator('[aria-label="Descargas"], [aria-label="Descargas y tareas"], [data-tip="Descargas"]').first().click().catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${layout}-1-downloading.png`) });
    await page.keyboard.press('Escape');
    check(`${layout}: with the game open, Havi Hub gets out of the way`, await until(async () => !(await visible())));
    check(`${layout}: …and the task is done`, (await task()).status === 'done');
    check(`${layout}: it comes back when the game closes`, await until(visible));
    check(`${layout}: the engine was opened once`, starts().length === 1);

    fs.writeFileSync(asks, '');
    r = await play();
    check(`${layout}: an engine with something to ask opens again with its windows`, r.ok && (await until(() => starts().length === 3)), starts().join('\n'));
    check(`${layout}: …for the same game`, starts()[2].replace(/\|$/, '') === starts()[1].replace(' -platform offscreen|', ''));
    check(`${layout}: …and everything goes on as always`, (await until(async () => !(await visible()))) && (await until(visible)));
    fs.rmSync(asks);

    // its console asked for: that is a window of the engine
    await call('prism.setSettings', { ShowConsole: true });
    r = await play();
    check(`${layout}: with the engine's console turned on, it is shown`, r.ok && (await until(() => starts().length === 4)) && !/offscreen/.test(starts()[3]), starts().at(-1));
    await until(async () => !(await call('instances.running')).value.length);

    await page.locator('[aria-label="Ajustes"]').first().click();
    await page.locator('.settings-item', { hasText: 'Launcher' }).first().click();
    const field = page.locator('.set-sub:text-is("Al iniciar el juego") + .field');
    await field.scrollIntoViewIfNeeded();
    check(`${layout}: Ajustes says what it does here`, /Se esconde en la bandeja/.test(await field.innerText()));
    await field.locator('.select').click();
    await page.waitForTimeout(300);
    check(`${layout}: …and doesn't offer to minimize`, !(await page.locator('.select-menu').innerText()).includes('Se minimiza'));
    await page.screenshot({ path: path.join(out, `${layout}-2-settings.png`) });
    await page.keyboard.press('Escape');
    await page.locator('.settings-item', { hasText: 'Minecraft' }).first().click();
    await page.getByText('Usar los ajustes de Havi').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `${layout}-3-minecraft.png`) });
  } catch (e) {
    check(`${layout}: ran to the end`, false, e.message);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
