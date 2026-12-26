// The profile's Rendimiento (benchmark) tab in the real app: saved results
// listed for the profile (and for all of them), two compared side by side
// with their differences, a result's details, a series of the standard test
// shown as its average, a warning when two different tests are compared,
// and a start that is refused while the engine is already open (and leaves
// no benchmark world behind; the FPS cap and Dynamic FPS, lifted for the
// run, are put back). (scripts/bench-test.mjs measures the real game; this
// checks the page.)
//   xvfb-run -a node scripts/e2e-bench.mjs [outDir] [curseforge|modrinth]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const bench = require('../src/main/bench.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-bench'));
const LAYOUT = process.argv[3] || 'curseforge';
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-bench-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
// the profile caps its FPS and has Dynamic FPS: a run lifts both, and puts
// them back
const profileDir = ['minecraft', '.minecraft'].map((d) => path.join(data, 'instances', '1.21.8 PVP', d)).find((d) => fs.existsSync(d));
const optionsFile = path.join(profileDir, 'options.txt');
const ownOptions = (fs.existsSync(optionsFile) ? fs.readFileSync(optionsFile, 'utf8').replace(/^(maxFps|enableVsync|inactivityFpsLimit):.*\n/gm, '') : 'version:4440\n') + 'maxFps:120\nenableVsync:true\ninactivityFpsLimit:"afk"\n';
fs.writeFileSync(optionsFile, ownOptions);
const dynamicFps = path.join(profileDir, 'mods', 'dynamic-fps-3.11.10+minecraft-1.21.8-fabric.jar');
fs.mkdirSync(path.dirname(dynamicFps), { recursive: true });
await new Promise((resolve, reject) => {
  const zip = new (require('yazl').ZipFile)();
  zip.addBuffer(Buffer.from(JSON.stringify({ schemaVersion: 1, id: 'dynamic_fps', version: '3.11.10', name: 'Dynamic FPS', environment: 'client' })), 'fabric.mod.json');
  zip.end();
  zip.outputStream.pipe(fs.createWriteStream(dynamicFps)).on('close', resolve).on('error', reject);
});
const userData = path.join(work, 'userdata');
fs.mkdirSync(path.join(userData, 'benchmarks'), { recursive: true });
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, language: 'es', layout: LAYOUT, themePreset: LAYOUT === 'modrinth' ? 'modrinth' : 'forge' }));

