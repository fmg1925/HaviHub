const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { GameConsole, engineLineForTests } = require('../src/main/prism/gameconsole');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fixture() {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-console-'));
  const data = path.join(base, 'data');
  const root = path.join(data, 'instances', 'pack');
  const game = path.join(root, 'minecraft');
  await fsp.mkdir(path.join(game, 'logs'), { recursive: true });
  await fsp.mkdir(path.join(game, 'mods'), { recursive: true });
  await fsp.mkdir(path.join(data, 'logs'), { recursive: true });
  await fsp.writeFile(path.join(root, 'instance.cfg'), '[General]\nname=Mi pack\nOverrideMemory=true\nMaxMemAlloc=6144\nMinMemAlloc=512\nOverrideJavaArgs=true\nJvmArgs=-XX:+UseG1GC -Dmod.key=hunter2\n');
  await fsp.writeFile(path.join(data, 'prismlauncher.cfg'), '[General]\nMaxMemAlloc=4096\nJvmArgs=-Dglobal=1\n');
  await fsp.writeFile(path.join(game, 'mods', 'sodium.jar'), '');
  await fsp.writeFile(path.join(game, 'mods', 'old.jar.disabled'), '');
  // what was there before this start must not show
  await fsp.writeFile(path.join(game, 'logs', 'latest.log'), '[10:00:00] [main/INFO]: an older game\n');
  await fsp.writeFile(path.join(data, 'logs', 'PrismLauncher-0.log'), '     0.100 Critical: before the start (unknown:0)\n');
  const instances = {
    locate: async () => root,
    get: async () => ({ name: 'Mi pack', mcVersion: '1.21.1', loader: { name: 'Fabric', uid: 'net.fabricmc.fabric-loader', version: '0.16.9' } }),
  };
  const gc = new GameConsole({ instances, dir: () => path.join(base, 'consoles'), dataDir: () => data, about: () => ({ app: '1.2.3', engine: '12.0.0' }), language: () => 'es' });
  return { base, data, game, gc };
}

test('engine lines: only warnings and errors, without the source suffix', () => {
  assert.strictEqual(engineLineForTests('     1.234 Debug: noise'), null);
  assert.strictEqual(engineLineForTests('     1.234 Info: noise'), null);
  assert.match(engineLineForTests('     1.234 Warning: Java is old (unknown:0)'), /\[Motor\/WARN\]: Java is old$/);
  assert.match(engineLineForTests('    12.000 Critical: Download failed (src/net/Download.cpp:88)'), /\[Motor\/ERROR\]: Download failed$/);
});

