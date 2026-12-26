// The profile page in the real app, at the widths people use: its header
// holds all it shows (a mod with notes adds a line of tags, and a long tab
// must not squeeze it), and the tabs start below it, in both layouts.
//   xvfb-run -a node scripts/e2e-simple.mjs [outDir] [curseforge|modrinth]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-simple'));
const LAYOUT = process.argv[3] || 'curseforge';
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-simple-'));
const data = path.join(work, 'PrismLauncher');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);

// the profile gets a mod Havi Hub's list has notes about (Essential)
const PROFILE = '1.21.8 PVP';
const NAME = '[1.21.8] PVP';
const profileDir = ['minecraft', '.minecraft'].map((d) => path.join(data, 'instances', PROFILE, d)).find((d) => fs.existsSync(d));
fs.mkdirSync(path.join(profileDir, 'mods'), { recursive: true });
await new Promise((resolve, reject) => {
  const zip = new (require('yazl').ZipFile)();
  zip.addBuffer(Buffer.from(JSON.stringify({ schemaVersion: 1, id: 'essential', version: '1.3.5', name: 'Essential' })), 'fabric.mod.json');
  zip.end();
  zip.outputStream.pipe(fs.createWriteStream(path.join(profileDir, 'mods', 'essential.jar'))).on('close', resolve).on('error', reject);
});
const userData = path.join(work, 'userdata');
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, language: 'es', layout: LAYOUT, themePreset: LAYOUT === 'modrinth' ? 'modrinth' : 'forge' }));

const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
  env: { ...process.env, HAVIHUB_USER_DATA: userData, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_TEST_CF_KEY: 'test-key' },
});
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const WIDTHS = [1440, 1200, 1050, 950, 820];
const resize = (w, h = 900) =>
  app.evaluate(({ BrowserWindow }, [w, h]) => {
    const b = BrowserWindow.getAllWindows()[0];
    b.unmaximize();
    b.setContentSize(w, h);
  }, [w, h]);
const HEAD = LAYOUT === 'modrinth' ? '.mr-inst-head' : '.inst-header';

