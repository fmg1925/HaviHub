// Games left open after the player quit them (prism/hunggames.js): only
// those are closed, never a game being played
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { closeHungGames, profileOf, gamesIn, gameOpenIn, windowsEngineOn, forTests } = require('../src/main/prism/hunggames');

test("a game's profile, from its Java's command line", () => {
  const lin = '/home/ana/.config/havihub/launcher/instances';
  assert.equal(profileOf(`-Djava.library.path=${lin}/Hypixel Skyblock - Vulkan/natives`, lin, path.posix), 'Hypixel Skyblock - Vulkan');
  assert.equal(profileOf(`-Djava.library.path=/elsewhere/Foo/natives`, lin, path.posix), null);
  assert.equal(profileOf(`-Djava.library.path=${lin}/../x/natives`, lin, path.posix), null);
  assert.equal(profileOf('-Xmx2G -cp a.jar', lin, path.posix), null);
  const win = 'C:\\Users\\Ana\\AppData\\Roaming\\havihub\\launcher\\instances';
  const cmd = `"C:\\java\\bin\\javaw.exe" -Xmx4G "-Djava.library.path=${win}\\Fabric 26.3 (2)\\natives" -cp x.jar`;
  assert.equal(profileOf(cmd, win, path.win32), 'Fabric 26.3 (2)');
  assert.equal(profileOf(`javaw.exe -Djava.library.path=${win}\\Vanilla\\natives -cp x.jar`, win, path.win32), 'Vanilla');
});

test('only a game that quit, went quiet and is idle is closed', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hunggames-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const now = new Date(2026, 11, 15, 1, 30).getTime();
  const KICK = '[01:00:00] [Render thread/WARN]: Client disconnected with reason: bye\n';
  const started = now - 60 * 60 * 1000;
  // id → [log text, minutes since the log last changed, CPU ms used in 2 s]
  const cases = {
    hung: ['[Render thread/INFO]: Stopping!\nSaved waypoints\n', 30, 80],
    playing: ['[Render thread/INFO]: Loaded 12 advancements\n', 30, 80],
    saving: ['[Render thread/INFO]: Stopping!\nSaving chunks\n', 30, 2400],
    'just quit': ['[Render thread/INFO]: Stopping!\n', 0.1, 10],
    'old log': ['[Render thread/INFO]: Stopping!\n', 120, 10],
    'said in the chat': ['[12:00:00] [Render thread/INFO]: [System] [CHAT] <x> Stopping!\n[12:00:01] [Render thread/INFO]: <x> Stopping!\n[12:00:02] [Render thread/INFO]: Disconnected: full\nStopping!\n', 30, 10],
    // a server closed the connection with a reason of several lines, made to look like the game's
    kicked: [`${KICK}[01:00:00] [Render thread/INFO]: Stopping!\n`, 30, 10],
    'kicked, with a time to come': [`${KICK}[01:02:00] [Render thread/INFO]: Stopping!\n`, 30, 10],
    'kicked, then in a world': [`${KICK}[01:00:05] [Render thread/INFO]: Stopping!\n[01:00:30] [Server thread/INFO]: Starting integrated minecraft server version x\n`, 29.5, 10],
    'kicked, then in another server': [`${KICK}[01:00:05] [Render thread/INFO]: Stopping!\n[01:00:30] [Render thread/INFO]: Connecting to a.example, 25565\n`, 29.5, 10],
    'kicked, then quit': [`${KICK}[01:00:30] [Render thread/INFO]: Stopping!\n[01:00:31] [Render thread/INFO]: Saved\n`, 29.4, 10],
    skipped: ['[Render thread/INFO]: Stopping!\n', 30, 10],
  };
  const games = Object.keys(cases).map((id, i) => ({ id, pid: 100 + i, started }));
  for (const [id, [text, mins]] of Object.entries(cases)) {
    const logs = path.join(root, id, 'minecraft', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'latest.log'), text);
    const at = new Date(now - mins * 60 * 1000);
    fs.utimesSync(path.join(logs, 'latest.log'), at, at);
  }
  const used = new Map();
  const killed = [];
  const sys = {
    games: async () => games,
    cpu: async (pid) => {
      const g = games.find((x) => x.pid === pid);
      const n = (used.get(pid) || 0) + 1;
      used.set(pid, n);
      return n === 1 ? 1000 : 1000 + cases[g.id][2];
    },
    disk: async () => null, // (not known: Windows)
    kill: (pid) => killed.push(pid),
    wait: async () => {},
    now: () => now,
  };
  const closed = await closeHungGames({ instancesDir: root, gameDir: (id) => path.join(root, id, 'minecraft'), skip: (id) => id === 'skipped', sys });
  assert.deepEqual(closed.map((c) => c.id), ['hung', 'kicked, then quit']);
  assert.deepEqual(killed, closed.map((c) => c.pid));
  // when another profile is started, the wait is shorter, still not nothing
  used.clear();
  const soon = await closeHungGames({ instancesDir: root, gameDir: (id) => path.join(root, id, 'minecraft'), grace: 20 * 1000, sys: { ...sys, games: async () => games.filter((g) => g.id === 'just quit') } });
  assert.deepEqual(soon, []);
  // a game that ended between looking and closing is left alone
  const gone = await closeHungGames({ instancesDir: root, gameDir: (id) => path.join(root, id, 'minecraft'), sys: { ...sys, games: async () => [games[0]], cpu: async () => null } });
  assert.deepEqual(gone, []);
});

