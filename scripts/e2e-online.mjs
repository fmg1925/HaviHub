// Servers and accounts when things go wrong or should not be seen: no internet
// and back, addresses hidden and pasted, streamer mode, a server marked as a
// scam, a profile for a modded server. In both layouts.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-online.mjs [outDir] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-online'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const CLIENT = '10ba024d-897d-422d-bf41-2f818b9a1468'; // Havi Hub's app at Microsoft (src/main/engine.js)

// a Forge server that says which mods it has
const varint = (n) => {
  const o = [];
  do {
    o.push((n & 127) | (n > 127 ? 128 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.from(o);
};
const forge = net.createServer((s) => {
  s.on('error', () => {});
  s.once('data', () => {
    const text = Buffer.from(JSON.stringify({ version: { name: '1.12.2', protocol: 340 }, players: { online: 1, max: 2 }, description: 'Casa de Ana', modinfo: { modList: [{ modid: 'forge', version: '14.23.5.2860' }, { modid: 'jei', version: '4.16' }] } }));
    const body = Buffer.concat([varint(0), varint(text.length), text]);
    s.write(Buffer.concat([varint(body.length), body]));
  });
});
await new Promise((r) => forge.listen(0, '127.0.0.1', r));
const FORGE = `127.0.0.1:${forge.address().port}`;

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-online-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // the API stand-in, with no internet while the file "off" is there
  const off = path.join(work, 'off');
  const mock = path.join(work, 'mock.cjs');
  fs.writeFileSync(
    mock,
    `const fs = require('node:fs');
const base = require(${JSON.stringify(path.join(root, 'scripts/mock-net.cjs'))});
const check = () => { if (fs.existsSync(${JSON.stringify(off)})) throw new Error('net::ERR_INTERNET_DISCONNECTED'); };
module.exports = { ...base, fetch: async (u, o) => (check(), base.fetch(u, o)), ping: async (a) => (check(), base.ping(a)) };
`,
  );
  // an account whose session is over, that can renew itself
  const accFile = path.join(data, 'accounts.json');
  const acc = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  for (const a of acc.accounts) {
    if (a.type !== 'MSA') continue;
    a['msa-client-id'] = CLIENT;
    a.ygg = { ...a.ygg, exp: 1000 };
    a.msa = { ...a.msa, refresh_token: 'r' };
  }
  fs.writeFileSync(accFile, JSON.stringify(acc));
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  const seasons = Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true])));
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, tourDone: true, welcomeDone: true, layout, themePreset: MR ? 'modrinth' : 'forge', seasonNotices: seasons, privacy: { socialAsked: true, socialAutoload: false, streamerMode: true } }));
  fs.writeFileSync(off, '');
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: mock, HAVIHUB_TEST_CF_KEY: 'test-key', HAVIHUB_NO_MIN: '1' },
  });
  let page;
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      check(`${layout}: ${name}`, false, e.message.split('\n')[0]);
      await page.screenshot({ path: path.join(out, `${layout}-failed-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
      for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {});
    }
  };
  try {
    page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    const go = async (label) => {
      if (MR) await page.locator(`.mr-navbtn[aria-label="${label}"]`).first().click();
      else await page.locator('.top-tab', { hasText: label }).click();
    };
    const modal = (text) => page.locator('.modal', { hasText: text });
    const toast = (text) => page.locator('.toast', { hasText: text });

    await step('the list of servers', async () => {
      await go('Servidores');
      await page.locator('.browse-results .banner.err').waitFor();
      await page.waitForTimeout(1500);
      const known = page.locator('.srv-row.known');
      check(`${layout}: with no internet no known server answers`, (await known.count()) === 0);
      fs.rmSync(off);
      await page.locator('.browse-results .banner.err button').click();
      await known.first().waitFor();
      check(`${layout}: the internet back, "Reintentar" brings the known servers too`, (await known.count()) > 0, String(await known.count()));
      await page.locator('.browse-filters .select', { hasText: 'Todas las versiones' }).click();
      const versions = await page.locator('.select-menu .menu-item').allInnerTexts();
      check(`${layout}: …and the versions of the filter`, versions.length > 3, versions.slice(0, 4).join(', '));
      await page.keyboard.press('Escape');
    });

    await step('a server with no name', async () => {
      await page.locator('.tab', { hasText: 'Mis servidores' }).click();
      await page.locator('.btn', { hasText: 'Agregar servidor' }).click();
      const dlg = modal('Agregar servidor');
      const ip = dlg.locator('input').nth(1);
      const save = dlg.locator('.btn', { hasText: 'Guardar' });
      await ip.fill('181.43.12.200:99999');
      check(`${layout}: an address that can't be one is said and not saved`, (await save.isDisabled()) && (await dlg.locator('.form-error').innerText()) === 'Esa dirección no sirve. Revisa que esté bien escrita.');
      await page.screenshot({ path: path.join(out, `${layout}-address.png`) });
      await ip.fill('https://181.43.12.200:25570/ x');
      await save.click();
      const row = page.locator('.server-row', { hasText: '200:25570' });
      await row.waitFor();
      check(`${layout}: a link pasted is saved as its address, and hidden in the name too`, !(await page.locator('.saved-servers').innerText()).includes('181.43') && !(await row.innerText()).includes('https'), (await row.innerText()).replace(/\n/g, ' | '));
      await page.screenshot({ path: path.join(out, `${layout}-hidden.png`) });
      await row.first().locator('.server-ip').click();
      check(`${layout}: a click shows both`, ((await page.locator('.server-row', { hasText: '181.43.12.200:25570' }).first().innerText()).match(/181\.43\.12\.200:25570/g) || []).length === 2);
    });

    await step('a profile for a modded server', async () => {
      await page.locator('.btn', { hasText: 'Perfil para un servidor con mods' }).click();
      const dlg = modal('Perfil para un servidor con mods');
      const input = dlg.locator('input').first();
      const ask = dlg.locator('.btn', { hasText: 'Buscar mods' });
      const make = dlg.locator('.btn', { hasText: 'Crear el perfil' });
      await input.fill('127.0.0.1:1');
      await ask.click();
      await toast('El servidor no responde.').waitFor();
      check(`${layout}: a server that is off is said in words`, true);
      await input.fill(FORGE);
      await ask.click();
      await make.waitFor({ timeout: 20000 });
      check(`${layout}: the profile is not named after the address`, (await dlg.locator('input[maxlength="64"]').inputValue()) === 'Casa de Ana', await dlg.locator('input[maxlength="64"]').inputValue());
      await page.screenshot({ path: path.join(out, `${layout}-serverprofile.png`) });
      await input.fill('otro.servidor.net');
      check(`${layout}: another address written: it has to be asked first`, (await make.count()) === 0);
      await dlg.locator('.btn', { hasText: 'Cancelar' }).click();
    });

    await step('Skins in streamer mode', async () => {
      await go('Skins');
      await page.locator('.skin-card.in-use').waitFor({ timeout: 20000 });
      await page.waitForTimeout(500);
      const text = await page.evaluate(() => {
        const el = document.querySelector('.skins-page') || document.querySelector('.skin-viewer-panel').parentElement;
        return `${el.innerText} ${[...el.querySelectorAll('[title]')].map((x) => x.title).join(' ')}`;
      });
      check(`${layout}: streamer mode: the account's name isn't in the page`, !/havikun/i.test(text), (text.match(/.{0,20}havikun.{0,20}/i) || [''])[0]);
      await page.screenshot({ path: path.join(out, `${layout}-skins.png`) });
      fs.writeFileSync(off, '');
      await page.locator('.banner .btn', { hasText: 'Renovar' }).click();
      await toast('Microsoft no responde').waitFor({ timeout: 20000 });
      check(`${layout}: with no internet, renewing the session doesn't ask to sign in`, (await page.locator('.modal').count()) === 0);
      fs.rmSync(off);
    });

    await step('an offline account', async () => {
      await page.locator('.account-btn, .mr-account').first().click();
      await page.locator('.account-menu button, .account-menu .menu-item', { hasText: /offline/i }).last().click();
      await page.locator('.modal input').fill('Lucho_99');
      await page.evaluate(() => {
        const i = document.querySelector('.modal input');
        for (let k = 0; k < 2; k++) i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      await toast('Cuenta offline agregada').waitFor();
      await page.waitForTimeout(600);
      const said = (await page.locator('.toast').allInnerTexts()).join(' | ');
      check(`${layout}: Enter twice: one account, one message, without its name`, !/Ya tienes|Lucho_99/.test(said), said.replace(/\n/g, ' '));
    });

    await step('a server marked as a scam', async () => {
      await page.evaluate(() => window.havihub.call('serverreview.add', { name: 'Trampa', address: 'play.example.net' }, { kind: 'scam', severity: 'danger', text: { es: 'Roba cuentas.', en: '' }, evidence: 'https://example.net/x' }));
      if (MR) {
        await page.locator('.mr-navbtn[aria-label="Inicio"]').first().click();
        await page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
      } else {
        await page.locator('.top-tab').first().click();
        await page.locator('.group-card', { hasText: 'Vanilla' }).click();
        await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().locator('.inst-card-img').click();
      }
      await page.locator('[aria-label="Elegir mundo o servidor"]').last().click();
      await page.locator('.play-row', { hasText: 'Servidor de pruebas' }).click();
      const ask = modal('Roba cuentas.');
      await ask.waitFor();
      check(`${layout}: the Play menu asks before entering a server marked as a scam`, !fs.existsSync(path.join(data, 'launch.log')));
      await page.screenshot({ path: path.join(out, `${layout}-scam.png`) });
      await ask.locator('.btn', { hasText: 'Cancelar' }).click();
      await page.waitForTimeout(1500);
      check(`${layout}: …and "Cancelar" starts nothing`, !fs.existsSync(path.join(data, 'launch.log')));
    });
    check(`${layout}: no page errors`, !errors.length, errors.join(' | '));
  } catch (e) {
    check(`${layout}: ran without errors`, false, e.message.split('\n')[0]);
    if (page) await page.screenshot({ path: path.join(out, `${layout}-failed.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}
forge.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
