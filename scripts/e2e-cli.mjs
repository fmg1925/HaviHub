// Havi Hub in the terminal ("havihub cli"), as a person uses it: typed into a
// terminal (util-linux's script) and read as it looks, on fixture data. The
// profile by its first letters, updating its mods, playing, the warnings, the
// real window opened and closed meanwhile, and single commands with their
// exit codes.
//   npm run e2e -- cli
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const { fakeTerminal } = require('../tests/helpers/screen.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = require('electron');
if (process.platform !== 'linux') {
  console.log('ok   (the terminal is only for Linux)');
  process.exit(0);
}

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra && !ok ? `  ${JSON.stringify(extra).slice(-900)}` : ''}`);
  if (!ok) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) if (await fn()) return true;
  return false;
}
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

const PROFILE = '[26.2] Vanilla'; // (Fabric)
async function world(language) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-cli-'));
  const data = path.join(work, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
  const instances = path.join(data, 'instances');
  const folder = fs.readdirSync(instances).find((d) => read(path.join(instances, d, 'instance.cfg')).includes(`name=${PROFILE}`));
  const game = path.join(instances, folder, 'minecraft');
  // its mods: an old Sodium, as it was installed
  const mods = path.join(game, 'mods');
  fs.rmSync(mods, { recursive: true, force: true });
  fs.mkdirSync(path.join(mods, '.index'), { recursive: true });
  const jar = path.join(mods, 'sodium-old.jar');
  // (made by Electron: its zlib isn't Node's, and the file is told by its hash)
  const make = `const m = require(process.argv[1]); const v = m.mrVersions(m.MR.find((x) => x[1] === 'sodium'), { game_versions: ['26.2'] })[1];
    m.fetch(v.files[0].url).then((r) => r.arrayBuffer()).then((b) => { require('fs').writeFileSync(process.argv[2], Buffer.from(b)); console.log(v.id); });`;
  const old = execFileSync(exe, ['-e', make, path.join(root, 'scripts/mock-net.cjs'), jar], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' }).trim();
  const sha = crypto.createHash('sha512').update(fs.readFileSync(jar)).digest('hex');
  fs.writeFileSync(
    path.join(mods, '.index', 'sodium.pw.toml'),
    `filename = 'sodium-old.jar'\nname = 'Sodium'\nside = 'client'\n\n[download]\nhash = '${sha}'\nhash-format = 'sha512'\nmode = 'url'\nurl = 'https://cdn.modrinth.com/data/AANobbMI/versions/old/sodium-old.jar'\n\n[update.modrinth]\nmod-id = 'AANobbMI'\nversion = '${old}'\n`,
  );
  // the engine: writes how it was started, "opens" the game, and stays until told
  const engine = path.join(data, 'prismlauncher');
  fs.writeFileSync(
    engine,
    `#!/bin/bash
echo "$@" >> "${work}/starts"
env > "${work}/env"
rm -f "${work}/quit"
exec -a java sh "${work}/game" "-Djava.library.path=${path.join(instances, folder)}/natives"
`,
    { mode: 0o755 },
  );
  // (seen as a game's Java by its name and arguments, as a real one: prism/hunggames.js)
  fs.writeFileSync(
    path.join(work, 'game'),
    `
