// Discord invites to a world opened to LAN (main/app/discord-presence.js),
// with two Havi Hub open at once, each with a stand-in of the Discord app
// that speaks its real protocol:
//   - Beto opens a world to LAN: Discord gets where it is, for its "Invitar";
//   - Ana asks to join, Beto says yes, and Discord hands Ana the invite: her
//     Havi Hub asks for the profile and starts the game in Beto's world;
//   - Ana, in Beto's world, can invite to it too (and "Invitar" copies it);
//   - Beto closes the world to LAN: nobody is invited to it any more.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-discordlan.mjs [outDir] [layout]
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { encode, OP } = require(path.join(root, 'src/main/discord.js'));
const joinsecret = require(path.join(root, 'src/main/joinsecret.js'));
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-discordlan'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
}

// the Discord app of one person: what it was told, and what it says
function fakeDiscord(dir) {
  const d = { activity: null, subscribed: [], calls: [], sock: null };
  const server = net.createServer((sock) => {
    d.sock = sock;
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        const m = JSON.parse(buf.subarray(8, 8 + len).toString('utf8'));
        buf = buf.subarray(8 + len);
        if (op === OP.HANDSHAKE) sock.write(encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } }));
        else if (op === OP.FRAME) {
          if (m.cmd === 'SET_ACTIVITY') d.activity = m.args.activity || null;
          else if (m.cmd === 'SUBSCRIBE') d.subscribed.push(m.evt);
          else d.calls.push([m.cmd, m.args]);
          sock.write(encode(OP.FRAME, { cmd: m.cmd, nonce: m.nonce, evt: null, data: {} }));
        }
      }
    });
  });
  fs.mkdirSync(dir, { recursive: true });
  server.listen(path.join(dir, 'discord-ipc-0'));
  d.say = (evt, data) => d.sock.write(encode(OP.FRAME, { cmd: 'DISPATCH', evt, data }));
  d.secret = () => (d.activity && d.activity.secrets && d.activity.secrets.join) || '';
  d.close = () => server.close();
  return d;
}

const PROFILE = '26.2 Vanilla';

