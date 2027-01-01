// The crash doctor, in both layouts: after a crash, "Por qué se cerró" says
// what happened in plain words and fixes it in one click (turn a mod off,
// give the profile more memory, look for the missing mod); the crash report
// stays open behind it, with the same answer on top. A crash it cannot read
// still gets the old notice. Then the dialog at several window widths.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-crashdoctor.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-crashdoctor'));
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

const MIXIN = `---- Minecraft Crash Report ----
// Who set us up the TNT?

Time: 2026-12-16 10:00:00
Description: Initializing game

java.lang.RuntimeException: Mixin transformation of net.minecraft.client.gui.screen.Screen failed
	at net.fabricmc.loader.impl.launch.knot.KnotClassDelegate.getPostMixinClassByteArray(KnotClassDelegate.java:427)
Caused by: org.spongepowered.asm.mixin.injection.throwables.InjectionError: Critical injection failure: Mixin [sodium-extra.mixins.json:gui.MixinScreen] from mod sodium-extra failed injection check
`;
const MISSING = `---- Minecraft Crash Report ----
Description: Mod resolution failed

net.fabricmc.loader.impl.FormattedException: Some of your mods are incompatible with the game or each other!
More details:
	 - Mod 'Sodium Extra' (sodium-extra) 0.9.4 requires any version of mod 'Reese's Sodium Options' (reeses-sodium-options), which is missing!
`;
const OOM = `[10:00:01] [Render thread/INFO]: Loading world
[10:00:09] [Render thread/ERROR]: Unreported exception thrown!
java.lang.OutOfMemoryError: Java heap space
`;
const UNKNOWN = `---- Minecraft Crash Report ----
Description: Something odd

java.lang.IllegalStateException: nothing anyone can name
	at java.base/java.lang.Thread.run(Thread.java:1583)
`;

