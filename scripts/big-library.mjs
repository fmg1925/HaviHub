// How the app behaves with a big library: 100 profiles in groups, one of them
// with 300 mods, 30 worlds, 1500 screenshots and 200 servers between them.
// Each number is the median of the runs.
//   npm run build
//   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/big-library.mjs [curseforge|modrinth]
// RUNS=3 runs · LOOPS=0 skips the memory loops · OUT=file.json keeps the results
// HAVIHUB_TRACE=1 also prints every call from the page with how long it took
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
const { encodePng } = require('./png.cjs');
const nbt = require('../src/main/util/nbt.js');
const layout = process.argv[2] || 'curseforge';
const RUNS = Number(process.env.RUNS || 3);
const LOOPS = Number(process.env.LOOPS ?? 1);
const cf = layout === 'curseforge';

// ---------------------------------------------------------------- fixtures
const write = (p, d) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, d);
};
const png = (w, h, seed) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set([(x + seed * 37) & 255, (y * 2 + seed * 11) & 255, ((x >> 4) * (y >> 4) * 9 + seed * 53) & 255, 255], (y * w + x) * 4);
  return encodePng(w, h, data);
};
const jar = (file, entries) =>
  new Promise((done) => {
    const z = new yazl.ZipFile();
    for (const [name, buf] of Object.entries(entries)) z.addBuffer(Buffer.from(buf), name);
    z.end();
    z.outputStream.pipe(fs.createWriteStream(file)).on('close', done);
  });

async function fixtures(data) {
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const inst = path.join(data, 'instances');
  const groupsFile = path.join(inst, 'instgroups.json');
  const groups = JSON.parse(fs.readFileSync(groupsFile, 'utf8'));
  const shots = Array.from({ length: 12 }, (_, i) => png(320, 180, i));
  const { tag, T } = nbt;
  const now = Date.now();
  for (let p = 0; p < 100; p++) {
    const id = p ? `Profile ${String(p).padStart(3, '0')}` : 'Big Pack';
    const dir = path.join(inst, id);
    const game = path.join(dir, 'minecraft');
    write(path.join(dir, 'instance.cfg'), `[General]\nConfigVersion=1.3\nInstanceType=OneSix\nname=${id}\niconKey=default\nlastLaunchTime=${now - p * 3600000}\ntotalTimePlayed=${p * 60}\n`);
    write(path.join(dir, 'mmc-pack.json'), JSON.stringify({ components: [{ uid: 'net.minecraft', version: '26.2' }, { uid: 'net.fabricmc.fabric-loader', version: '0.20.1' }], formatVersion: 1 }));
    const servers = [0, 1].map((i) => ({ name: tag.string(`Server ${p}-${i}`), ip: tag.string(`s${p}-${i}.example.net`) }));
    write(path.join(game, 'servers.dat'), nbt.serialize({ name: '', value: { servers: tag.list(T.Compound, servers) } }));
    for (let i = 0; i < 15; i++) {
      const f = path.join(game, 'screenshots', `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (p % 28)).padStart(2, '0')}_12.00.${String(i).padStart(2, '0')}.png`);
      write(f, shots[(p + i) % shots.length]);
      const t = new Date(now - (i * 30 + (p % 28)) * 86400000);
      fs.utimesSync(f, t, t);
    }
    if (p >= 10) (groups.groups[`Group ${p % 9}`] ||= { hidden: false, instances: [] }).instances.push(id);
  }
  write(groupsFile, JSON.stringify(groups));
  const game = path.join(inst, 'Big Pack', 'minecraft');
  fs.mkdirSync(path.join(game, 'mods'), { recursive: true });
  for (let i = 0; i < 300; i++) {
    const id = `mod${String(i).padStart(3, '0')}`;
    const meta = { schemaVersion: 1, id, version: `1.0.${i}`, name: `Mod number ${i}`, description: `Fixture mod ${i}`, authors: [`Author ${i % 20}`], environment: '*', icon: 'icon.png' };
    await jar(path.join(game, 'mods', `${id}-1.0.${i}.jar`), { 'fabric.mod.json': JSON.stringify(meta), 'icon.png': png(64, 64, i) });
  }
  for (let i = 0; i < 30; i++) {
    const world = { LevelName: tag.string(`World ${i}`), GameType: tag.int(0), LastPlayed: tag.long(now - i * 86400000) };
    write(path.join(game, 'saves', `World ${i}`, 'level.dat'), nbt.serialize({ name: '', value: { Data: tag.compound(world) } }, { gzip: true }));
    write(path.join(game, 'saves', `World ${i}`, 'icon.png'), png(64, 64, i));
  }
}

