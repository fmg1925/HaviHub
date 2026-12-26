// The Minecraft version list when making a profile, in both layouts: Estables,
// Snapshots, Antiguas (alpha and beta) and Todas; each row says in words what
// kind of version it is; picking a test or an old version shows a short note;
// old versions only offer Vanilla. The list at several window widths.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-versions.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { until } from './settled.mjs';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-versions'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-ver-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: { 'christmas-2026': true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  let page;
  const rows = () =>
    page.evaluate(() => [...document.querySelectorAll('.version-row')].map((r) => ({ name: r.querySelector('.version-name').textContent, type: r.querySelector('.version-type').textContent, kind: r.querySelector('.version-type').className })));
  const pill = (label) => page.locator('.modal .pill', { hasText: new RegExp(`^${label}$`) }).click();
  const pick = async (v) => {
    await page.locator('.modal .search-input input, .modal input[placeholder="Buscar versión…"]').first().fill(v);
    await page.waitForTimeout(150);
    await page.locator('.version-row', { has: page.locator('.version-name', { hasText: new RegExp(`^${v.replace(/\./g, '\\.')}$`) }) }).click();
    await page.waitForTimeout(400);
  };
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('havihub:create-instance')));
    await page.waitForSelector('.version-row');
    await page.waitForTimeout(300);

    let r = await rows();
    check(`${layout}: Estables shows only stable versions`, r.length > 5 && r.every((x) => x.type === 'Estable'), r.length);
    check(`${layout}: the newest stable is picked and has no note`, (await page.locator('.version-row.active').count()) === 1 && (await page.locator('.version-note').count()) === 0);

    await pill('Antiguas');
    await page.waitForTimeout(200);
    r = await rows();
    const names = r.map((x) => x.name);
    check(`${layout}: Antiguas lists alpha and beta`, ['b1.8.1', 'b1.7.3', 'a1.2.6', 'c0.0.13a', 'rd-132211'].every((n) => names.includes(n)) && r.every((x) => /\bold\b/.test(x.kind)), names.join(','));
    check(`${layout}: alpha and beta in words`, r.find((x) => x.name === 'b1.7.3').type === 'Beta' && r.find((x) => x.name === 'a1.2.6').type === 'Alpha');

    await pick('b1.7.3');
    const note = await page.locator('.version-note').textContent().catch(() => '');
    check(`${layout}: an old version says it has no mods`, note.includes('no admite mods'), note);
    await page.waitForTimeout(600);
    const loaders = await page.evaluate(() => [...document.querySelectorAll('.loader-opt')].map((b) => ({ t: b.textContent.trim(), on: !b.disabled })));
    check(`${layout}: an old version only offers Vanilla`, loaders.filter((l) => l.on).map((l) => l.t).join() === 'Vanilla', JSON.stringify(loaders));
    await page.screenshot({ path: path.join(out, `${layout}-old.png`) });

    // 1.12.2 and 1.8.9: Legacy Fabric and Cleanroom (only there), next to what runs there
    await page.locator('.modal input[placeholder="Buscar versión…"]').first().fill('');
    await pill('Estables');
    await pick('1.12.2');
    await page.waitForTimeout(800);
    const shown = async () => page.evaluate(() => [...document.querySelectorAll('.loader-opt')].map((b) => (b.disabled ? '-' : '') + b.textContent.trim()).join());
    let opts = await shown();
    check(`${layout}: 1.12.2 offers Vanilla, Forge, Legacy Fabric and Cleanroom`, opts === 'Vanilla,Forge,Legacy Fabric,Cleanroom', opts);
    const oneRow = async () =>
      page.evaluate(() => {
        const b = [...document.querySelectorAll('.loader-opt')].map((x) => x.getBoundingClientRect());
        const p = document.querySelector('.loader-picker').getBoundingClientRect();
        return b.every((r) => Math.abs(r.top - b[0].top) < 2 && r.left >= p.left - 1 && r.right <= p.right + 1);
      });
    check(`${layout}: those loaders fill one row`, await oneRow());
    await page.locator('.loader-opt', { hasText: 'Cleanroom' }).click();
    await page.waitForTimeout(900);
    const crNote = await page.locator('.version-note').textContent().catch(() => '');
    check(`${layout}: Cleanroom says it is alpha and uses Java 25`, /alpha/.test(crNote) && /Java 25/.test(crNote), crNote);
    const crVer = await page.locator('.loader-version-select').textContent();
    check(`${layout}: Cleanroom's newest version picked`, crVer.includes('0.7.21-alpha'), crVer);
    await page.screenshot({ path: path.join(out, `${layout}-cleanroom.png`) });
    await page.locator('.loader-opt', { hasText: 'Legacy Fabric' }).click();
    await page.waitForTimeout(900);
    const lfVer = await page.locator('.loader-version-select').textContent();
    check(`${layout}: Legacy Fabric's stable version picked`, lfVer.includes('0.20.1'), lfVer);
    await pick('1.8.9');
    await page.waitForTimeout(800);
    opts = await shown();
    check(`${layout}: 1.8.9 offers Legacy Fabric, not Cleanroom`, opts.includes('Legacy Fabric') && !opts.includes('Cleanroom'), opts);
    await pick('1.20.1');
    await page.waitForTimeout(800);
    opts = await shown();
    check(`${layout}: a new version doesn't show them`, !/Legacy Fabric|Cleanroom/.test(opts) && opts.split(',').length === 5, opts);
    await page.locator('.modal input[placeholder="Buscar versión…"]').first().fill('');
    await pill('Snapshots');
    await page.waitForTimeout(200);
    r = await rows();
    check(`${layout}: Snapshots has no stable or old version`, r.length > 0 && r.every((x) => /\bsnapshot\b/.test(x.kind) && x.type !== 'Estable'), r.length);
    const pre = r.find((x) => /-pre\d+$/.test(x.name));
    const rc = r.find((x) => /-rc\d+$/.test(x.name));
    const exp = r.find((x) => /_unobfuscated|experimental/i.test(x.name));
    const snap = r.find((x) => /^\d\dw\d\d[a-z]$/.test(x.name));
    check(`${layout}: pre-release, release candidate and snapshot told apart`, (!pre || pre.type === 'Pre-release') && (!rc || rc.type === 'Release candidate') && (!snap || snap.type === 'Snapshot') && (!exp || exp.type === 'Experimental') && Boolean(pre && rc && snap), JSON.stringify({ pre, rc, snap, exp }));
    await pick((snap || pre || rc).name);
    const note2 = await page.locator('.version-note').textContent().catch(() => '');
    check(`${layout}: a test version warns about worlds`, note2.includes('Versión de prueba'), note2);

    await page.locator('.modal input[placeholder="Buscar versión…"]').first().fill('');
    await pill('Todas');
    await page.waitForTimeout(200);
    const all = (await rows()).length;
    check(`${layout}: Todas has everything`, all > r.length + 10, all);
    await page.locator('.modal input[placeholder="Buscar versión…"]').first().fill('B1.');
    await page.waitForTimeout(200);
    r = await rows();
    check(`${layout}: search ignores upper or lower case`, r.length >= 2 && r.every((x) => x.name.startsWith('b1.')), r.map((x) => x.name).join());
    await page.locator('.modal input[placeholder="Buscar versión…"]').first().fill('');
    await pill('Todas');
    await pick('1.21.1').catch(() => {});

    // the long names (Release candidate, 1.21.4-pre3…) and dates in one row, at every width
    await pill('Todas');
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await size(w, w < 900 ? 640 : 900);
      // (the window takes its size a moment later)
      const measure = () => page.evaluate(() => {
        const m = document.querySelector('.modal');
        const mr = m.getBoundingClientRect();
        const list = document.querySelector('.version-list');
        const bad = [...document.querySelectorAll('.version-row')].slice(0, 200).filter((row) => {
          const q = row.getBoundingClientRect();
          const parts = [...row.children].map((c) => c.getBoundingClientRect());
          const oneLine = parts.every((p) => Math.abs(p.top - parts[0].top) < 4 && p.height < 28);
          const inside = parts.every((p) => p.left >= q.left - 1 && p.right <= q.right + 1);
          const apart = parts.every((p, i) => i === 0 || p.left >= parts[i - 1].right - 1);
          const t = row.querySelector('.version-type');
          return !(oneLine && inside && apart && t.scrollWidth <= t.clientWidth + 1);
        }).length;
        return { ok: mr.left >= 0 && mr.right <= innerWidth && mr.top >= 0 && mr.bottom <= innerHeight, noX: list.scrollWidth <= list.clientWidth + 1, bad };
      });
      let f;
      await until(async () => (f = await measure()).ok && f.noX && f.bad === 0, 3000);
      check(`${layout} list @${w}: fits, each row on one line, nothing cut`, f.ok && f.noX && f.bad === 0, JSON.stringify(f));
      if (w === 820) await page.screenshot({ path: path.join(out, `${layout}-all-820.png`) });
    }
    await size(1440);
    // a Cleanroom profile made from here
    await page.locator('.modal input[placeholder="Buscar versión…"]').first().fill('');
    await pill('Estables');
    await pick('1.12.2');
    await page.waitForTimeout(800);
    await page.locator('.loader-opt', { hasText: 'Cleanroom' }).click();
    await page.waitForTimeout(900);
    await page.locator('.modal input').first().fill('Cleanroom e2e');
    await page.locator('.modal .btn-primary', { hasText: 'Crear' }).click();
    await page.waitForSelector('.modal .version-row', { state: 'detached', timeout: 20000 });
    await page.waitForTimeout(800);
    const made = await page.evaluate(async () => { const r = await window.havihub.call('instances.list'); return r.value.instances.find((i) => i.name === 'Cleanroom e2e'); });
    check(`${layout}: the profile is Cleanroom 0.7.21-alpha on 1.12.2`, made && made.loader && made.loader.id === 'cleanroom' && made.loader.version === '0.7.21-alpha' && made.mcVersion === '1.12.2', JSON.stringify(made && { l: made.loader, mc: made.mcVersion }));
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    check(`${layout}: ran without throwing`, false, String(e && e.stack ? e.stack : e).slice(0, 500));
    if (page) await page.screenshot({ path: path.join(out, `${layout}-error.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await run('curseforge');
await run('modrinth');
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