async function person(name, layout, work) {
  const dir = path.join(work, name);
  const data = path.join(dir, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  // the stand-in game: its log is written by this test, and it ends when told
  fs.writeFileSync(path.join(data, 'prismlauncher'), '#!/bin/sh\necho "fake prism $@" >> "$(dirname "$0")/launch.log"\ni=0\nwhile [ ! -f "$(dirname "$0")/go-end" ] && [ $i -lt 600 ]; do sleep 0.2; i=$((i+1)); done\n');
  const userdata = path.join(dir, 'userdata');
  fs.mkdirSync(userdata, { recursive: true });
  fs.writeFileSync(path.join(userdata, 'config.json'), JSON.stringify({ closeToTray: false, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const run = path.join(dir, 'run');
  const discord = fakeDiscord(run);
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, XDG_RUNTIME_DIR: run, HAVIHUB_USER_DATA: userdata, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_NO_MIN: '1' },
  });
  const errors = [];
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.setDefaultTimeout(20000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.waitForSelector(layout === 'modrinth' ? '.mr-inst' : '.inst-card, .group-card', { timeout: 30000 });
  await page.waitForTimeout(1000);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  const log = path.join(data, 'instances', PROFILE, 'minecraft', 'logs', 'latest.log');
  return {
    name,
    app,
    page,
    discord,
    errors,
    launches: () => (fs.existsSync(path.join(data, 'launch.log')) ? fs.readFileSync(path.join(data, 'launch.log'), 'utf8') : ''),
    says(...lines) {
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.appendFileSync(log, lines.map((l) => `[12:00:00] ${l}\n`).join(''));
    },
    async end() {
      fs.writeFileSync(path.join(data, 'go-end'), '');
      await app.close().catch(() => {});
      discord.close();
    },
  };
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-dl-'));
  // Beto's world, really listening
  const world = net.createServer((s) => s.destroy());
  await new Promise((r) => world.listen(0, '0.0.0.0', r));
  const { port } = world.address();
  const people = await Promise.allSettled([person('beto', layout, work), person('ana', layout, work)]);
  const [beto, ana] = people.map((p) => p.value);
  try {
    if (!beto || !ana) throw people.find((p) => p.reason).reason;
    await until(() => ana.discord.subscribed.length === 2);
    check(`${layout}: Discord tells Ana's Havi Hub of invites, with no game open`, ana.discord.subscribed.join() === 'ACTIVITY_JOIN,ACTIVITY_JOIN_REQUEST', ana.discord.subscribed.join());

    // ---------------------------------------------------------- Beto opens a world to LAN
    const r = await beto.page.evaluate((id) => window.havihub.call('instances.launch', id), PROFILE);
    if (!r.ok) throw new Error(`launch: ${r.error && r.error.message}`);
    await until(() => beto.launches());
    beto.says('[Server thread/INFO]: Starting integrated minecraft server version 26.2');
    await until(() => beto.discord.activity);
    await beto.page.waitForTimeout(2500);
    check(`${layout}: a world of one player: playing it shows, with nobody to invite`, Boolean(beto.discord.activity) && !beto.discord.secret());
    beto.says(`[Render thread/INFO]: Published LAN server on port ${port}`);
    await until(() => beto.discord.secret());
    const a = beto.discord.activity || {};
    const to = joinsecret.decode(beto.discord.secret());
    check(`${layout}: opened to LAN: Discord can invite to it`, Boolean(to && to.port === port && to.addresses.length && a.party && a.party.size[1] > a.party.size[0]), beto.discord.secret());

    // ---------------------------------------------------------- Ana joins it
    beto.discord.say('ACTIVITY_JOIN_REQUEST', { user: { id: '42', username: 'ana', global_name: 'Ana' } });
    const ask = beto.page.locator('.modal', { hasText: 'Ana quiere unirse a tu partida' });
    await ask.waitFor();
    await beto.page.screenshot({ path: path.join(out, `${layout}-1-ask.png`) });
    await ask.locator('.btn', { hasText: 'Aceptar' }).click();
    await until(() => beto.discord.calls.length);
    check(`${layout}: Beto says yes: Discord sends the invite`, JSON.stringify(beto.discord.calls[0]) === '["SEND_ACTIVITY_JOIN_INVITE",{"user_id":"42"}]', JSON.stringify(beto.discord.calls[0]));
    ana.discord.say('ACTIVITY_JOIN', { secret: beto.discord.secret() });
    const dlg = ana.page.locator('.modal', { hasText: 'Unirse a la partida de tu amigo' });
    await dlg.waitFor();
    check(`${layout}: Ana is asked for the profile, Beto's version first`, /26\.2/.test(await dlg.locator('.sid-row').first().innerText()));
    await ana.page.screenshot({ path: path.join(out, `${layout}-2-join.png`) });
    await dlg.locator('.sid-row', { hasText: '[26.2] Vanilla' }).click();
    await dlg.locator('.btn', { hasText: 'Jugar' }).click();
    // the stand-in mods aren't the real files: the check before playing says so
    await ana.page.locator('.modal .btn', { hasText: 'Jugar igual' }).click();
    const host = to ? to.addresses[0] : '';
    await until(() => ana.launches());
    check(`${layout}: her game starts in Beto's world`, ana.launches().includes(`${host}:${port}`), ana.launches().trim());

    // ---------------------------------------------------------- Ana, in Beto's world, invites too
    ana.says(`[Render thread/INFO]: Connecting to ${host}, ${port}`, '[Render thread/INFO]: Loaded 1500 advancements');
    await until(() => ana.discord.secret());
    const via = joinsecret.decode(ana.discord.secret());
    check(`${layout}: in a friend's LAN world, Discord can invite to it too`, Boolean(via && via.server && via.server.host === host && via.server.port === port), ana.discord.secret());
    await ana.page.bringToFront();
    if (layout === 'modrinth') await ana.page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
    else {
      await ana.page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await ana.page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().locator('.inst-card-img').click();
    }
    const invite = ana.page.locator('.invite-btn');
    await invite.waitFor();
    await invite.click();
    await ana.page.waitForTimeout(500);
    const text = await ana.app.evaluate(({ clipboard }) => clipboard.readText());
    await ana.page.screenshot({ path: path.join(out, `${layout}-3-invite.png`) });
    // (a computer with only an address of the internet has no network of its own to name)
    check(`${layout}: …and "Invitar" copies where it is`, text.includes(`${host}:${port}`), text.replace(/\n/g, ' / '));

    // ---------------------------------------------------------- closed to LAN, the world goes on
    beto.says(`[Render thread/INFO]: Unpublishing integrated server (was on port ${port})`);
    await until(() => !beto.discord.secret());
    check(`${layout}: closed to LAN: no more invites, still playing`, Boolean(beto.discord.activity) && !beto.discord.secret());
    ana.says('[Render thread/WARN]: Client disconnected with reason: Server closed');
    await until(() => !ana.discord.secret());
    check(`${layout}: …nor from Ana, who was sent out of it`, !ana.discord.secret());
    check(`${layout}: no page errors`, !beto.errors.length && !ana.errors.length, [...beto.errors, ...ana.errors].join(' | '));
  } catch (e) {
    check(`${layout}: ran without errors`, false, e.message.split('\n')[0]);
    for (const p of [beto, ana]) if (p) await p.page.screenshot({ path: path.join(out, `${layout}-fail-${p.name}.png`) }).catch(() => {});
  } finally {
    await Promise.all([beto, ana].filter(Boolean).map((p) => p.end()));
    world.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