// ---------------------------------------------------------------- one run
const SECTIONS = cf
  ? ['.top-tabs > :first-child', '.top-tab:has-text("Descubrir")', '.top-tab:has-text("Servidores")', '.top-tab:has-text("Capturas")', '.top-tab:has-text("Skins")']
  : ['.mr-navbtn[aria-label="Inicio"]', '.mr-navbtn[aria-label="Descubrir"]', '.mr-navbtn[aria-label="Servidores"]', '.mr-navbtn[aria-label="Capturas"]', '.mr-navbtn[aria-label="Skins"]'];
const BIG = cf ? '.inst-card:has-text("Big Pack"), .inst-row:has-text("Big Pack")' : '.mr-inst:has-text("Big Pack"), .mr-inst[aria-label="Big Pack"], .inst-card:has-text("Big Pack")';
const ROWS = '.ctable-row, .ctile, .clist-row, .mr-tr:not(.mr-th)';

async function run(work, n) {
  const user = path.join(work, `userdata${n}`);
  const data = path.join(work, 'PrismLauncher');
  write(path.join(user, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, welcomeDone: true, tourDone: true, layout, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), seasons: { halloween: false, christmas: false, newyear: false, scares: false } }));
  const r = {};
  const t0 = Date.now();
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc'],
    env: { ...process.env, HAVIHUB_USER_DATA: user, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  if (process.env.HAVIHUB_TRACE) app.process().stderr.on('data', (d) => process.stderr.write(d));
  try {
    // how long the main process could not answer: a timer that arrives late
    await app.evaluate(() => {
      let last = performance.now();
      globalThis.lag = 0;
      setInterval(() => {
        const now = performance.now();
        globalThis.lag = Math.max(globalThis.lag, now - last - 10);
        last = now;
      }, 10);
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(60000);
    await page.waitForSelector(cf ? '.group-card' : '.mr-inst', { timeout: 60000 });
    r.start = Date.now() - t0;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.evaluate(() => {
      window.tasks = [];
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.tasks.push(e.duration))).observe({ type: 'longtask', buffered: true });
    });
    await page.waitForTimeout(2000);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const blocked = async (name) => {
      r[`${name} longtask`] = Math.round(await page.evaluate(() => Math.max(0, ...window.tasks.splice(0))));
      r[`${name} mainlag`] = Math.round(await app.evaluate(() => {
        const v = globalThis.lag;
        globalThis.lag = 0;
        return v;
      }));
    };
    await blocked('start');

    // click → what was asked for is drawn (and painted), with nothing left loading
    const open = async (name, sel, ready, count = 1) => {
      await page.locator(sel).first().waitFor();
      const from = await page.evaluate(() => performance.now());
      await page.locator(sel).first().click();
      r[name] = await page.evaluate(
        ([from, ready, count]) =>
          new Promise((done) => {
            const tick = () => {
              const ok = document.querySelectorAll(ready).length >= count && !document.querySelector('main .spinner, .mr-main .spinner');
              if (ok || performance.now() - from > 30000) requestAnimationFrame(() => setTimeout(() => done(ok ? Math.round(performance.now() - from) : -1), 0));
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
        [from, ready, count],
      );
      await page.waitForTimeout(1500);
      await blocked(name);
    };
    // 30 steps down the list that `item` is in: the typical and the worst frame
    const scroll = async (name, item) => {
      const frames = await page.evaluate(async (item) => {
        let el = document.querySelector(item);
        while (el && !(el.scrollHeight > el.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
        if (!el) return [-1];
        const frame = () => new Promise((d) => requestAnimationFrame(() => setTimeout(d, 0)));
        const out = [];
        for (let i = 1; i <= 30; i++) {
          const t = performance.now();
          el.scrollTop = ((el.scrollHeight - el.clientHeight) * i) / 30;
          await frame();
          out.push(performance.now() - t);
        }
        el.scrollTop = 0;
        await frame();
        return out;
      }, item);
      frames.sort((a, b) => a - b);
      r[`${name} frame`] = Math.round(frames[frames.length >> 1]);
      r[`${name} worst`] = Math.round(frames.at(-1));
      await blocked(name);
    };
    // each key → the list drawn for it: the worst one
    const type = async (name, text) => {
      // (the Modrinth layout's fields are always there; its home has none)
      const field = page.locator(cf ? '.xsearch-btn:visible' : '.mr-search input:visible').first();
      if (!cf && !(await field.count())) return;
      await field.click();
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        window.keys = [];
        window.addEventListener(
          'input',
          () => {
            const t = performance.now();
            requestAnimationFrame(() => setTimeout(() => window.keys.push(performance.now() - t), 0));
          },
          { capture: true, signal: (window.stop = new AbortController()).signal },
        );
      });
      for (const c of text) {
        await page.keyboard.type(c);
        await page.waitForTimeout(150);
      }
      for (let i = 0; i < text.length; i++) {
        await page.keyboard.press('Backspace');
        await page.waitForTimeout(150);
      }
      r[`${name} key`] = Math.round(await page.evaluate(() => (window.stop.abort(), Math.max(...window.keys))));
      await blocked(name);
    };

    await type('library search', 'profile 0');
    await page.keyboard.press('Escape');
    await open('open mods', BIG, ROWS, 300);
    await scroll('mods scroll', ROWS);
    await type('mods search', 'number 1');
    await page.keyboard.press('Escape');
    await open('screenshots', SECTIONS[3], '.gallery-shot');
    await scroll('shots scroll', '.gallery-shot');
    await open('settings', '[aria-label="Ajustes"]', '.settings, .mr-settings-window');
    if (cf) await page.locator('.settings-close').click();
    else await page.keyboard.press('Escape');

    if (LOOPS) {
      const memory = async () => {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('HeapProfiler.collectGarbage');
        const { usedSize } = await cdp.send('Runtime.getHeapUsage');
        const { nodes } = await cdp.send('Memory.getDOMCounters');
        await cdp.detach();
        const main = await app.evaluate(() => {
          globalThis.gc?.();
          return process.memoryUsage().heapUsed;
        });
        const all = await app.evaluate(({ app }) => app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0));
        return { page: Math.round(usedSize / 1048576), nodes, main: Math.round(main / 1048576), all: Math.round(all / 1024) };
      };
      const loop = async (changes) => {
        for (let i = 0; i < changes; i++) {
          await page.locator(SECTIONS[i % SECTIONS.length]).first().click();
          await page.waitForTimeout(700);
        }
        await page.locator(SECTIONS[0]).first().click();
        await page.waitForTimeout(3000);
      };
      await loop(10);
      const a = await memory();
      await loop(40);
      const b = await memory();
      for (const k of Object.keys(a)) {
        r[`mem ${k} before`] = a[k];
        r[`mem ${k} after 40`] = b[k];
      }
      await blocked('loops');
    }
  } finally {
    await app.close().catch(() => {});
  }
  return r;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-big-'));
try {
  await fixtures(path.join(work, 'PrismLauncher'));
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    runs.push(await run(work, i));
    console.error(`run ${i + 1}: ${JSON.stringify(runs[i])}`);
  }
  const median = Object.fromEntries(Object.keys(runs[0]).map((k) => [k, runs.map((r) => r[k]).sort((a, b) => a - b)[runs.length >> 1]]));
  console.log(JSON.stringify(median, null, 1));
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ median, runs }, null, 1));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
