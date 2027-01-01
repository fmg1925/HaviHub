// Discord invites when things are not in their best moment, with a stand-in
// of the Discord app that speaks its real protocol:
//   - in a server, and Discord doesn't take the first try: it is told again;
//   - Havi Hub closed and opened again with the game open: the game is still
//     its own (playing, stop), and its server can still be invited to;
//   - a friend's "Unirse" with Havi Hub put away in the tray, closed, or
//     without any profile yet: the question shows, and the game starts there.
//   xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/e2e-discordback.mjs [outDir] [layout]
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { encode, OP } = require(path.join(root, 'src/main/discord.js'));
const joinsecret = require(path.join(root, 'src/main/joinsecret.js'));
const { DISCORD_APP_ID } = require(path.join(root, 'src/main/buildinfo.js'));
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'havihub-discordback'));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
}

// the Discord app: what it was told, and what it says. refuse: how many
// activities with an invite it turns down first. onListen: who joins as soon
// as someone hears of it (Discord does that with the program it opened)
function fakeDiscord(dir) {
  const d = { activity: null, refuse: 0, refused: 0, onListen: null, sock: null };
  const server = net.createServer((sock) => {
    d.sock = sock;
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('close', () => {
      if (d.sock === sock) d.activity = null;
    });
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        const m = JSON.parse(buf.subarray(8, 8 + len).toString('utf8'));
        buf = buf.subarray(8 + len);
        if (op === OP.HANDSHAKE) sock.write(encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } }));
        else if (op === OP.FRAME) {
          const a = m.cmd === 'SET_ACTIVITY' ? m.args.activity || null : null;
          if (a && a.secrets && d.refuse > 0) {
            d.refuse--;
            d.refused++;
            sock.write(encode(OP.FRAME, { cmd: m.cmd, nonce: m.nonce, evt: 'ERROR', data: { code: 1000, message: 'Unknown Error' } }));
            continue;
          }
          if (m.cmd === 'SET_ACTIVITY') d.activity = a;
          sock.write(encode(OP.FRAME, { cmd: m.cmd, nonce: m.nonce, evt: null, data: {} }));
          if (m.cmd === 'SUBSCRIBE' && m.evt === 'ACTIVITY_JOIN' && d.onListen) {
            d.say('ACTIVITY_JOIN', { secret: d.onListen });
            d.onListen = null;
          }
        }
      }
    });
  });
  fs.mkdirSync(dir, { recursive: true });
  server.listen(path.join(dir, 'discord-ipc-0'));
  d.say = (evt, data) => d.sock.write(encode(OP.FRAME, { cmd: 'DISPATCH', evt, data }));
  d.server = () => {
    const to = joinsecret.decode((d.activity && d.activity.secrets && d.activity.secrets.join) || '');
    return to && to.server ? `${to.server.host}:${to.server.port}` : '';
  };
  d.close = () => server.close();
  return d;
}

const PROFILE = '26.2 Vanilla';
const HYPIXEL = joinsecret.encode({ mc: '26.2', loader: 'vanilla', server: { host: 'mc.hypixel.net', port: 25565 } });

