// Playing together (main/lanworlds.js, gamestate.js), in both layouts:
// Servidores → En tu red lists a world opened to LAN on this network (a
// stand-in for a friend's game says it, as Minecraft does) and "Unirse"
// asks for the profile; a game started here that opens its world shows
// where friends reach it, network by network.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-lanworlds.mjs [outDir] [layout]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import dgram from 'node:dgram';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-lanworlds'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};

// a friend's game saying "a world is open here", as Minecraft does every 1.5 s
function friendWorld(motd, port) {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const msg = Buffer.from(`[MOTD]${motd}[/MOTD][AD]${port}[/AD]`);
  const timer = setInterval(() => s.send(msg, 4445, '224.0.2.60'), 700);
  let open = true;
  return () => {
    clearInterval(timer);
    if (open) s.close();
    open = false;
  };
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const MR = layout === 'modrinth';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-lw-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // the stand-in game, as the real one logs it: a world of one player, opened
  // to LAN, then a server; it goes on when this test says so (the go-… files)
  fs.writeFileSync(
    path.join(data, 'prismlauncher'),
    `#!/bin/sh\necho "fake prism $@" >> "$(dirname "$0")/launch.log"\nlog="$(dirname "$0")/instances/26.2 Vanilla/minecraft/logs/latest.log"\nmkdir -p "$(dirname "$log")"\nwait_for() { i=0; while [ ! -f "$(dirname "$0")/go-$1" ] && [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done; }\nsleep 1\necho "[12:00:00] [Server thread/INFO]: Preparing spawn area: 0%" >> "$log"\nwait_for lan\necho "[12:00:05] [Render thread/INFO]: Published LAN server on port 51234" >> "$log"\nwait_for server\necho "[12:01:00] [Server thread/INFO]: Stopping server" >> "$log"\necho "[12:01:05] [Render thread/INFO]: Connecting to mc.hypixel.net, 25565" >> "$log"\necho "[12:01:06] [Render thread/INFO]: Loaded 1271 advancements" >> "$log"\nwait_for world\necho "[12:02:00] [Server thread/INFO]: Starting integrated minecraft server version 26.2" >> "$log"\nwait_for end\n`,
  );
  fs.mkdirSync(path.join(work, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(work, 'userdata', 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HAVIHUB_USER_DATA: path.join(work, 'userdata'), HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_NO_MIN: '1', HAVIHUB_TEST_LAN_PEER: 'Ana - ' },
  });
  const errors = [];
  let stopFriend = () => {};
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(20000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await page.waitForSelector(MR ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
    await page.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');

    // ---------------------------------------------------------- Servidores → En tu red
    if (MR) await page.locator('.mr-navbtn[aria-label="Servidores"]').click();
    else {
      await page.locator('.side-game').click();
      await page.locator('.top-tab', { hasText: 'Servidores' }).click();
    }
    await page.locator('.tab', { hasText: 'En tu red' }).click();
    await page.waitForSelector('.lan-worlds .lan-nets .net-chip', { timeout: 8000 }).catch(() => {});
    check(`${layout}: the networks it looks on`, (await page.locator('.lan-nets .net-chip').count()) >= 1, await page.locator('.lan-nets').innerText());
    await page.waitForSelector('.lan-worlds .empty, .lan-worlds .server-list');
    await page.screenshot({ path: path.join(out, `${layout}-1-empty.png`) });
    stopFriend = friendWorld('§aAna - §lSurvival', 40000);
    const row = page.locator('.lan-world', { hasText: 'Ana - Survival' });
    await row.waitFor({ timeout: 8000 });
    check(`${layout}: a friend's world shows up, without the game's colors`, (await row.locator('.srv-title').innerText()) === 'Ana - Survival');
    check(`${layout}: …with its network`, (await row.locator('.net-chip').count()) === 1, await row.locator('.net-chip').innerText());
    await page.screenshot({ path: path.join(out, `${layout}-2-found.png`) });
    await row.locator('button', { hasText: 'Unirse' }).click();
    const dlg = page.locator('.modal', { hasText: 'Unirse a Ana - Survival' });
    await dlg.waitFor();
    check(`${layout}: "Unirse" asks for the profile`, (await dlg.locator('.sid-row').count()) >= 2);
    await page.screenshot({ path: path.join(out, `${layout}-3-join.png`) });
    // (nothing listens there: that is said before starting the game)
    await dlg.locator('.sid-row').first().click();
    await dlg.locator('.btn', { hasText: 'Jugar' }).click();
    const silent = page.locator('.modal', { hasText: 'Ese mundo no responde' });
    await silent.waitFor({ timeout: 8000 });
    await page.screenshot({ path: path.join(out, `${layout}-3-silent.png`) });
    await silent.locator('.btn', { hasText: 'Cancelar' }).click();
    await page.waitForTimeout(500);
    const log = path.join(data, 'launch.log');
    check(`${layout}: a world that can't be reached is said, and nothing starts`, (await dlg.count()) === 1 && !(fs.existsSync(log) && /--server/.test(fs.readFileSync(log, 'utf8'))));
    await dlg.locator('.btn', { hasText: 'Cancelar' }).click();
    // the friend closes their world: it leaves the list
    stopFriend();
    await row.waitFor({ state: 'detached', timeout: 12000 });
    check(`${layout}: a world closed leaves the list`, true);
    const cfgFile = path.join(work, 'userdata', 'config.json');
    await page.locator('.lan-repeat .checkbox').click().catch(() => {});
    await page.waitForTimeout(500);
    const repeatSaved = JSON.parse(fs.readFileSync(cfgFile, 'utf8')).lanRepeat;
    // with no virtual network here the choice is greyed out (nothing to say it on): it stays on
    check(`${layout}: the "say it on Radmin/Hamachi/ZeroTier" choice, greyed with no such network`, (await page.locator('.lan-repeat .checkbox.disabled').count()) === 1 && repeatSaved !== false, String(repeatSaved));

    // ---------------------------------------------------------- a world opened here
    const r = await page.evaluate(() => window.havihub.call('instances.launch', '26.2 Vanilla'));
    if (!r.ok) throw new Error(`launch: ${r.error && r.error.message}`);
    const go = (step) => fs.writeFileSync(path.join(data, `go-${step}`), '');
    // "Invitar" (to Discord) in the profile's page: not in a world of one player
    if (MR) {
      await page.locator('.mr-navbtn[aria-label="Inicio"]').first().click();
      await page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
    } else {
      await page.locator('.top-tab').first().click();
      await page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().locator('.inst-card-img').click();
    }
    const invite = page.locator('.invite-btn');
    await page.waitForTimeout(3500);
    check(`${layout}: no "Invitar" in a world of one player`, (await invite.count()) === 0);
    go('lan');
    const toast = page.locator('.toast', { hasText: 'Tu mundo está abierto en tu red' });
    await toast.waitFor({ timeout: 15000 });
    check(`${layout}: a world opened to LAN says so`, true);
    await toast.locator('button', { hasText: 'Ver direcciones' }).click();
    const open = page.locator('.modal', { hasText: 'Tu mundo está abierto' });
    await open.waitFor();
    const rows = await open.locator('.reach-row').allInnerTexts();
    check(`${layout}: where friends reach it, with its port`, rows.length >= 1 && rows.every((t) => /:51234/.test(t)), rows.join(' | '));
    await page.screenshot({ path: path.join(out, `${layout}-4-open.png`) });
    await open.locator('.btn', { hasText: 'Entendido' }).click();
    // (the game's log is read every little while: asked again until it says so)
    const copied = async (re) => {
      let text = '';
      for (let i = 0; i < 12 && !re.test(text); i++) {
        await invite.click();
        await page.waitForTimeout(600);
        text = await app.evaluate(({ clipboard }) => clipboard.readText());
      }
      return text;
    };
    await invite.waitFor({ timeout: 8000 });
    const lanText = await copied(/51234/);
    check(`${layout}: "Invitar" with the world opened to LAN: its addresses`, /51234/.test(lanText), lanText.replace(/\n/g, ' / '));
    go('server');
    const serverText = await copied(/hypixel/);
    check(`${layout}: …on a server: that server`, /mc\.hypixel\.net/.test(serverText) && !/51234/.test(serverText), serverText);
    await page.screenshot({ path: path.join(out, `${layout}-5-invite.png`) });
    go('world');
    await invite.waitFor({ state: 'detached', timeout: 8000 });
    check(`${layout}: …and gone back in a world of one player`, true);
    go('end');
    check(`${layout}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    check(`${layout}: ran without errors`, false, e.message.split('\n')[0]);
    await (await app.firstWindow()).screenshot({ path: path.join(out, `${layout}-fail.png`) }).catch(() => {});
  } finally {
    stopFriend();
    for (const step of ['lan', 'server', 'world', 'end']) fs.writeFileSync(path.join(data, `go-${step}`), '');
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