// two runs of one profile (OpenJDK and GraalVM) and one of another
const PROFILE = '1.21.8 PVP';
const NAME = '[1.21.8] PVP';
function result(run, { profileId = PROFILE, name = NAME, label, java, vendor, base, mods, render }) {
  const samples = [];
  for (let i = 0; i < 60; i++) samples.push({ fps: base + ((i * 7) % 23) - 11, mspt: 18 + (i % 5), heap: 2100 + i * 10, gc: i % 4 === 0 ? 1 : 0, gcMs: i % 4 === 0 ? 6 : 0, cpu: 38 + (i % 6), sysCpu: 30, threads: 61 });
  return {
    version: 1,
    run,
    label,
    profileId,
    startedAt: Date.parse(`2026-12-1${run.slice(7, 8)}T20:00:00Z`),
    endedAt: 0,
    mode: 'auto',
    warmup: 10,
    length: 60,
    end: 'complete',
    java: bench.javaLabel({ 'java.vm.name': 'OpenJDK 64-Bit Server VM', 'java.runtime.version': java, 'java.vm.vendor': vendor }),
    header: { 'java.vm.name': 'OpenJDK 64-Bit Server VM', 'java.vm.vendor': vendor, 'java.runtime.version': java, jvmArgs: ['-Xms512m', '-Xmx6144m'], maxHeap: 6442450944, gc: ['G1 Young Generation', 'G1 Old Generation'], glDriver: 'nvidia' },
    stats: bench.stats(samples),
    series: samples.map((s) => [s.fps, s.mspt, s.heap, s.cpu]),
    context: {
      profile: { id: profileId, name, mcVersion: '1.20.1', loader: { id: 'fabric', version: '0.16.9' } },
      mods,
      shaders: '',
      options: { renderDistance: String(render), simulationDistance: '8', graphicsMode: '1', maxFps: '260', enableVsync: 'false' },
      computer: { cpu: '13th Gen Intel(R) Core(TM) i7-13700HX', threads: 24, ramMB: 31800, os: 'CachyOS · linux', gpus: [{ name: 'NVIDIA GeForce RTX 5060 Laptop GPU', active: true, driver: '580' }] },
    },
  };
}
const mods = [
  { name: 'Sodium', version: '0.5.11', modId: 'sodium' },
  { name: 'Lithium', version: '0.11.2', modId: 'lithium' },
];
const runs = [
  result('20261211-200000-aaaaaa', { label: 'OpenJDK 21', java: '21.0.9+10', vendor: 'Arch Linux', base: 140, mods, render: 12 }),
  result('20261212-200000-bbbbbb', { label: 'GraalVM 25', java: '25+37-jvmci', vendor: 'GraalVM Community', base: 155, mods: [...mods.slice(0, 1).map((m) => ({ ...m, version: '0.6.0' })), { name: 'FerriteCore', version: '6.0.1', modId: 'ferritecore' }], render: 16 }),
  result('20261213-200000-cccccc', { profileId: 'The Fog', name: 'The Fog', label: '', java: '21.0.9+10', vendor: 'Arch Linux', base: 90, mods, render: 12 }),
];
// a series of three runs of the standard test, on the other profile
const SERIES = '20261210-100001-ddddd1';
for (let i = 1; i <= 3; i++) {
  const r = result(`20261210-10000${i}-ddddd${i}`, { profileId: 'The Fog', name: 'The Fog', label: 'Serie GraalVM', java: '25+37-jvmci', vendor: 'GraalVM Community', base: 100 + i * 4, mods, render: 12 });
  runs.push({ ...r, scenario: 'standard', scenarioVersion: 1, seed: '7262091305829542011', repeat: { id: SERIES, index: i, total: 3 } });
}
for (const r of runs) fs.writeFileSync(path.join(userData, 'benchmarks', `${r.run}.json`), JSON.stringify(r));