// a computer: its data, its Discord, and Havi Hub opened on it as many times as needed
function computer(name, layout, work, { profiles = true } = {}) {
  const dir = path.join(work, name);
  const data = path.join(dir, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const instances = path.join(data, 'instances');
  if (!profiles) for (const n of fs.readdirSync(instances)) fs.rmSync(path.join(instances, n), { recursive: true, force: true });
  // the stand-in engine starts a stand-in Java, as the real one does: a
  // process called java with the profile's natives in its command line
  fs.writeFileSync(
    path.join(data, 'prismlauncher'),
    `#!/bin/bash
here="$(dirname "$0")"
echo "fake prism $@" >> "$here/launch.log"
while [ $# -gt 0 ]; do [ "$1" = --launch ] && id="$2"; shift; done
(exec -a java bash -c 'i=0; while [ ! -f "$0/go-end" ] && [ $i -lt 600 ]; do sleep 0.2; i=$((i+1)); done' "$here" "-Djava.library.path=$here/instances/$id/natives")
`,
  );
  const userdata = path.join(dir, 'userdata');
  fs.mkdirSync(userdata, { recursive: true });
  fs.writeFileSync(path.join(userdata, 'config.json'), JSON.stringify({ closeToTray: true, importPromptDone: true, layout, tourDone: true, welcomeDone: true, seasonNotices: Object.fromEntries(['halloween', 'christmas', 'newyear'].flatMap((s) => [-1, 0, 1].map((d) => [`${s}-${new Date().getFullYear() + d}`, true]))), privacy: { socialAsked: true } }));
  const run = path.join(dir, 'run');
  const discord = fakeDiscord(run);
  const log = path.join(instances, PROFILE, 'minecraft', 'logs', 'latest.log');
  const env = { ...process.env, XDG_RUNTIME_DIR: run, XDG_DATA_HOME: path.join(dir, 'share'), HAVIHUB_USER_DATA: userdata, HAVIHUB_PRISM_DIR: data, HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'), HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'), HAVIHUB_NO_MIN: '1', HAVIHUB_SLEEP_MS: '1500', HAVIHUB_DISCORD_REGISTER: '1' };
  const flags = [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--force-device-scale-factor=1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const c = {
    discord,
    errors: [],
    app: null,
    page: null,
    async open(args = []) {
      c.app = await electron.launch({ executablePath: require('electron'), args: [...flags, ...args], env });
      c.page = await c.app.firstWindow();
      c.watch();
    },
    watch() {
      c.page.on('pageerror', (e) => c.errors.push(String(e)));
      c.page.setDefaultTimeout(15000);
    },
    async ready() {
      await c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
      await c.page.waitForSelector(profiles ? (layout === 'modrinth' ? '.mr-inst' : '.inst-card, .group-card') : '.start', { timeout: 30000 });
    },
    again: (args = []) => spawn(require('electron'), [...flags, ...args], { env, stdio: 'ignore' }),
    call: (...a) => c.page.evaluate((x) => window.havihub.call(...x), a),
    launches: () => (fs.existsSync(path.join(data, 'launch.log')) ? fs.readFileSync(path.join(data, 'launch.log'), 'utf8') : ''),
    says(...lines) {
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.appendFileSync(log, lines.map((l) => `[${new Date().toTimeString().slice(0, 8)}] ${l}\n`).join(''));
    },
    endGame: () => fs.writeFileSync(path.join(data, 'go-end'), ''),
    async end() {
      c.endGame();
      if (c.app) await c.quit();
      discord.close();
    },
    // (its process's end is what counts: the game goes on)
    async quit() {
      const proc = c.app.process();
      const gone = new Promise((r) => (proc.exitCode !== null ? r() : proc.once('exit', r)));
      c.app.evaluate(({ app }) => app.quit()).catch(() => {});
      await Promise.race([gone, new Promise((r) => setTimeout(r, 8000))]);
      if (proc.exitCode === null) proc.kill('SIGKILL');
    },
  };
  return c;
}

const joinDialog = (page) => page.locator('.modal', { hasText: 'Unirse a la partida de tu amigo' });

// ---------------------------------------------------------- the one who plays
async function host(layout, work) {
  const c = computer('host', layout, work);
  try {
    await c.open();
    await c.ready();
    const r = await c.call('instances.launch', PROFILE);
    if (!r.ok) throw new Error(`launch: ${r.error && r.error.message}`);
    await until(() => c.launches());
    c.says('[Render thread/INFO]: Setting user: havikun');
    await until(() => c.discord.activity);
    await c.page.waitForTimeout(2500);
    c.discord.refuse = 1;
    c.says('[Render thread/INFO]: Connecting to mc.hypixel.net, 25565');
    await until(() => c.discord.server(), 20000);
    check(`${layout}: in a server, Discord turns down the first try: told again`, c.discord.refused === 1 && c.discord.server() === 'mc.hypixel.net:25565', `${c.discord.refused} ${c.discord.server()}`);

    await c.quit();
    await until(() => !c.discord.activity);
    await c.open();
    await c.ready();
    await until(() => c.discord.server(), 15000);
    check(`${layout}: opened again with the game open: Discord can still invite`, c.discord.server() === 'mc.hypixel.net:25565', c.discord.server());
    const running = await c.call('instances.running');
    check(`${layout}: …and the profile is the one being played`, JSON.stringify(running.value ?? running.data ?? running).includes(PROFILE), JSON.stringify(running));
    if (layout === 'modrinth') await c.page.locator('.mr-inst', { hasText: '[26.2] Vanilla' }).first().click();
    else {
      await c.page.locator('.group-card', { hasText: 'Vanilla' }).click();
      await c.page.locator('.inst-card', { hasText: '[26.2] Vanilla' }).first().locator('.inst-card-img').click();
    }
    const shown = await c.page.locator('.invite-btn').waitFor({ timeout: 6000 }).then(() => true, () => false);
    await c.page.screenshot({ path: path.join(out, `${layout}-1-again.png`) });
    check(`${layout}: …with "Invitar" in it`, shown);
    // what the game writes from now on counts too
    // (what a server writes as it closes the connection does not)
    c.says('[Render thread/WARN]: Client disconnected with reason: Disconnected', '[Render thread/INFO]: Connecting to evil.example, 25566');
    await until(() => !c.discord.server());
    await c.page.waitForTimeout(3000);
    check(`${layout}: …but not what a server says in the game's log`, !c.discord.server(), c.discord.server());
    c.says('[Render thread/INFO]: Connecting to play.example.net, 25570');
    await until(() => c.discord.server() === 'play.example.net:25570');
    check(`${layout}: …and it follows the game to another server`, c.discord.server() === 'play.example.net:25570', c.discord.server());
    c.endGame();
    const over = await until(async () => !JSON.stringify(await c.call('instances.running')).includes(PROFILE));
    await until(() => !c.discord.activity);
    check(`${layout}: the game closes: no longer playing`, over && !c.discord.activity);
    check(`${layout}: no page errors (host)`, !c.errors.length, c.errors.join(' | '));
  } catch (e) {
    check(`${layout}: the host ran without errors`, false, e.message.split('\n')[0]);
    if (c.page) await c.page.screenshot({ path: path.join(out, `${layout}-fail-host.png`) }).catch(() => {});
  } finally {
    await c.end();
  }
}

// ---------------------------------------------------------- a friend, with Havi Hub put away
async function away(layout, work) {
  const c = computer('away', layout, work);
  try {
    await c.open();
    await c.ready();
    await until(() => c.discord.sock, 15000);
    const entry = path.join(work, 'away', 'share', 'applications', `discord-${DISCORD_APP_ID}.desktop`);
    // (written as it connects: a slow computer can still be at it)
    await until(() => fs.existsSync(entry), 5000);
    check(`${layout}: Discord knows Havi Hub is on this computer`, fs.existsSync(entry));
    await c.page.waitForTimeout(1500);
    await c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    const asleep = await until(() => c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0), 15000);
    check(`${layout}: Havi Hub is put away in the tray`, asleep);
    const woke = c.app.waitForEvent('window', { timeout: 10000 }).catch(() => null);
    c.discord.say('ACTIVITY_JOIN', { secret: HYPIXEL });
    const page = await woke;
    const asked = page ? await joinDialog(page).waitFor({ timeout: 15000 }).then(() => true, () => false) : false;
    check(`${layout}: "Unirse" from the tray: the window comes back and asks`, asked);
    if (page) {
      c.page = page;
      c.watch();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, `${layout}-2-away.png`) });
    }
    if (asked) {
      check(`${layout}: …saying which server`, (await joinDialog(page).innerText()).includes('mc.hypixel.net'));
      // (with Fabric, and the friend without it: in a server the version is what counts)
      check(`${layout}: …with the profile of that version chosen`, /\[26\.2\] Vanilla/.test(await joinDialog(page).locator('.sid-row.on').innerText()));
      await joinDialog(page).locator('.btn', { hasText: 'Cancelar' }).click();
    }
    // Discord opens the program it knows Havi Hub by, already open
    const second = c.again([`discord-${DISCORD_APP_ID}://`]);
    const code = await Promise.race([new Promise((r) => second.on('exit', r)), new Promise((r) => setTimeout(() => r('open'), 10000))]);
    if (code === 'open') second.kill();
    check(`${layout}: opened by Discord while open: the one open is used`, code !== 'open', String(code));
    check(`${layout}: no page errors (tray)`, !c.errors.length, c.errors.join(' | '));
  } catch (e) {
    check(`${layout}: the friend in the tray ran without errors`, false, e.message.split('\n')[0]);
  } finally {
    await c.end();
  }
}