test('a start: header, engine errors and the game log as they come, and the end', async () => {
  const { base, data, game, gc } = await fixture();
  try {
    await gc.start('pack', { server: 'play.example.net' });
    const file = await gc.fileFor('pack');
    // in Havi Hub's folder, not in the game's
    assert.ok(file.startsWith(path.join(base, 'consoles')));
    assert.ok(!fs.existsSync(path.join(game, 'logs', 'havihub-console.log')));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, 'only for this person');
    const head = fs.readFileSync(file, 'utf8');
    assert.match(head, /\[Havi Hub\/INFO\]: Havi Hub 1\.2\.3 · motor 12\.0\.0/);
    assert.match(head, /Perfil: Mi pack \(pack\)/);
    assert.match(head, /Minecraft 1\.21\.1 · Fabric 0\.16\.9/);
    assert.match(head, /Memoria: mín\. 512 MB · máx\. 6144 MB/);
    assert.match(head, /Argumentos de Java: -XX:\+UseG1GC -Dmod\.key=\{HIDDEN\}$/m, 'no value of a Java option');
    assert.match(head, /Entrar al servidor: play\.example\.net/);
    assert.match(head, /Mods \(1, 1 desactivados\):\n.* {2}sodium\.jar/);
    assert.doesNotMatch(head, /an older game|before the start/);
    // the engine fails a download, then the game makes a new latest.log
    await fsp.appendFile(path.join(data, 'logs', 'PrismLauncher-0.log'), '     2.000 Debug: noise\n     2.100 Critical: Download failed (unknown:0)\n');
    await fsp.rm(path.join(game, 'logs', 'latest.log'));
    await fsp.writeFile(path.join(game, 'logs', 'latest.log'), '[10:05:00] [main/INFO]: Loading Minecraft\n[10:05:01] [Render thread/WARN]: shader');
    await wait(1600);
    await gc.end('pack', { kind: 'closed', code: 0 });
    const all = fs.readFileSync(file, 'utf8');
    assert.match(all, /\[Motor\/ERROR\]: Download failed\n/);
    assert.doesNotMatch(all, /noise/);
    assert.match(all, /\[main\/INFO\]: Loading Minecraft\n\[10:05:01\] \[Render thread\/WARN\]: shader\n/);
    assert.match(all, /El juego se cerró \(código 0\)\.\n$/);
    assert.strictEqual(gc.sessions.size, 0);
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test("the account's token in the log of an old version isn't kept", async () => {
  const { base, game, gc } = await fixture();
  try {
    await gc.start('pack', {});
    const log = path.join(game, 'logs', 'latest.log');
    const said = (n) => `[10:05:0${n}] [Client thread/INFO]: (Session ID is token:eyJhbGciOiJub25lIn0.aW52ZW50ZWQ.c2ln${n}:069a79f444e94726a5befca90e38aaf5)`;
    await fsp.rm(log);
    // (the last line without its end: it goes in when the game closes)
    await fsp.writeFile(log, `${said(1)}\n${said(2)}`);
    await wait(1000);
    await gc.end('pack', { kind: 'closed', code: 0 });
    const all = fs.readFileSync(await gc.fileFor('pack'), 'utf8');
    assert.strictEqual(all.split('(Session ID is token:{MINECRAFT_ACCESS_TOKEN}:{MINECRAFT_UUID})').length, 3);
    assert.doesNotMatch(all, /eyJ|069a79f4/);
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test('a start that failed says so', async () => {
  const { base, gc } = await fixture();
  try {
    await gc.start('pack', {});
    await gc.end('pack', { kind: 'crash', file: 'crash-reports/crash-1.txt' });
    const all = fs.readFileSync(await gc.fileFor('pack'), 'utf8');
    assert.match(all, /\[Havi Hub\/ERROR\]: El juego se cerró por un error\. Detalles en: crash-reports\/crash-1\.txt/);
    // one that never ran: why (the engine's Java check), then that it failed
    await gc.start('pack', {});
    await gc.end('pack', { kind: 'failed', code: 1, why: { kind: 'incompatible', java: '/usr/lib/jvm/java-17/bin/java', have: 17, accepted: [8] } });
    let text = fs.readFileSync(await gc.fileFor('pack'), 'utf8');
    assert.match(text, /\[Havi Hub\/ERROR\]: El motor no aceptó Java 17 \(\/usr\/lib\/jvm\/java-17\/bin\/java\): esta versión solo se inicia con Java 8\./);
    assert.match(text, /\[Havi Hub\/ERROR\]: El juego no llegó a iniciar\.$/m);
    // nobody knows why: it says so, and that latest.log is an old one
    await gc.start('pack', {});
    await gc.end('pack', { kind: 'failed', code: 1, why: null });
    text = fs.readFileSync(await gc.fileFor('pack'), 'utf8');
    assert.match(text, /no dijo por qué\. El juego no llegó a correr: el latest\.log/);
    // an error from before the engine ran (a Java download that failed) is shown as it is
    await gc.start('pack', {});
    await gc.end('pack', { kind: 'failed', error: 'No se pudo descargar Java 8.' });
    assert.match(fs.readFileSync(await gc.fileFor('pack'), 'utf8'), /\[Havi Hub\/ERROR\]: No se pudo descargar Java 8\./);
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test('a console has a limit: its start and its last lines stay', async () => {
  const { base, game, gc } = await fixture();
  try {
    gc.limit = { max: 64 * 1024, start: 8 * 1024, last: 32 * 1024 };
    await gc.start('pack', {});
    const file = await gc.fileFor('pack');
    const s = gc.sessions.get('pack');
    clearInterval(s.timer); // (looked at by hand)
    const latest = path.join(game, 'logs', 'latest.log');
    let n = 0;
    for (let round = 0; round < 12; round++) {
      let text = '';
      for (let i = 0; i < 400; i++) text += `[10:00:00] [main/INFO]: línea ${++n}.\n`;
      await fsp.appendFile(latest, text);
      await gc.poll(s);
      assert.ok(fs.statSync(file).size <= gc.limit.max, `round ${round}`);
    }
    await gc.end('pack', { kind: 'closed', code: 0 });
    const all = fs.readFileSync(file, 'utf8');
    assert.match(all, /^\[[\d:]+\] \[Havi Hub\/INFO\]: Havi Hub 1\.2\.3/, 'how it was started');
    assert.match(all, /Perfil: Mi pack/);
    assert.strictEqual(all.split('Aquí faltan líneas').length, 2, 'said once, though it was done several times');
    // whole lines on both sides, and none missing after the cut
    const tail = all.slice(all.indexOf('Aquí faltan líneas')).split('\n').slice(1, -2);
    const nums = tail.map((l) => Number(/^\[10:00:00\] \[main\/INFO\]: línea (\d+)\.$/.exec(l)[1]));
    assert.deepStrictEqual(nums, nums.map((_, i) => nums[0] + i));
    assert.strictEqual(nums.at(-1), n);
    assert.match(all, /El juego se cerró \(código 0\)\.\n$/);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(!fs.existsSync(`${file}.tmp`));
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test('the game can not make it write or read elsewhere through links', { skip: process.platform === 'win32' }, async () => {
  const { base, game, gc } = await fixture();
  try {
    // a mod leaves links where the console used to be and as its log
    const victim = path.join(base, 'bashrc');
    const secret = path.join(base, 'id_ed25519');
    await fsp.writeFile(victim, '# bashrc\n');
    await fsp.writeFile(secret, 'PRIVATE KEY\n');
    await fsp.symlink(victim, path.join(game, 'logs', 'havihub-console.log'));
    await gc.start('pack', {});
    await fsp.rm(path.join(game, 'logs', 'latest.log'));
    await fsp.symlink(secret, path.join(game, 'logs', 'latest.log'));
    await wait(1000);
    await gc.end('pack', { kind: 'closed', code: 0 });
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), '# bashrc\n');
    assert.doesNotMatch(fs.readFileSync(await gc.fileFor('pack'), 'utf8'), /PRIVATE KEY/);
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test('Havi Hub opened again with the game open: its log goes on from where it was left', async () => {
  const { GameState } = require('../src/main/gamestate');
  const { base, data, game, gc } = await fixture();
  const log = path.join(game, 'logs', 'latest.log');
  const opened = (state) => new GameConsole({ instances: gc.instances, dir: gc.dir, dataDir: () => data, language: () => 'es', onGameLines: (id, l) => state.lines(id, l), where: { get: (id) => state.get(id), set: (id, w) => state.set(id, w) } });
  try {
    const before = opened(new GameState());
    const started = Date.now();
    await before.start('pack', {});
    await fsp.rm(log);
    await fsp.writeFile(log, '[23:50:00] [main/INFO]: Loading Minecraft\n[23:51:00] [Render thread/INFO]: Connecting to mc.hypixel.net, 25565\n');
    await wait(1000);
    // Havi Hub closes, and the game goes on; its log starts again at midnight
    for (const s of before.sessions.values()) clearInterval(s.timer);
    await fsp.rename(log, path.join(game, 'logs', 'old.log'));
    await fsp.writeFile(log, '[00:00:01] [Render thread/INFO]: a new day\n');
    const seen = [];
    const state = new GameState((id, w) => seen.push(w));
    const after = opened(state);
    await after.resume('pack', started);
    assert.deepStrictEqual(state.get('pack').server, { host: 'mc.hypixel.net', port: 25565 });
    await wait(1000);
    assert.strictEqual(state.get('pack').server.host, 'mc.hypixel.net');
    await fsp.appendFile(log, '[00:01:00] [Render thread/WARN]: Client disconnected with reason: bye\n');
    await wait(1000);
    assert.strictEqual(state.get('pack').server, null);
    await after.end('pack', { kind: 'closed', code: 0 });
    const all = fs.readFileSync(await after.fileFor('pack'), 'utf8');
    for (const once of ['Loading Minecraft', 'Connecting to mc', 'a new day']) assert.strictEqual(all.split(once).length, 2, once);
    // another game's note (or none): its log from the start
    await fsp.writeFile((await after.fileFor('pack')).replace(/\.log$/, '.json'), JSON.stringify({ at: 1, offset: 9999, head: 'x', where: { server: { host: 'old.example.net', port: 1 } } }));
    await fsp.appendFile(log, '[00:02:00] [Render thread/INFO]: Connecting to my_server.example.net, 25570\n');
    const third = new GameState();
    const again = opened(third);
    await again.resume('pack', Date.now() - 1000);
    await wait(1000);
    assert.deepStrictEqual(third.get('pack').server, { host: 'my_server.example.net', port: 25570 });
    await again.end('pack', { kind: 'closed', code: 0 });
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test("the engine's log out of reach doesn't hide what the game says", async () => {
  const { base, game, gc } = await fixture();
  const got = [];
  gc.onGameLines = (id, l) => got.push(...l);
  try {
    await gc.start('pack', {});
    gc.sessions.get('pack').engine.file = game; // a folder: it can't be read
    await fsp.appendFile(path.join(game, 'logs', 'latest.log'), '[10:00:01] [Render thread/INFO]: Connecting to a.b, 25565\n');
    await wait(1000);
    assert.deepStrictEqual(got, ['[10:00:01] [Render thread/INFO]: Connecting to a.b, 25565']);
    await gc.end('pack', { kind: 'closed', code: 0 });
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test('a line with no end in the log is not kept whole, and the next one arrives', async () => {
  const { base, game, gc } = await fixture();
  try {
    const log = path.join(game, 'logs', 'latest.log');
    const src = await gc.mark(log, game);
    const seen = [];
    const read = async () => {
      for (;;) {
        const at = src.offset;
        for (const l of await gc.fresh(src)) seen.push(l);
        assert.ok(src.rest.length <= 64 * 1024, `${src.rest.length} kept`);
        if (src.offset === at) return;
      }
    };
    const mb = Buffer.alloc(1024 * 1024, 'x');
    for (let i = 0; i < 12; i++) {
      fs.appendFileSync(log, mb);
      await read();
    }
    fs.appendFileSync(log, 'end\n[10:00:01] [main/INFO]: the next one\nhalf');
    await read();
    assert.deepEqual(seen.map((l) => l.length > 1000 ? l.length : l), [64 * 1024, '[10:00:01] [main/INFO]: the next one']);
    fs.appendFileSync(log, ' a line\n');
    await read();
    assert.equal(seen.at(-1), 'half a line');
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
});

test("a profile's log followed twice at once is read once, and not after it is left", async () => {
  const { Logs } = require('../src/main/prism/logs');
  const { base, game } = await fixture();
  const said = [];
  const logs = new Logs({ locate: async () => path.dirname(game) }, (channel, p) => said.push(p.text));
  try {
    const log = path.join(game, 'logs', 'latest.log');
    await Promise.all([logs.watch('pack', 'logs/latest.log'), logs.watch('pack', 'logs/latest.log')]);
    fs.appendFileSync(log, 'one\n');
    await wait(2500);
    assert.deepEqual(said, ['one\n']);
    // left while it was still opening the file
    const opening = logs.watch('pack', 'logs/latest.log');
    logs.unwatch('pack');
    await opening;
    assert.equal(logs.watchers.size, 0);
    fs.appendFileSync(log, 'two\n');
    await wait(1500);
    assert.deepEqual(said, ['one\n']);
  } finally {
    logs.unwatch('pack');
    await fsp.rm(base, { recursive: true, force: true });
  }
});
