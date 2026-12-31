// Seasonal themes end to end: starts the app on Halloween, Christmas Eve and a
// few seconds before New Year (HAVIHUB_FAKE_DATE) and saves screenshots.
//   xvfb-run -s "-screen 0 1920x1080x24" node scripts/e2e-seasons.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-seasons'));
fs.mkdirSync(out, { recursive: true });
const W = 1536;
const H = 864;
// HAVIHUB_E2E_LAYOUT=modrinth runs the same seasons in the Modrinth layout
const LAYOUT = process.env.HAVIHUB_E2E_LAYOUT || 'curseforge';
const CARD = LAYOUT === 'modrinth' ? '.mr-inst' : '.inst-card';
const PREFIX = LAYOUT === 'modrinth' ? 'mr-' : '';
const SETTINGS_BTN = LAYOUT === 'modrinth' ? '.mr-navbtn[aria-label="Ajustes"]' : '.side-btn[aria-label="Ajustes"]';
const SETTINGS_CLOSE = LAYOUT === 'modrinth' ? '.mr-settings-close' : '.settings-close';

async function run(name, fakeDate, steps) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-season-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout: LAYOUT, themePreset: LAYOUT === 'modrinth' ? 'modrinth' : 'forge' }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1.25', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_FAKE_DATE: fakeDate || '' },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setSize(w, h);
    win.center();
  }, [W, H]);
  const cap = async (n, wait = 300) => {
    await page.waitForTimeout(wait);
    const b64 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    fs.writeFileSync(path.join(out, `${PREFIX}${name}-${n}.png`), Buffer.from(b64, 'base64'));
    console.log('cap', `${PREFIX}${name}-${n}`);
  };
  try {
    await page.waitForSelector(CARD, { timeout: 20000 });
    await steps({ page, app, cap, work });
  } catch (e) {
    console.error(`${name} failed:`, e.message);
    await cap('zz-failure', 0);
    process.exitCode = 1;
  } finally {
    if (errors.length) console.log(`--- ${name} renderer errors ---\n` + [...new Set(errors)].join('\n'));
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// (what a season brings is a surprise: five clicks on its picture bring it out)
const findSecret = async (page, name) => {
  const row = page.locator('.season-row:not(.season-general)', { hasText: name });
  if (await row.locator('.btn').count()) throw new Error(`${name} offers its preview without being found`);
  for (let i = 0; i < 5; i++) await row.locator('.season-secret').click();
  return row;
};

await run('halloween', '2026-10-31T20:00:00', async ({ page, cap }) => {
  await page.waitForSelector('.season-notice');
  const season = await page.evaluate(() => document.documentElement.dataset.season);
  if (season !== 'halloween') throw new Error(`season is ${season}`);
  await cap('1-library', 800);
  await page.waitForSelector('.bat-flock', { timeout: 15000 });
  await cap('2-bats', 2500);
  await page.locator('.season-notice .btn', { hasText: 'Abrir Ajustes' }).click();
  await page.waitForSelector('.season-list');
  await cap('3-settings', 1200);
  await findSecret(page, 'Halloween');
  await cap('3b-found', 150);
  await page.locator('.season-sub .btn', { hasText: 'Probar' }).click();
  await page.waitForSelector('.scare');
  await cap('4-scare', 450);
  await page.waitForSelector('.scare', { state: 'detached', timeout: 5000 });
});

await run('christmas', '2026-12-24T19:00:00', async ({ page, cap }) => {
  await page.waitForSelector('.garland');
  await cap('1-library', 1500);
  await page.locator('.season-notice .btn', { hasText: 'Entendido' }).click();
  await page.locator(CARD).first().click();
  await cap('2-instance', 1500);
});

await run('newyear', '2026-12-31T23:59:51', async ({ page, cap }) => {
  await page.waitForSelector('.ny-chip');
  await cap('1-countdown', 600);
  const txt = await page.locator('.ny-chip').textContent();
  console.log('countdown:', txt);
  await page.locator('.season-notice .btn', { hasText: 'Entendido' }).click();
  await page.waitForSelector('.fx-canvas', { timeout: 20000 });
  await cap('2-midnight', 2600);
  await cap('3-fireworks', 2200);
  await cap('4-fireworks', 2400);
  await cap('5-fireworks', 2600);
  const chip = await page.locator('.ny-chip').textContent();
  if (!/2027/.test(chip)) throw new Error(`after midnight the chip says ${chip}`);
});

// a theme chosen during a season shows at once, over the season's colors (the
// decorations stay), until it is turned back on from the season's row
await run('theme-choice', '2026-12-12T17:00:00', async ({ page, cap, work }) => {
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase());
  const seasonal = await accent();
  await page.locator('.season-notice .btn', { hasText: 'Entendido' }).click();
  await page.locator(SETTINGS_BTN).click();
  await page.locator('.settings-item', { hasText: 'Temas' }).click();
  await page.waitForSelector('.preset-grid .preset');
  // a preset that isn't the one in use
  await page.locator('.preset-grid .preset:not(.active)').nth(1).click();
  await page.waitForTimeout(600);
  const chosen = await accent();
  const season = await page.evaluate(() => document.documentElement.dataset.season);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, 'userdata', 'config.json'), 'utf8'));
  console.log('accent:', seasonal, '->', chosen, '| season:', season, '| seasonColorsOff:', JSON.stringify(cfg.seasonColorsOff));
  if (chosen === seasonal) throw new Error('the chosen theme did not show over the season colors');
  if (season !== 'christmas') throw new Error('the decorations went away with the colors');
  if (!cfg.seasonColorsOff || cfg.seasonColorsOff.christmas !== '2026') throw new Error('the choice was not saved for this season');
  const row = page.locator('.season-row:not(.season-general)', { hasText: 'Navidad' });
  await row.scrollIntoViewIfNeeded();
  await cap('1-preset-chosen', 800);
  // "Colores de la temporada" back on: the season's colors again
  await row.locator('.season-sub', { hasText: 'Colores de la temporada' }).locator('.toggle, [role="switch"], input').first().click();
  await page.waitForTimeout(600);
  const back = await accent();
  console.log('season colors back on:', back);
  // its switch lines up with the season's own switch above it, to the pixel
  const rights = await row.locator('[role="switch"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right * 100) / 100));
  console.log('switches right edges:', rights.join(', '));
  if (new Set(rights).size !== 1) throw new Error(`the switches don't line up: ${rights.join(', ')}`);
  if (back !== seasonal) throw new Error('turning the season colors back on did not bring them back');
  await cap('2-season-colors-on', 300);
  // the scene along the bottom: one slider for the three seasons, under them,
  // lined up with the snow's slider, and what it saves is what the scene uses
  const general = page.locator('.season-general');
  await general.scrollIntoViewIfNeeded();
  const sliders = await page.locator('.season-list .snow-opacity').evaluateAll((els) => els.map((e) => {
    const r = e.lastElementChild.getBoundingClientRect();
    return [Math.round(r.left * 100) / 100, Math.round(r.right * 100) / 100];
  }));
  console.log('opacity sliders (left, right):', JSON.stringify(sliders));
  if (sliders.length !== 2) throw new Error(`expected the snow's slider and the general one, got ${sliders.length}`);
  if (sliders[0][0] !== sliders[1][0] || sliders[0][1] !== sliders[1][1]) throw new Error('the two sliders do not line up');
  if ((await page.locator('.season-row:not(.season-general) .season-sub', { hasText: 'fondo de abajo' }).count()) !== 0) throw new Error('a season still has its own backdrop slider');
  await page.evaluate(() => window.havihub.call('app.updateConfig', { seasonBackdropOpacity: 70 }));
  await page.waitForTimeout(500);
  const v = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--backdrop-opacity').trim());
  console.log('--backdrop-opacity after 70%:', v);
  if (Number(v) !== 0.7) throw new Error(`the scene's opacity is ${v}`);
  await cap('3-backdrop-general', 300);
});

