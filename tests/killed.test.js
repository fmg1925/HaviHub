// Havi Hub ended all at once (the power, the task manager) while it saves: what
// it keeps is always one of the states it had, whole, never half a file. And
// what matters is on the disk before it takes its name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const SRC = path.join(__dirname, '..', 'src', 'main');
const { AppConfig } = require('../src/main/appconfig');
const { IniFile } = require('../src/main/util/ini');
const { PlayLog } = require('../src/main/playlog');
const gamefs = require('../src/main/util/gamefs');

// what runs until it is ended: every file changed again and again, each time
// with a number, and a long text that says it too
const CHILD = `
const path = require('node:path');
const [src, dir] = process.argv.slice(1);
const { AppConfig } = require(path.join(src, 'appconfig'));
const { IniFile } = require(path.join(src, 'util/ini'));
const { PlayLog } = require(path.join(src, 'playlog'));
const gamefs = require(path.join(src, 'util/gamefs'));
(async () => {
  const config = new AppConfig(dir);
  await config.load();
  let now = 1e12;
  const log = new PlayLog({ dir, now: () => now });
  console.log('on');
  for (let n = 1; ; n++) {
    const long = String(n).padStart(8, '0').repeat(4000);
    await Promise.all([
      config.update({ lastInstance: long }),
      IniFile.edit(path.join(dir, 'instance.cfg'), (c) => (c.set('notes', long), c.set('n', String(n)))),
      gamefs.writeFile(dir, path.join(dir, 'options.txt'), 'n:' + n + '\\nlong:' + long + '\\nend:' + n + '\\n'),
      log.onRunning({ id: 'p', running: true }, {}).then(() => ((now += 120000), log.onRunning({ id: 'p', running: false }, { name: long, on: true }))),
    ]);
  }
})().catch((e) => (console.error(e), process.exit(1)));
`;
const whole = (s) => s.length === 32000 && s === s.slice(0, 8).repeat(4000);

test('ended at any moment while it saves, nothing is left half written', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-killed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let last = 0;
  for (let i = 0; i < 20; i++) {
    const child = spawn(process.execPath, ['-e', CHILD, SRC, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    const over = new Promise((r) => child.once('exit', r));
    await Promise.race([new Promise((r) => child.stdout.once('data', r)), over]);
    await new Promise((r) => setTimeout(r, 20 + ((i * 37) % 130)));
    child.kill('SIGKILL');
    await over;
    assert.equal(err, '');
    const config = new AppConfig(dir);
    await config.load();
    assert.equal(config.recovered || null, null, 'the settings needed no repair');
    const said = config.get().lastInstance;
    if (said) assert.ok(whole(said), 'the settings are whole');
    const ini = await IniFile.load(path.join(dir, 'instance.cfg'));
    if (ini.get('n')) assert.ok(whole(ini.get('notes')) && Number(ini.get('notes').slice(0, 8)) === Number(ini.get('n')), 'the profile is whole');
    const options = await fsp.readFile(path.join(dir, 'options.txt'), 'utf8').catch(() => '');
    if (options) assert.match(options, /^n:(\d+)\nlong:\d{32000}\nend:\1\n$/);
    const games = (await new PlayLog({ dir }).load()).games;
    assert.ok(games.length >= last, 'no game played is forgotten');
    last = games.length;
    for (const g of games) assert.ok(whole(g.name));
  }
  assert.ok(last > 0);
});

test('a power cut: what matters is on the disk before it takes its name', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-power-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fh = await fsp.open(path.join(dir, 'x'), 'w');
  const proto = Object.getPrototypeOf(fh);
  await fh.close();
  const sync = proto.sync;
  let synced = 0;
  proto.sync = function counted() {
    synced++;
    return sync.call(this);
  };
  t.after(() => (proto.sync = sync));
  const counts = async (what, fn) => {
    synced = 0;
    await fn();
    assert.ok(synced > 0, what);
  };
  const config = new AppConfig(dir);
  await config.load();
  await counts('the settings', () => config.update({ lastInstance: 'a' }));
  await counts('a profile', () => IniFile.edit(path.join(dir, 'instance.cfg'), (c) => c.set('a', 'b')));
  await counts("the game's options, servers and worlds", () => gamefs.writeFile(dir, path.join(dir, 'options.txt'), 'a'));
  await counts('the games played', async () => {
    let now = 1e12;
    const log = new PlayLog({ dir, now: () => now });
    await log.onRunning({ id: 'p', running: true }, {});
    now += 120000;
    await log.onRunning({ id: 'p', running: false }, { name: 'P', on: true });
  });
  // the others, by what their code asks for
  for (const [file, what] of [
    ['platforms/packupdate.js', /journal\.json'\), journal, 0, \{ durable: true \}/],
    ['prism/worldpoints.js', /JSON\.stringify\(\{ points \}, null, 1\), \{ durable: true \}/],
    ['sharedsettings.js', /storeFile\(\), store, 0, \{ durable: true \}/],
    ['app/bench.js', /cfgFile\(id\), JSON\.stringify\(\{ id, before \}\), \{ durable: true \}/],
    ['modreview.js', /JSON\.stringify\(this\.data\), \{ durable: true \}/],
  ]) assert.match(fs.readFileSync(path.join(SRC, file), 'utf8'), what, file);
});

test('a copy is on the disk before its original goes', async (t) => {
  const { onDisk } = require('../src/main/util/fsx');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-ondisk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
  for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(dir, 'a', 'b', `${i}.mca`), 'x');
  fs.writeFileSync(path.join(dir, 'a', 'solo lectura'), 'x', { mode: 0o400 });
  const fh = await fsp.open(path.join(dir, 'a', 'b', '0.mca'), 'r+');
  const proto = Object.getPrototypeOf(fh);
  await fh.close();
  const sync = proto.sync;
  t.after(() => (proto.sync = sync));
  let n = 0;
  proto.sync = async function counted() {
    n++;
    return sync.call(this);
  };
  await onDisk(path.join(dir, 'a'));
  assert.equal(n, 21);
  // a disk that fails: it is said, and the original stays
  proto.sync = async () => {
    throw Object.assign(new Error('EIO'), { code: 'EIO' });
  };
  await assert.rejects(onDisk(path.join(dir, 'a')), { code: 'EIO' });
});