async function run(layout) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-crashdoctor-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const instDir = path.join(data, 'instances', '26.2 Vanilla');
  const game = path.join(instDir, 'minecraft');
  const modsDir = path.join(game, 'mods');
  fs.mkdirSync(path.join(game, 'crash-reports'), { recursive: true });
  fs.mkdirSync(path.join(game, 'logs'), { recursive: true });
  const files = {
    mixin: 'crash-reports/crash-2026-12-16_10.00.00-client.txt',
    missing: 'crash-reports/crash-2026-12-16_10.05.00-client.txt',
    unknown: 'crash-reports/crash-2026-12-16_10.10.00-client.txt',
  };
  fs.writeFileSync(path.join(game, files.mixin), MIXIN);
  fs.writeFileSync(path.join(game, files.missing), MISSING);
  fs.writeFileSync(path.join(game, files.unknown), UNKNOWN);
  fs.writeFileSync(path.join(game, 'logs', 'latest.log'), OOM);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))) }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
  });
  const errors = [];
  const size = (w, h = 900) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  const crash = (file) =>
    app.evaluate((_, file) => {
      // same path the launcher uses to tell the page
      process.emit('havihub-test-emit', 'instance:running', { id: '26.2 Vanilla', running: false, code: 1, crashed: true, crash: { file }, failed: false });
    }, file);
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await size(1440);
    await page.waitForSelector('.mr-inst, .inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const dialog = page.locator('.doctor-dialog');
    const closeDialog = async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
    };

    // 1. a mod that clashed: the dialog names it and turns it off
    await crash(files.mixin);
    await dialog.waitFor();
    await page.waitForTimeout(400);
    const title = (await dialog.locator('.modal-title, h2').first().textContent()).trim();
    check(`${layout}: dialog says why the profile closed`, /Por qué se cerró \[26\.2\] Vanilla/.test(title), title);
    const head = (await dialog.locator('.doctor-text h3').textContent()).trim();
    check(`${layout}: in plain words, naming the mod`, head === 'Sodium Extra chocó con otro mod o con esta versión', head);
    const detail = (await dialog.locator('.doctor-text p').textContent()).trim();
    check(`${layout}: with what to do`, detail.length > 20 && !/Exception|Mixin|java\./.test(detail), detail);
    check(`${layout}: the log is open behind it`, await page.locator('.logs-tab').isVisible());
    const disableBtn = dialog.locator('.doctor-actions .btn', { hasText: 'Desactivar Sodium Extra' });
    check(`${layout}: first fix is the main button`, (await dialog.locator('.doctor-actions .btn').first().getAttribute('class')).includes('btn-primary'));
    check(`${layout}: and the bisect search is offered`, await dialog.locator('.btn', { hasText: 'Buscar el mod culpable' }).isVisible());
    await page.screenshot({ path: path.join(out, `${layout}-mixin-1440.png`) });

    // the dialog fits at every width, with nothing cut
    for (const w of [1440, 1200, 1050, 950, 820]) {
      await size(w, w < 900 ? 640 : 900);
      await page.waitForTimeout(250);
      const fit = await page.evaluate(() => {
        const m = document.querySelector('.doctor-dialog');
        const r = m.getBoundingClientRect();
        const inside = (el) => {
          const b = el.getBoundingClientRect();
          return b.left >= r.left - 1 && b.right <= r.right + 1;
        };
        const btns = [...m.querySelectorAll('.btn')];
        const body = m.querySelector('.modal-body') || m;
        const h3 = parseFloat(getComputedStyle(m.querySelector('.doctor-text h3')).fontSize);
        const p = parseFloat(getComputedStyle(m.querySelector('.doctor-text p')).fontSize);
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight, btns: btns.every(inside), noScrollX: body.scrollWidth <= body.clientWidth + 1, h3, p };
      });
      check(`${layout} @${w}: dialog inside the window`, fit.left >= 0 && fit.right <= fit.vw && fit.top >= 0 && fit.bottom <= fit.vh, JSON.stringify(fit));
      check(`${layout} @${w}: buttons inside, no sideways scroll`, fit.btns && fit.noScrollX);
      check(`${layout} @${w}: readable text`, fit.h3 >= 15 && fit.p >= 13, `${fit.h3}/${fit.p}`);
      if (w === 820) await page.screenshot({ path: path.join(out, `${layout}-mixin-820.png`) });
    }
    await size(1440);
    await page.waitForTimeout(250);

    await disableBtn.click();
    await page.waitForTimeout(800);
    const off = fs.existsSync(path.join(modsDir, 'sodium-extra-fabric-0.9.4+mc26.2.jar.disabled')) && !fs.existsSync(path.join(modsDir, 'sodium-extra-fabric-0.9.4+mc26.2.jar'));
    check(`${layout}: the mod was turned off (not deleted)`, off);
    check(`${layout}: the button shows it is done`, await disableBtn.isDisabled());
    const toast1 = await page.locator('.toast').last().textContent().catch(() => '');
    check(`${layout}: a short note says what changed`, /Sodium Extra quedó desactivado/.test(toast1), toast1);

    // "Ver el informe" closes it; the crash report shows the same answer on top
    await dialog.locator('.btn', { hasText: 'Ver el informe' }).click();
    await dialog.waitFor({ state: 'detached' });
    const banner = page.locator('.doctor-banner');
    await banner.waitFor();
    const btext = (await banner.textContent()).replace(/\s+/g, ' ');
    check(`${layout}: the report has the answer on top`, btext.includes('Sodium Extra chocó con otro mod'), btext);
    await page.screenshot({ path: path.join(out, `${layout}-banner.png`) });
    await banner.locator('.btn', { hasText: 'Cómo arreglarlo' }).click();
    await dialog.waitFor();
    check(`${layout}: "Cómo arreglarlo" opens the doctor again`, await dialog.locator('.doctor-actions .btn').first().isVisible());
    await closeDialog();
    for (const w of [1050, 820]) {
      await size(w, w < 900 ? 640 : 900);
      await page.waitForTimeout(250);
      const b = await page.evaluate(() => {
        const el = document.querySelector('.doctor-banner');
        const r = el.getBoundingClientRect();
        const btns = [...el.querySelectorAll('.btn')].every((x) => {
          const q = x.getBoundingClientRect();
          return q.right <= r.right + 1 && q.width > 40;
        });
        const txt = el.querySelector('.log-diagnosis-list').getBoundingClientRect().width;
        return { btns, txt, overflow: el.scrollWidth > el.clientWidth + 1 };
      });
      check(`${layout} @${w}: banner buttons fit and the text is readable`, b.btns && b.txt >= 200 && !b.overflow, JSON.stringify(b));
    }
    await size(1440);

    // 2. a missing mod: the button looks it up
    await crash(files.missing);
    await dialog.waitFor();
    const head2 = (await dialog.locator('.doctor-text h3').textContent()).trim();
    check(`${layout}: a missing mod is named`, /Sodium Extra le falta Reese's Sodium Options/.test(head2), head2);
    await dialog.locator('.doctor-actions .btn', { hasText: "Buscar Reese's Sodium Options" }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForTimeout(1200);
    const q = await page.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value).find((v) => /Reese/.test(v)) || '');
    check(`${layout}: the search opens with its name`, /Reese's Sodium Options/.test(q), q);

    // 3. out of memory: one click gives the profile more
    await crash('logs/latest.log');
    await dialog.waitFor();
    const head3 = (await dialog.locator('.doctor-text h3').textContent()).trim();
    check(`${layout}: out of memory in plain words`, /memoria/.test(head3), head3);
    const memBtn = dialog.locator('.doctor-actions .btn').first();
    const label = (await memBtn.textContent()).trim();
    check(`${layout}: offers a set amount`, /^Darle [\d.]+ GB$/.test(label), label);
    await memBtn.click();
    await page.waitForTimeout(800);
    const cfg = fs.readFileSync(path.join(instDir, 'instance.cfg'), 'utf8');
    const gb = Number(label.match(/[\d.]+/)[0]);
    const mb = Number((cfg.match(/^MaxMemAlloc=(\d+)/m) || [])[1]);
    check(`${layout}: the profile got that memory`, /^OverrideMemory=true/m.test(cfg) && Math.abs(mb / 1024 - gb) < 0.06, `${mb} MB`);
    await page.screenshot({ path: path.join(out, `${layout}-memory.png`) });
    await closeDialog();
    const mbanner = (await page.locator('.log-diagnosis').first().textContent()).replace(/\s+/g, ' ');
    check(`${layout}: latest.log shows the same answer as the dialog`, (await page.locator('.doctor-banner').isVisible()) && mbanner.includes(head3), mbanner);

    // 4. a crash it cannot read: the old notice, no empty dialog
    await crash(files.unknown);
    await page.waitForTimeout(1500);
    check(`${layout}: an unreadable crash gets no dialog`, (await dialog.count()) === 0);
    const toast4 = await page.locator('.toast').last().textContent().catch(() => '');
    check(`${layout}: it gets the usual notice`, /se cerró por un error/.test(toast4), toast4);
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

for (const layout of ['curseforge', 'modrinth']) await run(layout);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
