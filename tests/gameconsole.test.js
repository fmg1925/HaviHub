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
  await fsp.writeFile(path.join(root, 'instance.cfg'), '[General]\nname=Mi pack\nOverrideMemory=true\nMaxMemAlloc=6144\nMinMemAlloc=512\nOverrideJavaArgs=true\nJvmArgs=-XX:+UseG1GC\n');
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
    const head = fs.readFileSync(file, 'utf8');
    assert.match(head, /\[Havi Hub\/INFO\]: Havi Hub 1\.2\.3 · motor 12\.0\.0/);
    assert.match(head, /Perfil: Mi pack \(pack\)/);
    assert.match(head, /Minecraft 1\.21\.1 · Fabric 0\.16\.9/);
    assert.match(head, /Memoria: mín\. 512 MB · máx\. 6144 MB/);
    assert.match(head, /Argumentos de Java: -XX:\+UseG1GC/);
    assert.match(head, /Entrar al servidor: play\.example\.net/);
    assert.match(head, /Mods \(1, 1 desactivados\):\n.*  sodium\.jar/);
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

test('a start that failed says so', async () => {
  const { base, game, gc } = await fixture();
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