const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
  env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 864));
  // the seasonal theme's notice (it sits over the list)
  await page.waitForSelector('.mr-inst, .inst-card', { timeout: 20000 });
  await page.waitForTimeout(800);
  const notice = page.locator('button', { hasText: /^Entendido$/ });
  if (await notice.count()) await notice.first().click();
  // the profile's page
  if (LAYOUT === 'modrinth') {
    await page.waitForSelector('.mr-inst', { timeout: 20000 });
    await page.locator('.mr-inst', { hasText: NAME }).first().click();
  } else {
    await page.waitForSelector('.inst-card', { timeout: 20000 });
    await page.locator('.inst-card', { hasText: NAME }).first().locator('.inst-card-img').click();
  }
  await page.locator('[role="tab"]', { hasText: /^Avanzado$/ }).click();
  await page.locator('[role="tab"]', { hasText: /^Rendimiento$/ }).click();
  await page.waitForSelector('.bench-tab', { timeout: 10000 });
  await page.waitForSelector('.bench-table tbody tr', { timeout: 10000 });
  const rows = await page.locator('.bench-table:not(.bench-compare) tbody tr').allInnerTexts();
  check("this profile's two runs, newest first", rows.length === 2 && /GraalVM 25/.test(rows[0]) && /OpenJDK 21/.test(rows[1]), rows.map((r) => r.replace(/\s+/g, ' ').slice(0, 70)).join(' / '));
  check('with Java, FPS, 1% low, MSPT and TPS', /GraalVM CE 25/.test(rows[0]) && /\b15\d\b/.test(rows[0]) && /20\.0/.test(rows[0]), rows[0].replace(/\s+/g, ' '));
  check('the start options are there', (await page.locator('.bench-card', { hasText: 'Medir rendimiento' }).count()) === 1 && (await page.locator('button', { hasText: /^Medir$/ }).isEnabled()));
  const startCard = page.locator('.bench-card', { hasText: 'Medir rendimiento' });
  check('the standard test is the default, with the repeat option', (await startCard.locator('.pill.active, .pill[aria-pressed="true"], .pill[aria-selected="true"]', { hasText: /^Estándar$/ }).count()) === 1 && (await startCard.locator('.checkbox', { hasText: 'Repetir 3 veces' }).count()) === 1, (await startCard.innerText()).replace(/\s+/g, ' ').slice(0, 200));
  await startCard.locator('.pill', { hasText: /^Libre$/ }).click();
  await page.waitForTimeout(200);
  check('the free test asks for warm-up and length', /Calentamiento/.test(await startCard.innerText()) && /Duración/.test(await startCard.innerText()));
  await startCard.locator('.pill', { hasText: /^Estándar$/ }).click();
  await page.waitForTimeout(200);
  check('the standard test does not', !/Calentamiento/.test(await startCard.innerText()));
  await page.screenshot({ path: path.join(out, `bench-list-${LAYOUT}.png`) });

  // every profile
  await page.locator('.pill', { hasText: 'Todos los perfiles' }).click();
  await page.waitForTimeout(300);
  check('"Todos los perfiles" shows the other profile\'s runs too, and the series row', (await page.locator('.bench-table:not(.bench-compare) tbody tr').count()) === 7);
  const seriesRow = page.locator('.bench-table:not(.bench-compare) tbody tr.bench-series');
  const seriesText = (await seriesRow.count()) === 1 ? await seriesRow.innerText() : '';
  check('the series: its average and spread', /Media de 3/.test(seriesText) && /±/.test(seriesText), seriesText.replace(/\s+/g, ' ').slice(0, 140));
  const freeRow = page.locator('.bench-table:not(.bench-compare) tbody tr', { has: page.locator('.bench-name', { hasText: /^OpenJDK 21/ }) });
  await seriesRow.locator('.checkbox').click();
  await freeRow.locator('.checkbox').click();
  await page.waitForSelector('.bench-compare', { timeout: 5000 });
  const mixed = await page.locator('.bench-card', { hasText: 'Comparación' }).innerText();
  check('a series against a free run: warned, not the same test', /pruebas distintas/.test(mixed) && /media de 3/.test(mixed) && /±/.test(mixed), mixed.replace(/\s+/g, ' ').slice(0, 200));
  await page.locator('.bench-card', { hasText: 'Comparación' }).screenshot({ path: path.join(out, `bench-series-${LAYOUT}.png`) });
  await seriesRow.locator('.checkbox').click();
  await freeRow.locator('.checkbox').click();
  await page.waitForTimeout(200);
  await page.locator('.pill', { hasText: 'Este perfil' }).click();

  // details of one
  await page.locator('.bench-name', { hasText: 'OpenJDK 21' }).click();
  await page.waitForSelector('.bench-detail .bench-chart svg polyline', { timeout: 5000 });
  const detail = await page.locator('.bench-detail').innerText();
  check('details: FPS, tick, memory, collector, CPU, Java, game, settings, PC', ['mediana', 'TPS', 'MB', 'G1 Young', 'CPU', 'OpenJDK', 'fabric', 'renderDistance: 12', 'RTX 5060', 'controlador nvidia'].every((s) => detail.includes(s)), detail.replace(/\s+/g, ' ').slice(0, 160));
  await page.locator('.bench-detail').screenshot({ path: path.join(out, `bench-detail-${LAYOUT}.png`) });
  await page.locator('.bench-name', { hasText: 'OpenJDK 21' }).click();

  // compare the two
  const boxes = page.locator('.bench-table:not(.bench-compare) tbody tr .checkbox');
  await boxes.nth(1).click();
  await boxes.nth(0).click();
  await page.waitForSelector('.bench-compare', { timeout: 5000 });
  const cmp = await page.locator('.bench-card', { hasText: 'Comparación' }).innerText();
  check('the comparison: the first ticked is the base, the other in %', /OpenJDK 21[\s\S]*GraalVM 25/.test(cmp) && /\+\d+\.\d%/.test(cmp), cmp.replace(/\s+/g, ' ').slice(0, 200));
  await page.waitForFunction(() => document.querySelectorAll('.bench-card .bench-chart polyline').length >= 2, null, { timeout: 5000 }).catch(() => {});
  check('two lines in the chart', (await page.locator('.bench-card', { hasText: 'Comparación' }).locator('polyline').count()) === 2);
  check('differences marked: Java and render distance', (await page.locator('.bench-differs', { hasText: 'Java' }).count()) === 1 && (await page.locator('.bench-differs', { hasText: 'renderDistance' }).count()) === 1);
  check('mods that differ: Sodium version, Lithium and FerriteCore only in one', /Mods distintos \(3\)/.test(cmp) && /Lithium[\s\S]*no está/.test(cmp) && /Sodium[\s\S]*0\.5\.11[\s\S]*0\.6\.0/.test(cmp) && /FerriteCore[\s\S]*no está/.test(cmp));
  await page.locator('.bench-card', { hasText: 'Comparación' }).scrollIntoViewIfNeeded();
  await page.locator('.bench-card', { hasText: 'Comparación' }).screenshot({ path: path.join(out, `bench-compare-${LAYOUT}.png`) });

  // a start the engine hands over and ends at once (the fixture engine is a
  // script), as an engine that was already open does: the run shows, then
  // ends saying why, with nothing saved
  await page.locator('button', { hasText: /^Medir$/ }).click();
  await page.waitForSelector('.bench-run', { timeout: 10000 });
  check('the run shows while the game starts', /Abriendo el juego/.test(await page.locator('.bench-run').innerText()));
  const during = fs.readFileSync(optionsFile, 'utf8');
  check('while it runs: unlimited FPS, no VSync, no idle cap', /^maxFps:260$/m.test(during) && /^enableVsync:false$/m.test(during) && /^inactivityFpsLimit:"minimized"$/m.test(during), during.replace(/\n/g, ' ').slice(-120));
  check('and Dynamic FPS paused', !fs.existsSync(dynamicFps) && fs.existsSync(`${dynamicFps}.disabled`));
  await page.screenshot({ path: path.join(out, `bench-run-${LAYOUT}.png`) });
  await page.waitForSelector('.bench-run', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(500);
  const msg = await page.locator('.toasts').innerText().catch(() => '');
  check('it ends saying why', /se cerró antes de medir/.test(msg), msg.replace(/\s+/g, ' ').slice(0, 140));
  check('nothing saved', fs.readdirSync(path.join(userData, 'benchmarks')).length === runs.length, fs.readdirSync(path.join(userData, 'benchmarks')).join(' '));
  const gameDirs = ['minecraft', '.minecraft'].map((d) => path.join(data, 'instances', PROFILE, d));
  check("afterwards the profile's own settings are back", fs.readFileSync(optionsFile, 'utf8') === ownOptions);
  check('and Dynamic FPS is on again', fs.existsSync(dynamicFps) && !fs.existsSync(`${dynamicFps}.disabled`));
  check('and the game folder keeps nothing of it', gameDirs.every((d) => !fs.existsSync(path.join(d, 'havihub-benchmark'))));
  const worlds = gameDirs.flatMap((d) => (fs.existsSync(path.join(d, 'saves')) ? fs.readdirSync(path.join(d, 'saves')) : [])).filter((n) => n.startsWith('havihub-bench-'));
  check('nor its benchmark world', worlds.length === 0, worlds.join(' '));

  // removing one
  await page.keyboard.press('Escape');
  await page.locator('.bench-table:not(.bench-compare) tbody tr', { hasText: 'OpenJDK 21' }).locator('button[title="Eliminar"], .icon-btn[data-tip="Eliminar"]').first().click();
  await page.locator('.modal button', { hasText: /^Eliminar$/ }).click();
  await page.waitForTimeout(500);
  check('a result can be deleted', !fs.existsSync(path.join(userData, 'benchmarks', '20261211-200000-aaaaaa.json')) && (await page.locator('.bench-table:not(.bench-compare) tbody tr').count()) === 1);
} catch (e) {
  console.error('FAILED', e.message.slice(0, 800));
  failed++;
}
await app.close().catch(() => {});
fs.rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