echo $$ > "${work}/pid"
mkdir -p "${game}/logs"
echo "[12:00:00] [main/INFO]: Hello from the game" > "${game}/logs/latest.log"
sleep 1
echo "[12:00:01] [Render thread/INFO]: Backend library: LWJGL version 3.4.1" >> "${game}/logs/latest.log"
while [ ! -e "${work}/quit" ]; do echo "[12:00:01] [main/INFO]: tick" >> "${game}/logs/latest.log"; sleep 0.3; done
echo "[12:00:09] [main/INFO]: Stopping!" >> "${game}/logs/latest.log"
mkdir -p "${game}/saves/Casa/region"
head -c 20000000 /dev/urandom > "${game}/saves/Casa/region/r.0.0.mca"
echo played > "${game}/saves/Casa/level.dat"
while [ -e "${work}/slow" ]; do sleep 0.1; done
`,
  );
  const userdata = path.join(work, 'userdata');
  fs.mkdirSync(userdata);
  fs.writeFileSync(path.join(userdata, 'config.json'), JSON.stringify({ language, closeToTray: false, importPromptDone: true, layout: 'curseforge', themePreset: 'forge' }));
  const env = {
    ...process.env,
    HOME: work,
    HAVIHUB_USER_DATA: userdata,
    HAVIHUB_PRISM_DIR: data,
    HAVIHUB_PRISM_EXE: engine,
    HAVIHUB_ENGINE_DIR: path.join(work, 'engine'),
    HAVIHUB_IMPORT_DIRS: '',
    HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
    HAVIHUB_TEST_CF_KEY: 'test-key',
    TERM: 'xterm-256color',
  };
  delete env.NO_COLOR;
  return {
    work,
    userdata,
    mods,
    jar,
    env,
    data,
    starts: () => read(path.join(work, 'starts')).split('\n').filter(Boolean),
    quit: () => fs.writeFileSync(path.join(work, 'quit'), ''),
    // the game has said that it was quit
    said: () => read(path.join(game, 'logs', 'latest.log')).includes('Stopping!'),
    // the game that was started last is still there
    open: () => read(`/proc/${read(path.join(work, 'pid')).trim() || 'none'}/cmdline`).includes(work),
    // the game takes this long to end after it was quit
    slow: (on) => (on ? fs.writeFileSync(path.join(work, 'slow'), '') : fs.rmSync(path.join(work, 'slow'), { force: true })),
    owner: () => {
      try {
        return JSON.parse(read(path.join(userdata, 'owner.lock'))).kind;
      } catch {
        return '';
      }
    },
  };
}

// "havihub cli" in a terminal of 90×30
function terminal(w) {
  const T = fakeTerminal({ columns: 90, rows: 30 });
  const child = spawn('script', ['-qec', `stty cols 90 rows 30; exec '${exe}' --no-sandbox '${root}' cli`, '/dev/null'], { env: w.env, stdio: ['pipe', 'pipe', 'inherit'] });
  child.stdout.setEncoding('utf8');
  let half = '';
  let broken = '';
  child.stdout.on('data', (d) => {
    // (a sequence cut between two readings waits for the rest)
    const all = half + d;
    const cut = /\x1b(\[[\d;?]*)?$/.exec(all);
    half = cut ? cut[0] : '';
    try {
      T.write(cut ? all.slice(0, cut.index) : all);
    } catch (e) {
      broken = e.message;
    }
  });
  const code = new Promise((r) => child.on('exit', r));
  let from = 0; // what is looked for is after what was seen last
  return {
    child,
    code,
    broken: () => broken,
    text: () => T.text(),
    line: () => T.lines().at(-1),
    type: (s) => child.stdin.write(s),
    mark: () => (from = T.text().length),
    see: async (name, re, ms) => {
      const ok = await until(() => re.test(T.text().slice(from)) || re.test(T.lines().slice(-14).join('\n')), ms);
      check(name, ok, T.lines().slice(-30).join('\n'));
      return ok;
    },
  };
}
function once(w, ...args) {
  const r = spawnSync(exe, ['--no-sandbox', root, 'cli', ...args], { env: w.env, encoding: 'utf8', timeout: 30000, input: '' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const window = (w) =>
  electron.launch({
    executablePath: exe,
    args: [path.join(root, 'dist/main.js'), '--no-sandbox', '--lang=es-CL', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'],
    env: w.env,
  });

async function typed() {
  const w = await world('es');
  let t = terminal(w);
  let app = null;
  try {
    await t.see('it opens with who and what', /Havi Hub \d[\s\S]*>$/);
    t.type('/pro\t');
    await t.see('Tab completes the command, and lists the profiles', /\/profile\s[\s\S]*Survival 1\.20\.1/);
    t.type('sur\t\r');
    await t.see('and the profile, which is the one from now on', /Survival 1\.20\.1 >$/);
    t.type('/exit\r');
    check('it leaves with code 0', (await t.code) === 0);
    check('and leaves nothing of the owner behind', !fs.existsSync(path.join(w.userdata, 'owner.lock')) && !fs.existsSync(path.join(w.userdata, 'owner.sock')));

    t = terminal(w);
    await t.see('opened again, it remembers the profile', /Survival 1\.20\.1 >$/);
    t.type(`/profile ${PROFILE}\r`);
    await t.see('a name with spaces and brackets', /\[26\.2\] Vanilla >$/);
    t.mark();
    t.type('profile\r');
    await t.see('without a name: a list to choose from, on the one there is', /> \[26\.2\] Vanilla/);
    t.type('\x1b[B\x1b[A\r');
    await t.see('chosen with the arrows', /\[26\.2\] Vanilla >$/);
    t.type('/mods\r');
    await t.see('its mods', /Sodium/);
    t.type('/updatemods\r');
    await t.see('the mods updated, with a point to come back to', /Punto guardado en el historial[\s\S]*✔ Sodium[\s\S]*→[\s\S]*1 actualizado, 0 al día/, 30000);
    const jars = fs.readdirSync(w.mods).filter((f) => f.endsWith('.jar'));
    check('the file is another one', !fs.existsSync(w.jar) && jars.some((f) => /sodium/i.test(f)), jars.join(', '));

    // a mod changed by hand: asked, and nothing opens with a no
    const jar = path.join(
      w.mods,
      jars.find((f) => /sodium/i.test(f)),
    );
    const good = fs.readFileSync(jar);
    fs.writeFileSync(jar, 'changed by someone');
    t.type('/play\r');
    await t.see('a mod that changed is asked about first', /Revisa los mods[\s\S]*(?:Cambiaron después|No son el archivo que dicen ser)[\s\S]*> No jugar/);
    t.type('\r');
    await sleep(1500);
    check('with a no, the game is not opened', w.starts().length === 0 && /Vanilla >$/.test(t.line()), t.line());
    fs.writeFileSync(jar, good);

    t.type('play\r');
    await t.see('each step of a start is told', /✔ Mods revisados · [\d,]+ s[\s\S]*✔ Perfil preparado[\s\S]*Minecraft está cargando… · \d+ s/, 30000);
    await t.see('the game opens', /\[26\.2\] Vanilla está abierto/, 30000);
    check('through the engine', w.starts().length === 1 && /--launch/.test(w.starts()[0]), w.starts().join('\n'));
    const env = read(path.join(w.work, 'env'));
    check('which gets nothing of what the terminal is started with', env.length > 0 && !/^(ELECTRON_RUN_AS_NODE|HAVIHUB_CLI_|NODE_USE_)/m.test(env));
    t.type('/logs\r');
    await t.see('its console, live', /Hello from the game[\s\S]*tick/);
    t.type('\x1b');
    check('Esc goes back', await until(() => !/Ctrl\+C para volver/.test(t.text().slice(-400))), t.text().slice(-400));

    // the window opens in the middle, with something half written
    t.type('/prof');
    app = await window(w);
    await app.firstWindow();
    await t.see('the window opens: the terminal goes on through it', /La ventana de Havi Hub está abierta/, 30000);
    check('the window has the data', w.owner() === 'window', w.owner());
    await t.see('what was being written is still there', /\/prof$/);
    t.type('\t\t');
    await t.see('and it answers', /\/profile\s[\s\S]*Cave Dread/);
    t.type('\x03');
    t.mark();
    w.quit();
    await t.see('the end of the game opened before is told', /\[26\.2\] Vanilla se cerró\./, 20000);
    await app.close();
    app = null;
    check('the window closes: the terminal has the data again', await until(() => w.owner() === 'terminal', 20000), w.owner());
    t.mark();
    t.type('/profile cave dread\r');
    await t.see('and goes on by itself', /Cave Dread >$/);
    // two terminals
    const two = terminal(w);
    await two.see('a second terminal at the same time', /Cave Dread >$/);
    t.type('\x04');
    check('Ctrl+D leaves', (await t.code) === 0);
    check('the second one takes its place', await until(() => w.owner() === 'terminal' && fs.existsSync(path.join(w.userdata, 'owner.sock'))));
    two.mark();
    two.type('/mods\r');
    await two.see('and works', /Cave Dread no tiene mods/);
    // the terminal's window closed at once, with it inside
    two.child.kill('SIGKILL');
    await two.code;
    check('closed without a goodbye, it leaves the place free', await until(() => !fs.existsSync(path.join(w.userdata, 'owner.lock'))));
    check('nothing unknown was sent to the terminal', !t.broken() && !two.broken(), t.broken() + two.broken());
  } catch (e) {
    check('to its end', false, e.stack);
  } finally {
    if (app) await app.close().catch(() => {});
    t.child.kill('SIGKILL');
    w.quit();
    await sleep(400);
    fs.rmSync(w.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function single() {
  const w = await world('en');
  let app = null;
  try {
    const help = once(w, 'help');
    check('help: 0, in English', help.code === 0 && /Update the profile's mods|updatemods/.test(help.out) && !/Actualiza/.test(help.out), help.out + help.err);
    const list = once(w, 'profile');
    check('profile: the list, 0', list.code === 0 && list.out.includes(PROFILE), list.err);
    check('with nothing but text in it', !/\x1b/.test(list.out + list.err));
    check('one that does not exist: 1', once(w, 'mods', 'nothing').code === 1);
    check('badly asked: 2', once(w, 'nothing').code === 2 && once(w, 'mods').code === 2);
    const good = fs.readFileSync(w.jar);
    fs.writeFileSync(w.jar, 'changed by someone');
    const asks = once(w, 'play', PROFILE);
    check('an answer needed and nobody to give it: 3, and no game', asks.code === 3 && w.starts().length === 0 && /sodium-old\.jar/.test(asks.err), asks.err);
    fs.writeFileSync(w.jar, good);

    // waiting for the game while the window comes and goes
    const p = spawn(exe, ['--no-sandbox', root, 'cli', 'play', PROFILE], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    p.stdout.on('data', (d) => (said += d));
    p.stderr.on('data', (d) => (said += d));
    let code = null;
    p.on('exit', (c) => (code = c));
    check('play waits with the game open', (await until(() => /is open/.test(said), 30000)) && code === null, said);
    app = await window(w);
    await app.firstWindow();
    check('the window takes its place, and it goes on waiting', (await until(() => w.owner() === 'window', 20000)) && code === null, said);
    await sleep(1500);
    check('(still there)', code === null, said);
    w.quit();
    check('until the game ends: 0', (await until(() => code !== null, 20000)) && code === 0, `${code} ${said}`);
    const through = once(w, 'profile');
    const unmarked = (x) => x.replace(/^ {2}[> ]/gm, '   ');
    check('a command with the window open is asked to it', through.code === 0 && unmarked(through.out) === unmarked(list.out) && w.owner() === 'window', through.out + through.err);
    const marks = through.out.split('\n').filter((l) => /^ {2}>/.test(l));
    check('the one played is the one from then on', !/^ {2}>/m.test(list.out) && marks.length === 1 && marks[0].includes(PROFILE), through.out);
    await app.close();
    app = null;
    const quick = once(w, 'play', PROFILE, '--no-wait');
    check('--no-wait: ends with the game open', quick.code === 0 && w.starts().length === 2, quick.err);
  } catch (e) {
    check('to its end', false, e.stack);
  } finally {
    if (app) await app.close().catch(() => {});
    w.quit();
    await sleep(400);
    fs.rmSync(w.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// what a game leaves, and the terminal given back as it was
async function kept() {
  const w = await world('es');
  let app = null;
  try {
    const p = spawn(exe, ['--no-sandbox', root, 'cli', 'play', PROFILE], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    p.stdout.on('data', (d) => (said += d));
    p.stderr.on('data', (d) => (said += d));
    const code = new Promise((r) => p.on('exit', r));
    check('a game with a world', await until(() => /está abierto/.test(said), 30000), said);
    w.quit();
    check('play ends with it: 0', (await code) === 0, said);
    const files = fs.readdirSync(path.join(w.data, 'havihub-worlds'), { recursive: true }).map(String);
    const points = files.filter((f) => f.endsWith('points.json'));
    check("…once the world's restore point is kept, whole", points.length === 1 && JSON.parse(read(path.join(w.data, 'havihub-worlds', points[0]))).points.length === 1 && !files.some((f) => f.endsWith('.part')), files.join(' '));

    // the window opens in the middle of a question
    fs.writeFileSync(w.jar, 'changed by someone');
    const tty = spawn('script', ['-qec', `stty cols 90 rows 30; '${exe}' --no-sandbox '${root}' cli play '${PROFILE}'; echo "code $?"; stty -a`, '/dev/null'], { env: w.env, stdio: ['pipe', 'pipe', 'inherit'] });
    let seen = '';
    tty.stdout.on('data', (d) => (seen += d));
    const gone = new Promise((r) => tty.on('exit', r));
    const questions = () => seen.split('No jugar').length - 1;
    check('a question', await until(() => questions() === 1), seen);
    app = await window(w);
    check('the window opens: asked again', await until(() => questions() === 2, 30000), seen);
    tty.stdin.write('\r');
    await gone;
    check('answered, and the keyboard is as it was', /code 1/.test(seen) && /\sisig\s/.test(seen) && /\sicanon\s/.test(seen) && /\secho\s/.test(seen), seen);
  } catch (e) {
    check('to its end (kept)', false, e.stack);
  } finally {
    if (app) await app.close().catch(() => {});
    w.quit();
    await sleep(400);
    fs.rmSync(w.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// a game an earlier terminal left open, and then one that is still closing
async function closing() {
  const w = await world('es');
  let t = null;
  try {
    w.slow(true);
    const first = spawn(exe, ['--no-sandbox', root, 'cli', 'play', PROFILE, '--no-wait'], { env: w.env, stdio: 'ignore' });
    check('a game left open by a terminal that ended', (await new Promise((r) => first.on('exit', r))) === 0 && w.starts().length === 1);
    t = terminal(w);
    await t.see('another terminal', /\[26\.2\] Vanilla >$/);
    t.type('play\r');
    await t.see('the game is open: said', /Vanilla ya está abierto/);
    t.type('/exit\r');
    await t.code;
    w.quit();
    await sleep(700);
    t = terminal(w);
    await t.see('and another, with the game closing', /\[26\.2\] Vanilla >$/);
    t.type('play\r');
    await t.see('it says it waits for it', /Esperando a que se cierre la partida anterior/);
    await sleep(700);
    check('and starts nothing meanwhile', w.starts().length === 1, w.starts().join('\n'));
    w.slow(false);
    await t.see('closed: the new one opens', /✔ Partida anterior cerrada[\s\S]*Vanilla está abierto/, 30000);
    check('started once', w.starts().length === 2, w.starts().join('\n'));
    // the same, in the terminal that opened it
    w.slow(true);
    t.mark();
    w.quit();
    await sleep(700);
    t.type('play\r');
    await t.see('closing, in the same terminal: waited for too', /Esperando a que se cierre la partida anterior/);
    w.slow(false);
    check('and opened again', await until(() => w.starts().length === 3, 20000), w.starts().join('\n'));
    await t.see('to its window', /Partida anterior cerrada[\s\S]*Vanilla está abierto/, 20000);
  } catch (e) {
    check('to its end (closing)', false, e.stack);
  } finally {
    if (t) t.child.kill('SIGKILL');
    w.slow(false);
    w.quit();
    await sleep(400);
    fs.rmSync(w.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// a game that never ends after it was quit: closed, by a terminal that stays
// and by one that is left right away. One being played is left alone
async function stuck() {
  const w = await world('es');
  let t = null;
  try {
    w.slow(true);
    t = terminal(w);
    await t.see('a terminal, for a game that gets stuck', /Vanilla >$|>$/);
    t.type(`play ${PROFILE}\r`);
    // (a keyring that doesn't answer is waited for 30 s: src/cli/keyring.js)
    await t.see('its game', /Vanilla está abierto/, 60000);
    w.quit();
    // (a minute with nothing new in its log, prism/hunggames.js: sooner, it could be saving a world)
    await t.see('stuck on exit: closed in the end, and told', /se quedó pegado al salir, así que lo cerré/, 110000);
    check('it is gone', await until(() => !w.open(), 5000));
    t.type('play\r');
    check('another one', await until(() => t.text().split('Vanilla está abierto').length === 3, 30000), t.text()); // (not the first one's)
    w.quit();
    check('quit', await until(w.said, 5000));
    t.type('/exit\r');
    await t.see('left right after: it says what it waits for', /Esperando a que el juego termine de cerrarse/);
    check('and it leaves with code 0', (await t.code) === 0);
    check('closed before leaving, and told', t.text().split('se quedó pegado al salir').length === 3, t.text());
    check('with nothing left open', !w.open());
    t = terminal(w);
    await t.see('a third terminal', /Vanilla >$/);
    t.type('play\r');
    await t.see('and a game being played', /Vanilla está abierto/, 30000);
    t.type('/exit\r');
    check('it leaves at once', (await t.code) === 0 && !/Esperando a que el juego/.test(t.text()), t.text());
    await sleep(6000);
    check('and the game goes on', w.open());
  } catch (e) {
    check('to its end (stuck)', false, e.stack);
  } finally {
    if (t) t.child.kill('SIGKILL');
    w.slow(false);
    w.quit();
    await sleep(400);
    fs.rmSync(w.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// (each in a folder of its own)
await Promise.all([typed(), single(), kept(), closing(), stuck()]);
process.exit(failed ? 1 : 0);