// ---------------------------------------------------------- a friend with Havi Hub closed, and no profile
async function fresh(layout, work) {
  const c = computer('fresh', layout, work, { profiles: false });
  try {
    c.discord.onListen = HYPIXEL;
    await c.open([`discord-${DISCORD_APP_ID}://`]);
    await c.ready();
    const asked = await joinDialog(c.page).waitFor({ timeout: 15000 }).then(() => true, () => false);
    check(`${layout}: "Unirse" with Havi Hub closed: it opens and asks`, asked);
    await c.page.waitForTimeout(400);
    await c.page.screenshot({ path: path.join(out, `${layout}-3-fresh.png`) });
    if (asked) {
      const play = joinDialog(c.page).locator('.modal-footer .btn, .btn', { hasText: 'Jugar' }).last();
      const can = await play.isEnabled();
      check(`${layout}: …and with no profile, one is made for it`, can);
      if (can) {
        await play.click();
        await until(() => c.launches());
        check(`${layout}: the game starts in the friend's server`, /--server mc\.hypixel\.net:25565/.test(c.launches()), c.launches().trim());
      }
    }
    check(`${layout}: no page errors (new)`, !c.errors.length, c.errors.join(' | '));
  } catch (e) {
    check(`${layout}: the new friend ran without errors`, false, e.message.split('\n')[0]);
    if (c.page) await c.page.screenshot({ path: path.join(out, `${layout}-fail-fresh.png`) }).catch(() => {});
  } finally {
    await c.end();
  }
}

for (const layout of process.argv[3] ? [process.argv[3]] : ['curseforge', 'modrinth']) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-db-'));
  await Promise.all([host(layout, work), away(layout, work), fresh(layout, work)]);
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