// where it can be seen that nothing is being written, there is no need to
// wait that long
test('a game that quit and writes nothing is closed in seconds; one still saving is not', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hunggames-quick-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const logs = path.join(root, 'a', 'minecraft', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const log = path.join(logs, 'latest.log');
  const now = Date.parse('2026-12-15T01:30:00Z');
  // quiet: seconds since the last line; disk: what was written, at each look
  const look = async ({ text = '[Render thread/INFO]: Stopping!\n', quiet = 4, disk = ['7', '7'], cpu = 10 }) => {
    fs.writeFileSync(log, text);
    fs.utimesSync(log, new Date(now - quiet * 1000), new Date(now - quiet * 1000));
    const killed = [];
    let looks = 0;
    let used = 0;
    const sys = {
      games: async () => [{ id: 'a', pid: 5, started: now - 3600000 }],
      cpu: async () => (used += cpu),
      disk: async () => disk[looks++],
      kill: (pid) => killed.push(pid),
      wait: async () => {},
      now: () => now,
    };
    await closeHungGames({ instancesDir: root, gameDir: (id) => path.join(root, id, 'minecraft'), sys });
    return killed.length === 1;
  };
  assert.equal(await look({}), true);
  assert.equal(await look({ text: '[Render thread/INFO]: Loaded 12 advancements\n' }), false, 'being played');
  assert.equal(await look({ quiet: 1 }), false, 'it has just quit');
  assert.equal(await look({ disk: ['7', '9'] }), false, 'it is writing');
  assert.equal(await look({ disk: [null, null] }), false, 'not known, or waiting for the disk');
  assert.equal(await look({ disk: ['7', null] }), false);
  assert.equal(await look({ cpu: 2400 }), false, 'busy');
  // (after a minute what it writes doesn't matter: a mod may write for ever)
  assert.equal(await look({ quiet: 90, disk: ['7', '9'] }), true);
});

test('what a process has written to the disk so far', { skip: process.platform !== 'linux' }, (t) => {
  const { linuxDisk } = require('../src/main/prism/hunggames').forTests;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunggames-disk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const before = linuxDisk(process.pid);
  assert.equal(typeof before, 'string');
  fs.writeFileSync(path.join(dir, 'x'), 'saved');
  assert.notEqual(linuxDisk(process.pid), before);
  assert.equal(linuxDisk(2 ** 30), null);
});

// the game folder is the game's: a log that is a link to another file isn't
// read (nor counts as the game's)
test("a log that is a link isn't followed", { skip: process.platform === 'win32' }, async (t) => {
  const { quitAt } = require('../src/main/prism/hunggames').forTests;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hunggames-link-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'logs'));
  const elsewhere = path.join(root, 'elsewhere.log');
  fs.writeFileSync(elsewhere, '[Render thread/INFO]: Stopping!\n');
  fs.symlinkSync(elsewhere, path.join(root, 'logs', 'latest.log'));
  assert.equal(await quitAt(root, 0), null);
  fs.rmSync(path.join(root, 'logs', 'latest.log'));
  fs.writeFileSync(path.join(root, 'logs', 'latest.log'), '[Render thread/INFO]: Stopping!\n');
  assert.equal(typeof (await quitAt(root, 0)), 'number');
});

