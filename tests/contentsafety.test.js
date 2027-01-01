// A profile's mods, packs and the small lists about them: what can't go to the
// trash stays, a rename never replaces another file, a damaged list is kept,
// and two changes at once are both saved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { Content, readLocks } = require('../src/main/prism/content');
const { Screenshots } = require('../src/main/prism/logs');
const folders = require('../src/main/prism/folders');
const deps = require('../src/main/prism/deps');
const shared = require('../src/main/prism/sharedpacks');

const WIN = process.platform === 'win32';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-content-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const inst = path.join(dir, 'instances', 'A');
  const game = path.join(inst, 'minecraft');
  fs.mkdirSync(path.join(game, 'mods', '.index'), { recursive: true });
  fs.writeFileSync(path.join(inst, 'instance.cfg'), '[General]\n');
  const instances = { locate: async () => inst, get: async () => ({}) };
  return { dir, inst, game, mods: path.join(game, 'mods'), content: new Content(instances, path.join(dir, 'cache')), instances };
}
const noTrash = async () => {
  throw new Error('no trash here');
};

test('what cannot go to the trash is not deleted, until the person says so', async (t) => {
  const s = setup(t);
  const jar = path.join(s.mods, 'a.jar');
  fs.writeFileSync(jar, 'x');
  const meta = path.join(s.mods, '.index', 'a.pw.toml');
  fs.writeFileSync(meta, 'filename = "a.jar"\nname = "A"\n');
  await assert.rejects(s.content.remove('A', 'mods', 'a.jar', {}, noTrash), { code: 'NO_TRASH' });
  assert.ok(fs.existsSync(jar) && fs.existsSync(meta));
  await s.content.remove('A', 'mods', 'a.jar', { forever: true }, noTrash);
  assert.ok(!fs.existsSync(jar) && !fs.existsSync(meta));
  // one that is already gone is not a trash that fails
  await s.content.remove('A', 'mods', 'a.jar', {}, noTrash);

  const shots = path.join(s.game, 'screenshots');
  fs.mkdirSync(shots);
  fs.writeFileSync(path.join(shots, 's.png'), 'x');
  const sc = new Screenshots(s.instances);
  await assert.rejects(sc.remove('A', 's.png', noTrash), { code: 'NO_TRASH' });
  assert.ok(fs.existsSync(path.join(shots, 's.png')));
  await sc.remove('A', 's.png', noTrash, { forever: true });
  assert.deepEqual(fs.readdirSync(shots), []);
});

test('a shared pack the trash does not take stays shared where it is', async (t) => {
  const s = setup(t);
  const all = ['A', 'B', 'C'].map((id) => ({ id, gameDir: path.join(s.dir, id) }));
  for (const i of all) fs.mkdirSync(path.join(i.gameDir, 'resourcepacks'), { recursive: true });
  const at = (id) => path.join(s.dir, id, 'resourcepacks', 'p.zip');
  fs.writeFileSync(at('A'), 'pack');
  const p = await shared.share(s.dir, { kind: 'resourcepacks', from: 'A', gameDir: all[0].gameDir, fileName: 'p.zip' }, all);
  const some = (f) => (f === at('B') ? fsp.rm(f) : noTrash());
  await assert.rejects(shared.unshare(s.dir, p.id, all, some, 'A'), { code: 'NO_TRASH' });
  assert.deepEqual([fs.existsSync(at('B')), fs.existsSync(at('C'))], [false, true]);
  await shared.sync(s.dir, all[1]);
  assert.ok(!fs.existsSync(at('B')), 'it does not come back');
  assert.deepEqual(await shared.unshare(s.dir, p.id, all, noTrash, 'A', { forever: true }), { removed: 1 });
  assert.deepEqual([fs.existsSync(at('A')), fs.existsSync(at('C'))], [true, false]);
  // a list that can't be read now is not an empty one
  const file = path.join(s.dir, 'havihub-shared', 'shared.json');
  const real = fsp.readFile;
  const m = t.mock.method(fsp, 'readFile', (f, ...a) => (f === file ? Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })) : real(f, ...a)));
  await assert.rejects(shared.forget(s.dir, 'A', 'resourcepacks', ['p.zip']), { code: 'EIO' });
  m.mock.restore();
});