try {
  const page = await app.firstWindow();
  await resize(1440);
  await page.waitForSelector('.mr-inst, .inst-card', { timeout: 30000 });
  await page.waitForTimeout(800);
  const notice = page.locator('button', { hasText: /^Entendido$/ });
  if (await notice.count()) await notice.first().click();
  if (LAYOUT === 'modrinth') await page.locator('.mr-inst', { hasText: NAME }).first().click();
  else await page.locator('.inst-card', { hasText: NAME }).first().locator('.inst-card-img').click();
  await page.waitForSelector(HEAD, { timeout: 10000 });
  await page.waitForSelector(`${HEAD} .modnote`, { timeout: 10000 });

  // the header: everything in it ends inside it, and what follows starts below
  const header = () =>
    page.evaluate((sel) => {
      const h = document.querySelector(sel);
      const hb = h.getBoundingClientRect();
      let worst = null;
      for (const e of h.querySelectorAll('*')) {
        const b = e.getBoundingClientRect();
        if (!b.height || getComputedStyle(e).position === 'fixed') continue;
        if (b.bottom > hb.bottom + 1 && (!worst || b.bottom > worst.bottom)) worst = { cls: e.className && e.className.baseVal === undefined ? e.className : e.tagName, bottom: Math.round(b.bottom) };
      }
      let next = h.nextElementSibling;
      while (next && !next.getBoundingClientRect().height) next = next.nextElementSibling;
      return { bottom: Math.round(hb.bottom), worst, next: next ? Math.round(next.getBoundingClientRect().top) : null };
    }, HEAD);
  // the notes' tags under the profile's name: quiet (a tinted background,
  // no hard border), low, a count only when there is more than one, and
  // inside the header's text column without touching the name
  for (const w of WIDTHS) {
    await resize(w);
    await page.waitForTimeout(250);
    const tags = await page.evaluate((sel) => {
      const head = document.querySelector(sel);
      const col = head.querySelector('.inst-header-titles, .mr-inst-head-text');
      const name = col.querySelector('h1, h2, .mr-inst-name');
      const cb = col.getBoundingClientRect();
      const nb = name.getBoundingClientRect();
      return [...head.querySelectorAll('.modnote')].map((e) => {
        const st = getComputedStyle(e);
        const b = e.getBoundingClientRect();
        const bg = st.backgroundColor.match(/[\d.]+/g).map(Number);
        return {
          text: e.innerText.trim(),
          height: b.height,
          border: st.borderTopStyle === 'none' || st.borderTopWidth === '0px' || (e.classList.contains('local') && st.borderTopStyle === 'dashed'),
          tinted: (bg.length > 3 ? bg[3] : 1) > 0 && !/^rgba?\(0, 0, 0, 0\)$/.test(st.backgroundColor),
          inside: b.left >= cb.left - 1 && b.right <= cb.right + 1,
          clear: b.top >= nb.bottom - 1 || b.bottom <= nb.top + 1,
        };
      });
    }, HEAD);
    const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    check(`tags at ${w}: a tinted background and no hard border`, tags.length && tags.every((x) => x.tinted && x.border), JSON.stringify(tags.map((x) => [x.text, x.tinted, x.border])));
    check(`tags at ${w}: 20px high at most on screen, no "· 1"`, tags.every((x) => x.height * zoom <= 20.5 && !/·\s*1$/.test(x.text)), JSON.stringify(tags.map((x) => [x.text, +(x.height * zoom).toFixed(1)])));
    check(`tags at ${w}: inside the header's text, clear of the name`, tags.every((x) => x.inside && x.clear), JSON.stringify(tags));
  }
  await resize(1440);

  // the three under "Avanzado", one at a time, the first one shown
  await page.locator('[role="tab"]', { hasText: /^Avanzado$/ }).first().click();
  await page.waitForSelector('.advanced-tab .bench-tab');
  check('Avanzado: Rendimiento, Historial and Seguridad inside, not beside it', JSON.stringify(await page.locator('.advanced-tab [role="tab"]').allInnerTexts()) === JSON.stringify(['Rendimiento', 'Historial', 'Seguridad']) && (await page.locator('[role="tab"]', { hasText: /^(Rendimiento|Historial|Seguridad)$/ }).count()) === 3);
  for (const tab of ['Rendimiento', 'Historial', 'Seguridad']) {
    await page.locator('[role="tab"]', { hasText: new RegExp(`^${tab}`) }).first().click();
    await page.waitForTimeout(600);
    for (const w of WIDTHS) {
      await resize(w);
      await page.waitForTimeout(250);
      const h = await header();
      check(`${tab} at ${w}: the header holds what it shows, and the tabs start below it`, !h.worst && (h.next === null || h.next >= h.bottom), JSON.stringify(h));
    }
    await resize(1440);
    await page.screenshot({ path: path.join(out, `simple-header-${tab}-${LAYOUT}.png`) });
    // readable on screen (CSS size × the interface's zoom, 0.8 by default):
    // a section's description at 14px or more, nothing under 12.8px
    const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    const sizes = await page.evaluate((zoom) => {
      const tab = document.querySelector('.bench-tab, .history-tab, .safety-tab') || document.querySelector('.instance-page, .mr-inst-page');
      const small = [];
      const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent.trim();
        const e = n.parentElement;
        if (!text || !e.getClientRects().length) continue;
        const px = parseFloat(getComputedStyle(e).fontSize) * zoom;
        if (px < 12.75) small.push(`${px.toFixed(1)}px «${text.slice(0, 40)}»`);
      }
      const desc = [...tab.querySelectorAll('.bench-text')].map((e) => +(parseFloat(getComputedStyle(e).fontSize) * zoom).toFixed(1));
      const titles = [...tab.querySelectorAll('.bench-card h3')].map((e) => +(parseFloat(getComputedStyle(e).fontSize) * zoom).toFixed(1));
      return { small: [...new Set(small)].slice(0, 8), desc, titles };
    }, zoom);
    check(`${tab}: no text under 12.8px on screen`, !sizes.small.length, sizes.small.join(' | '));
    check(`${tab}: section titles larger than their descriptions`, sizes.titles.every((px) => px > Math.max(...sizes.desc, 0)), JSON.stringify(sizes.titles));
    check(`${tab}: section descriptions at 14px or more`, sizes.desc.every((px) => px >= 13.95), JSON.stringify(sizes.desc));
  }

  // Seguridad: a few clear sections, each with a title and one short line,
  // the network chosen right there
  await page.locator('[role="tab"]', { hasText: /^Seguridad/ }).first().click();
  await page.waitForSelector('.safety-tab .bench-card h3', { timeout: 10000 });
  await page.waitForTimeout(800);
  const safety = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.safety-tab .bench-card')];
    return {
      titles: cards.map((c) => c.querySelector('h3').innerText.trim()),
      lines: cards.flatMap((c) => [...c.querySelectorAll('.bench-text')].map((p) => p.innerText.trim())),
      all: document.querySelector('.safety-tab').innerText,
      netSelect: !!document.querySelector('.safety-tab .bench-card.safety-net .bench-head .select, .safety-tab .bench-card.safety-net .bench-head select, .safety-tab .bench-card.safety-net .bench-head [role="combobox"]'),
    };
  });
  check('Seguridad: its sections, in order', JSON.stringify(safety.titles.slice(0, 4)) === JSON.stringify(['Mods desconocidos', 'Avisos de sus mods', 'Vigilar lo que hacen los mods', 'Red del juego']), JSON.stringify(safety.titles));
  check('Seguridad: one short line per section (140 characters at most)', safety.lines.every((l) => l.length <= 140), JSON.stringify(safety.lines.filter((l) => l.length > 140).map((l) => l.length)));
  check('Seguridad: never "Havi Hub" as who does things', !/Havi Hub/.test(safety.all), (safety.all.match(/[^.]*Havi Hub[^.]*/) || [''])[0].slice(0, 120));
  check('Seguridad: the network is chosen in its own section', safety.netSelect);
  await page.screenshot({ path: path.join(out, `simple-safety-${LAYOUT}.png`), fullPage: true });

  // Rendimiento: short lines; the three automatic tests as plain choices;
  // collector names and "1%" only in a "?" or in results
  await page.locator('[role="tab"]', { hasText: /^Rendimiento/ }).first().click();
  await page.waitForSelector('.lab-option');
  const bench = await page.evaluate(() => {
    const tab = document.querySelector('.bench-tab');
    const lab = document.querySelector('.lab-card');
    return {
      lines: [...tab.querySelectorAll('.bench-text, .bench-note')].filter((p) => p.getClientRects().length).map((p) => p.innerText.trim()),
      titles: [...lab.querySelectorAll('.lab-option b')].map((b) => b.innerText.trim()),
      starts: [...lab.querySelectorAll('.lab-option')].map((o) => [...o.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Empezar')),
      lab: lab.innerText,
      text: tab.innerText,
    };
  });
  check('Rendimiento: the three tests, in plain words', JSON.stringify(bench.titles) === JSON.stringify(['Encontrar el mod que cierra el juego', 'Qué mods bajan los FPS', 'La mejor Java para este perfil']), JSON.stringify(bench.titles));
  check('Rendimiento: each test has "Empezar"', bench.starts.length === 3 && bench.starts.every(Boolean));
  check('Rendimiento: no G1/ZGC/Shenandoah or "1%" in sight', !/G1|ZGC|Shenandoah|1\s?%/.test(bench.lab), (bench.lab.match(/[^\n]*(G1|ZGC|Shenandoah|1\s?%)[^\n]*/) || [''])[0]);
  check('Rendimiento: every line short (110 characters at most)', bench.lines.every((l) => l.length <= 110), JSON.stringify(bench.lines.filter((l) => l.length > 110).map((l) => l.slice(0, 60) + '… ' + l.length)));
  check('Rendimiento: never "Havi Hub" as who does things', !/Havi Hub/.test(bench.text), (bench.text.match(/[^\n]*Havi Hub[^\n]*/) || [''])[0].slice(0, 120));
  await page.screenshot({ path: path.join(out, `simple-bench-${LAYOUT}.png`), fullPage: true });

  // Historial: one line on top, each point "what · when" with "Volver aquí"
  await page.locator('[role="tab"]', { hasText: /^Historial/ }).first().click();
  for (const name of ['antes de shaders', 'con sodium']) {
    await page.locator('.history-tab .bench-head button', { hasText: 'Guardar un punto' }).click();
    await page.waitForSelector('.modal input');
    await page.locator('.modal input').fill(name);
    await page.locator('.modal button', { hasText: /^Guardar$/ }).click();
    await page.waitForSelector(`.history-row >> text=${name}`, { timeout: 10000 });
  }
  const hist = await page.evaluate(() => {
    const tab = document.querySelector('.history-tab');
    return {
      lines: [...tab.querySelectorAll('.bench-text, .bench-note')].map((p) => p.innerText.trim()),
      rows: [...tab.querySelectorAll('.history-row')].map((r) => ({
        title: (r.querySelector('b') || {}).innerText,
        back: [...r.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Volver aquí'),
      })),
      text: tab.innerText,
    };
  });
  check('Historial: one short line on top', hist.lines.length === 1 && hist.lines[0].length <= 140, JSON.stringify(hist.lines));
  check('Historial: never "Havi Hub" as who does things', !/Havi Hub/.test(hist.text));
  check('Historial: every point has "Volver aquí" in sight', hist.rows.length >= 2 && hist.rows.every((r) => r.back), JSON.stringify(hist.rows));
  await page.screenshot({ path: path.join(out, `simple-history-${LAYOUT}.png`) });

  // Compartir perfil → Red local: two short lines; once shared, steps 1-2-3
  // and the code big
  await page.locator(`${HEAD} [aria-label="Más opciones"]`).first().click();
  check('one "Compartir" in the menu', (await page.locator('.menu-item', { hasText: 'Compartir' }).count()) === 1);
  await page.locator('.menu-item', { hasText: 'Compartir perfil' }).first().click();
  await page.waitForSelector('.modal');
  await page.locator('.modal .pill', { hasText: 'Red local' }).click();
  const lanBefore = await page.evaluate(() => [...document.querySelectorAll('.modal .modal-body p, .modal p')].map((p) => p.innerText.trim()).filter(Boolean));
  check('LAN: before sharing, two short lines', lanBefore.length <= 2 && lanBefore.every((l) => l.length <= 110), JSON.stringify(lanBefore));
  await page.locator('.modal button', { hasText: /^Compartir$/ }).click();
  await page.waitForSelector('.lan-code', { timeout: 30000 });
  const lan = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    return {
      steps: [...m.querySelectorAll('ol.lan-steps > li')].map((li) => li.innerText.trim()),
      code: parseFloat(getComputedStyle(m.querySelector('.lan-code')).fontSize),
      text: m.innerText,
    };
  });
  const zoomL = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  check('LAN: once shared, three numbered steps', lan.steps.length === 3, JSON.stringify(lan.steps));
  check('LAN: the code is big (28px or more on screen)', lan.code * zoomL >= 28, String(lan.code * zoomL));
  check('LAN: never "Havi Hub" as who does things', !/Havi Hub (abre|guarda|comparte|busca)/.test(lan.text));
  await page.screenshot({ path: path.join(out, `simple-lan-${LAYOUT}.png`) });
  await page.locator('.modal button', { hasText: 'Dejar de compartir' }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // "Proponer un aviso": the type, what happens and a link in sight; the
  // rest folded; no file paths or developer words
  if (LAYOUT === 'curseforge') {
    await page.locator('.top-tab', { hasText: 'Explorar' }).click();
    await page.waitForSelector('.proj-row');
    await page.getByText('Modpacks', { exact: true }).first().click();
    await page.waitForSelector('.proj-row >> text=Fabulously');
    await page.locator('.proj-row', { hasText: 'Fabulously' }).first().click();
  } else {
    // (the home page has no popular modpacks: Explorar opens on them)
    await page.locator('.mr-navbtn[aria-label="Explorar"]').click();
    await page.waitForSelector('.mr-result >> text=Fabulously', { timeout: 15000 });
    await page.locator('.mr-result', { hasText: 'Fabulously' }).first().click();
  }
  await page.waitForSelector('.project-head', { timeout: 15000 });
  await page.locator('.link-btn', { hasText: /^Proponer un aviso$/ }).click();
  await page.waitForSelector('.modal', { timeout: 5000 });
  const form = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    const shown = (e) => e && e.getClientRects().length > 0;
    return {
      labels: [...m.querySelectorAll('.label')].filter(shown).map((l) => l.innerText.trim()),
      text: m.innerText,
      more: [...m.querySelectorAll('button, summary')].some((b) => /Más opciones/.test(b.innerText)),
    };
  });
  check('Proponer un aviso: type, what happens and a link in sight', JSON.stringify(form.labels) === JSON.stringify(['Tipo de aviso', 'Qué pasa', 'Enlace que lo prueba (opcional)']), JSON.stringify(form.labels));
  check('Proponer un aviso: severity and English folded in "Más opciones"', form.more && !/Gravedad|En inglés/.test(form.labels.join()));
  check('Proponer un aviso: no file paths or developer words', !/src\/|evidence|\.json|Havi Hub/.test(form.text), (form.text.match(/[^\n]*(src\/|evidence|\.json|Havi Hub)[^\n]*/) || [''])[0]);
  await page.screenshot({ path: path.join(out, `simple-propose-${LAYOUT}.png`) });
  await page.keyboard.press('Escape');

  // the modpack's contents, read without downloading it: easy to read,
  // and its "Opcional" tags as quiet as the others
  await page.locator('.project-head ~ * [role="tab"], [role="tab"]', { hasText: /^Contenido/ }).first().click();
  await page.waitForSelector('.pack-contents-list .mp-row, .project-body button:has-text("Descargarlo y ver el contenido")', { timeout: 20000 });
  if (await page.locator('.project-body button', { hasText: 'Descargarlo y ver el contenido' }).count()) await page.locator('.project-body button', { hasText: 'Descargarlo y ver el contenido' }).click();
  await page.waitForSelector('.pack-contents-list .mp-row', { timeout: 60000 });
  const mp = await page.evaluate(() => {
    const px = (e) => (e ? parseFloat(getComputedStyle(e).fontSize) : 0);
    const row = document.querySelector('.pack-contents-list .mp-row');
    const badges = [...document.querySelectorAll('.pack-contents-list .mp-badge')].slice(0, 3).map((b) => ({ px: px(b), h: b.getBoundingClientRect().height, border: getComputedStyle(b).borderTopStyle }));
    return { name: px(row.querySelector('.mp-text strong')), small: px(row.querySelector('.mp-text small')), badges };
  });
  const zoomM = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  check('Contenido del modpack: names and details readable on screen', mp.name * zoomM >= 12.75 && (!mp.small || mp.small * zoomM >= 11.2), JSON.stringify([mp.name * zoomM, mp.small * zoomM]));
  check('Contenido del modpack: tags like the others (13px, no border, 20px high at most on screen)', mp.badges.every((b) => b.px >= 13 && b.border === 'none' && b.h * zoomM <= 20.5), JSON.stringify(mp.badges));
  await page.screenshot({ path: path.join(out, `simple-packcontents-${LAYOUT}.png`) });

  // the same form for a server: no file paths, the rest folded
  if (LAYOUT === 'curseforge') await page.locator('.top-tab', { hasText: 'Servidores' }).click();
  else await page.locator('.mr-navbtn[aria-label="Servidores"]').click();
  await page.waitForSelector('.srv-row', { timeout: 15000 });
  await page.locator('.srv-row [aria-label="Proponer un aviso"]').first().click();
  await page.waitForSelector('.modal', { timeout: 5000 });
  const sform = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    const shown = (e) => e && e.getClientRects().length > 0;
    return {
      labels: [...m.querySelectorAll('.label')].filter(shown).map((l) => l.innerText.trim()),
      text: m.innerText,
      more: [...m.querySelectorAll('button')].some((b) => /Más opciones/.test(b.innerText)),
      px: Math.min(...[...m.querySelectorAll('.label, .modal-body p')].filter(shown).map((e) => parseFloat(getComputedStyle(e).fontSize))),
      footRows: new Set([...m.querySelectorAll('.modal-foot button')].map((b) => Math.round(b.getBoundingClientRect().top))).size,
    };
  });
  check('Aviso de servidor: type, what happens and a link in sight', JSON.stringify(sform.labels) === JSON.stringify(['Tipo de aviso', 'Qué pasa', 'Enlace que lo prueba']), JSON.stringify(sform.labels));
  check('Aviso de servidor: severity and English folded in "Más opciones"', sform.more && !/Gravedad|En inglés/.test(sform.labels.join()));
  const zoomS = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  check('Aviso de servidor: labels and hints readable (12px or more on screen)', sform.px * zoomS >= 12, String(sform.px * zoomS));
  check('Aviso de servidor: the buttons fit in one row', sform.footRows === 1, String(sform.footRows));
  check('Aviso de servidor: no file paths or developer words', !/src\/|evidence|\.json|Havi Hub/.test(sform.text), (sform.text.match(/[^\n]*(src\/|evidence|\.json|Havi Hub)[^\n]*/) || [''])[0]);
  await page.screenshot({ path: path.join(out, `simple-propose-server-${LAYOUT}.png`) });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.havihub.call('serverreview.add', { name: 'Ejemplo', address: 'play.example.net' }, { kind: 'payToWin', severity: 'warn', text: { es: 'Vende ventajas.', en: '' }, evidence: 'https://example.net/store' }));

  // Ajustes → Privacidad → Avisos en tu PC: one short line, each note with
  // a plain action and the rest as small buttons with a tip
  await page.evaluate(() => window.havihub.call('modreview.add', { name: 'Essential', source: 'modrinth', id: 'k2ZPuTBm', slug: 'essential' }, { kind: 'telemetry', severity: 'warn', text: { es: 'Envía datos de uso.', en: '' }, evidence: 'https://essential.gg/privacy' }));
  await page.locator('[aria-label="Ajustes"]').first().click();
  await page.locator('.settings-item', { hasText: 'Privacidad' }).click();
  await page.waitForSelector('.modreview-mod', { timeout: 10000 });
  const review = await page.evaluate(() => {
    const sec = [...document.querySelectorAll('.set-section')].find((x) => /Avisos en tu PC/.test(x.querySelector('h3') ? x.querySelector('h3').innerText : ''));
    const row = sec.querySelector('.modreview-mod');
    return {
      lines: [...sec.querySelectorAll('.set-desc')].map((p) => p.innerText.trim()),
      descPx: parseFloat(getComputedStyle(sec.querySelector('.set-desc')).fontSize),
      text: sec.innerText,
      rowButtons: [...row.querySelectorAll('button')].map((b) => (b.innerText.trim() || `[${b.getAttribute('aria-label') || b.getAttribute('data-tip')}]`)),
      serverButtons: [...sec.querySelectorAll('.modreview-mod')].filter((r) => /Ejemplo/.test(r.innerText)).flatMap((r) => [...r.querySelector('.modreview-head').querySelectorAll('button')].map((b) => (b.innerText.trim() || `[${b.getAttribute('aria-label')}]`))),
    };
  });
  const zoomR = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  check('Ajustes: descriptions readable (12.8px or more on screen)', review.descPx * zoomR >= 12.75, String(review.descPx * zoomR));
  const priv = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.set-section')].map((x) => [(x.querySelector('h3') || {}).innerText, ((x.querySelector('.set-desc') || {}).innerText || '').trim()])));
  check('Privacidad: watching mods, named as in Seguridad', 'Vigilar lo que hacen los mods' in priv && !('Qué hacen los mods' in priv), JSON.stringify(Object.keys(priv)));
  check('Privacidad: watching mods and accounts in one short line each', ['Vigilar lo que hacen los mods', 'Cuentas'].every((k) => (priv[k] || '').length <= 110), JSON.stringify([priv['Vigilar lo que hacen los mods'], priv['Cuentas'], priv['Qué hacen los mods']]));
  check('Avisos en tu PC: one short line', review.lines.length === 1 && review.lines[0].length <= 160, JSON.stringify(review.lines.map((l) => l.length)));
  check('Avisos en tu PC: no file paths or developer words', !/src\/|evidence|\.json|Havi Hub/.test(review.text), (review.text.match(/[^\n]*(src\/|evidence|\.json|Havi Hub)[^\n]*/) || [''])[0]);
  check('Avisos en tu PC: copy and propose as small buttons with a tip', review.rowButtons.includes('[Copiar]') && review.rowButtons.includes('[Proponer en GitHub]'), JSON.stringify(review.rowButtons));
  check('Avisos en tu PC: servers with the same small buttons', JSON.stringify(review.serverButtons.slice(0, 2)) === JSON.stringify(['[Copiar]', '[Proponer en GitHub]']), JSON.stringify(review.serverButtons));
  const reviewSec = page.locator('.set-section', { has: page.locator('h3', { hasText: 'Avisos en tu PC' }) }).first();
  await reviewSec.scrollIntoViewIfNeeded();
  await reviewSec.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `simple-review-${LAYOUT}.png`) });
} catch (e) {
  console.error('FAILED', e.message.slice(0, 800));
  failed++;
}
await app.close().catch(() => {});
fs.rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