// Windows PowerShell, as it answers there: in the console's code page (850 in
// Spanish), unless the script asks for UTF-8 before anything else
const cp850 = (s) => Buffer.from([...s].map((c) => ({ é: 0x82, ñ: 0xa4 })[c] ?? (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63)));
const powershell = (text) => (exe, args, opts, done) => {
  assert.match(exe, /\\powershell\.exe$/);
  done(null, String(/^try \{ \[Console\]::OutputEncoding = New-Object Text\.UTF8Encoding/.test(args.at(-1)) ? Buffer.from(text) : cp850(text)));
};

test('Windows, with accents in the person\'s name and in the profile\'s: its open game and its engine are found', async () => {
  const dir = 'C:\\Users\\José\\AppData\\Roaming\\havihub\\launcher';
  const run = powershell(`4242|2026-12-20T10:00:00.0000000Z|1200|"C:\\java\\bin\\javaw.exe" -Xmx4G "-Djava.library.path=${dir}\\instances\\Año nuevo\\natives" -cp x.jar\r\n`);
  assert.deepEqual(await forTests.windowsGames(`${dir}\\instances`, { run, javas: async () => 1 }), [{ pid: 4242, id: 'Año nuevo', started: Date.parse('2026-12-20T10:00:00Z') }]);
  const engine = `"C:\\x\\prismlauncher.exe" --dir ${dir} --launch "Año nuevo"\r\n`;
  assert.equal(await windowsEngineOn(dir, { run: powershell(engine) }), true);
  assert.equal(await windowsEngineOn('D:\\otra', { run: powershell(engine) }), false);
  assert.equal(await windowsEngineOn(dir, { run: (exe, args, opts, done) => done(new Error('blocked')) }), null);
});

// the real thing, on each system: a program called java with those arguments
test("a game open in a folder with accents is found among the system's programs", { skip: !['win32', 'linux'].includes(process.platform) }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hunggames-ñ-'));
  const java = path.join(root, process.platform === 'win32' ? 'java.exe' : 'java');
  if (process.platform === 'win32') fs.copyFileSync(process.execPath, java);
  else fs.symlinkSync(process.execPath, java);
  const instances = path.join(root, 'José', 'instances');
  const child = spawn(java, ['-e', 'setInterval(() => {}, 1e6)', '--', `-Djava.library.path=${path.join(instances, 'Año nuevo', 'natives')}`], { stdio: 'ignore' });
  t.after(async () => {
    const over = new Promise((r) => child.once('exit', r));
    child.kill('SIGKILL');
    await over;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual((await gamesIn(instances)).map((g) => [g.id, g.pid]), [['Año nuevo', child.pid]]);
});

test('a command line names a folder, and not another that starts the same', () => {
  const { namesFolder } = require('../src/main/prism/hunggames').forTests;
  const names = (text, dir) => namesFolder(text, [dir], path.posix);
  assert.ok(names('java -Djava.library.path=/d/instances/Vida/natives -cp x', '/d/instances/Vida'));
  assert.ok(names('java --gameDir /home/ana/curseforge/Mi pack --assetsDir /a', '/home/ana/curseforge/Mi pack'));
  assert.ok(!names('java -Djava.library.path=/d/instances/Vida 2/natives', '/d/instances/Vida'));
  assert.ok(!names('java --gameDir /home/ana/Vida 2', '/home/ana/Vida'));
  const win = (text, dir) => namesFolder(text, [dir], path.win32);
  assert.ok(win('"javaw.exe" --gameDir "C:\\Users\\Ana\\curseforge\\Instances\\Pack" --x', 'C:\\Users\\Ana\\curseforge\\Instances\\Pack'));
  assert.ok(win('javaw.exe -Djava.library.path=D:/Juegos/instances/vida/natives', 'D:\\Juegos\\instances\\Vida'));
  assert.ok(!win('javaw.exe --gameDir C:\\Juegos\\Pack2', 'C:\\Juegos\\Pack'));
});

// a stand-in for a game another launcher opened: a program called java
test('a profile being played from another launcher counts as open', { skip: process.platform !== 'linux' }, async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hunggames-open-')));
  const bin = path.join(root, 'java');
  fs.symlinkSync(process.execPath, bin);
  const [byArgs, byFolder, closed] = ['Vida', 'Sync', 'Vida 2'].map((n) => path.join(root, 'instances', n));
  for (const d of [byArgs, byFolder, closed]) fs.mkdirSync(d, { recursive: true });
  const start = (args, cwd) => spawn(bin, ['-e', 'console.log(1); setTimeout(() => {}, 60000)', '--', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  const games = [start([`-Djava.library.path=${byArgs}/natives`], root), start([], byFolder)];
  t.after(() => {
    for (const g of games) g.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  });
  await Promise.all(games.map((g) => new Promise((r) => g.stdout.once('data', r))));
  assert.equal(await gameOpenIn([byArgs]), true);
  assert.equal(await gameOpenIn([byFolder]), true);
  assert.equal(await gameOpenIn([closed]), false);
});

test('Windows: with no Java open, PowerShell is not even started; when that is not known, it is', async () => {
  let ran = 0;
  const run = (_exe, _args, _opts, done) => (ran++, done(null, ''));
  await forTests.windowsGames('C:\\x\\instances', { run, javas: async () => 0 });
  assert.equal(ran, 0);
  await forTests.windowsGames('C:\\x\\instances', { run, javas: async () => null });
  assert.equal(ran, 1);
});