test('turning a mod on or off never replaces another file', async (t) => {
  const s = setup(t);
  const [on, off] = [path.join(s.mods, 'm.jar'), path.join(s.mods, 'm.jar.disabled')];
  fs.writeFileSync(on, 'new');
  fs.writeFileSync(off, 'old');
  await assert.rejects(s.content.setEnabled('A', 'mods', 'm.jar', false), /Ya hay otro archivo/);
  await assert.rejects(s.content.setEnabled('A', 'mods', 'm.jar.disabled', true), /Ya hay otro archivo/);
  assert.deepEqual([fs.readFileSync(on, 'utf8'), fs.readFileSync(off, 'utf8')], ['new', 'old']);
  fs.writeFileSync(off, 'new');
  await s.content.setEnabled('A', 'mods', 'm.jar', false);
  assert.deepEqual([fs.existsSync(on), fs.existsSync(off)], [false, true]);
  await s.content.setEnabled('A', 'mods', 'm.jar.disabled', true);
  assert.deepEqual([fs.existsSync(on), fs.existsSync(off)], [true, false]);
});

test('folders, what came with a mod and what is locked: changes at once all stay', async (t) => {
  const s = setup(t);
  await Promise.all(Array.from({ length: 15 }, (_, i) => folders.create(s.game, 'mods', `f${i}`)));
  assert.equal((await folders.read(s.game)).folders.length, 15);
  await Promise.all(Array.from({ length: 15 }, (_, i) => deps.markAuto(s.game, `modrinth:${i}`, { name: 'x', forName: 'y' })));
  assert.equal(Object.keys((await deps.readAuto(s.game)).mods).length, 15);
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(s.mods, `${i}.jar`), 'x');
  await Promise.all(Array.from({ length: 10 }, (_, i) => s.content.setLocked('A', 'mods', `${i}.jar`, true)));
  assert.equal((await readLocks(path.join(s.mods, '.index'))).size, 10);
});

test('a damaged list is kept next to it before another is written, wherever links lead', async (t) => {
  const s = setup(t);
  const dir = path.join(s.game, '.havihub');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'folders.json');
  fs.writeFileSync(file, '{"folders": [');
  const outside = path.join(s.dir, 'outside.txt');
  fs.writeFileSync(outside, 'mine');
  if (!WIN) for (const n of ['folders.json.damaged', 'folders.json.tmp']) fs.symlinkSync(outside, path.join(dir, n));
  await folders.create(s.game, 'mods', 'one');
  assert.equal(fs.readFileSync(`${file}.damaged`, 'utf8'), '{"folders": [');
  assert.equal((await folders.read(s.game)).folders.length, 1);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'mine');

  // (a list some other program wrote with something else in it)
  fs.writeFileSync(path.join(dir, 'autodeps.json'), JSON.stringify({ mods: { 'file:a.jar': { name: 'A', for: 7 } } }));
  await deps.markAuto(s.game, 'file:a.jar', { forName: 'B' });
  assert.deepEqual((await deps.readAuto(s.game)).mods['file:a.jar'].for, ['B']);

  // what is locked can't be known: said once, before anything is updated
  const locks = path.join(s.mods, '.index', 'havihub-locked.json');
  fs.writeFileSync(locks, '["a.jar"');
  await assert.rejects(s.content.checkPins('A', 'mods'), /fijado en su versión/);
  assert.ok(fs.existsSync(`${locks}.damaged`));
  await s.content.checkPins('A', 'mods');
});

test('two lists asked at once open each jar only once, and both come out whole', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(s.mods, `m${String(i).padStart(2, '0')}.jar`), `not a zip ${i}`);
  fs.mkdirSync(path.join(s.mods, 'not a mod'));
  const opened = t.mock.method(require('../src/main/util/zip'), 'readEntries', async () => {
    await new Promise((r) => setTimeout(r, 5));
    return new Map();
  });
  const [a, b] = await Promise.all([s.content.list('A', 'mods'), s.content.list('A', 'mods')]);
  assert.equal(opened.mock.callCount(), 40);
  assert.deepEqual(
    a.items.map((i) => i.fileName),
    Array.from({ length: 40 }, (_, i) => `m${String(i).padStart(2, '0')}.jar`),
  );
  assert.deepEqual(b.items, a.items);
});