// the season's theme as a choice above the others: in use at first, and
// after picking another theme a button brings it back; lined up with the
// themes below at every width
await run('season-theme-button', '2026-12-12T17:00:00', async ({ page, app, cap, work }) => {
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase());
  const seasonal = await accent();
  await page.locator('.season-notice .btn', { hasText: 'Entendido' }).click();
  await page.locator(SETTINGS_BTN).click();
  await page.locator('.settings-item', { hasText: 'Temas' }).click();
  const card = page.locator('.season-preset');
  await card.waitFor();
  if (!/Tema de Navidad/.test(await card.innerText())) throw new Error('the card does not name the season');
  if (!/En uso/.test(await card.innerText())) throw new Error('the season theme is not shown as in use');
  if (await page.locator('.preset-grid .preset.active').count()) throw new Error('a theme below is marked as in use while the season colors show');
  await cap('1-in-use', 400);
  await page.locator('.preset-grid .preset').nth(2).click();
  // (as long as a busy computer takes to paint it)
  const from = Date.now();
  while ((await accent()) === seasonal && Date.now() - from < 5000) await page.waitForTimeout(50);
  console.log('chosen theme shown after', Date.now() - from, 'ms');
  if ((await accent()) === seasonal) throw new Error('the chosen theme did not show');
  await page.waitForTimeout(300);
  const back = card.locator('.season-preset-state', { hasText: 'Volver al tema de Navidad' });
  if ((await back.count()) !== 1) throw new Error('no "Volver al tema de Navidad" button after choosing another theme');
  if ((await page.locator('.preset-grid .preset.active').count()) !== 1) throw new Error('the chosen theme is not marked');
  const r2 = (v) => Math.round(v * 100) / 100;
  for (const w of [1440, 1200, 1050, 950, 820]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), w);
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const b = (el) => el.getBoundingClientRect();
      const c = document.querySelector('.season-preset');
      const grid = document.querySelector('.preset-grid');
      return {
        card: b(c).toJSON(),
        prev: b(c.querySelector('.preset-preview')).toJSON(),
        first: b(grid.querySelector('.preset .preset-preview')).toJSON(),
        grid: b(grid).toJSON(),
        text: b(c.querySelector('.season-preset-text')).toJSON(),
        state: b(c.querySelector('.season-preset-state')).toJSON(),
      };
    });
    const ok =
      Math.abs(m.prev.left - m.first.left) <= 0.5 &&
      Math.abs(m.prev.width - m.first.width) <= 0.5 &&
      Math.abs(m.prev.height - m.first.height) <= 0.5 &&
      Math.abs(m.card.left - m.grid.left) <= 0.5 &&
      Math.abs(m.card.right - m.grid.right) <= 0.5 &&
      m.text.right <= m.state.left &&
      m.state.right <= m.card.right &&
      m.state.top >= m.card.top &&
      m.state.bottom <= m.card.bottom;
    console.log(`${w}px: preview ${r2(m.prev.left)}+${r2(m.prev.width)} vs ${r2(m.first.left)}+${r2(m.first.width)} · card ${r2(m.card.left)}-${r2(m.card.right)} grid ${r2(m.grid.left)}-${r2(m.grid.right)} · text..${r2(m.text.right)} button ${r2(m.state.left)}-${r2(m.state.right)}`);
    if (!ok) throw new Error(`at ${w}px the season card does not line up with the themes below`);
    await cap(`2-back-button-${w}`, 100);
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 864));
  await page.waitForTimeout(300);
  await card.click();
  await page.waitForTimeout(600);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, 'userdata', 'config.json'), 'utf8'));
  if ((await accent()) !== seasonal) throw new Error('the button did not bring the season colors back');
  if (cfg.seasonColorsOff.christmas) throw new Error(`the season colors are still saved as off: ${JSON.stringify(cfg.seasonColorsOff)}`);
  if (!/En uso/.test(await card.innerText())) throw new Error('the card is not in use again');
  if (await page.locator('.preset-grid .preset.active').count()) throw new Error('a theme below stays marked');
  const toggle = page.locator('.season-row:not(.season-general)', { hasText: 'Navidad' }).locator('.season-sub', { hasText: 'Colores de la temporada' }).locator('[role="switch"]');
  if ((await toggle.getAttribute('aria-checked')) !== 'true') throw new Error('the "Colores de la temporada" switch did not follow');
  await cap('3-back-in-use', 300);
});

// a day with no season, so the previews start from the normal look
await run('preview', '2026-06-15T12:00:00', async ({ page, cap }) => {
  const season = await page.evaluate(() => document.documentElement.dataset.season);
  if (season) throw new Error(`no season expected in June, got ${season}`);
  await page.locator(SETTINGS_BTN).click();
  await page.locator('.settings-item', { hasText: 'Temas' }).click();
  await page.waitForSelector('.preset-grid .preset');
  if (await page.locator('.season-preset').count()) throw new Error('a season theme is offered out of season');
  await (await findSecret(page, 'Navidad')).locator('.btn', { hasText: 'Vista previa' }).click();
  await cap('1-christmas-preview', 800);
  await page.locator('.season-preview-bar .link-btn').click();
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => document.documentElement.dataset.season);
  if (after) throw new Error('preview did not end');
  await (await findSecret(page, 'Año Nuevo')).locator('.btn', { hasText: 'Vista previa' }).click();
  await page.locator(SETTINGS_CLOSE).click();
  await page.waitForSelector('.fx-canvas', { timeout: 5000 });
  await cap('2-newyear-preview', 3500);
});
