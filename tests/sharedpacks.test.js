// Resource packs and shaders in every profile (prism/sharedpacks.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const shared = require('../src/main/prism/sharedpacks');

let tmp, root, a, b, c, insts;
const pack = (g, n) => path.join(g, 'resourcepacks', n);
test.beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-shared-'));
  root = path.join(tmp, 'data');
  a = path.join(root, 'instances', 'A', 'minecraft');
  b = path.join(root, 'instances', 'B', 'minecraft');
  c = path.join(root, 'instances', 'C', 'minecraft');
  for (const g of [a, b, c]) await fsp.mkdir(path.join(g, 'resourcepacks'), { recursive: true });
  await fsp.writeFile(pack(a, 'Faithful.zip'), 'faithful-bytes');
  insts = [
    { id: 'A', gameDir: a },
    { id: 'B', gameDir: b },
  ];
});
test.afterEach(() => fsp.rm(tmp, { recursive: true, force: true }));

test('shared: every profile gets it, without a second copy on disk', async () => {
  const r = await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Faithful.zip', name: 'Faithful' }, insts);
  assert.equal(r.placed, 1);
  assert.equal(fs.readFileSync(pack(b, 'Faithful.zip'), 'utf8'), 'faithful-bytes');
  // a hard link where the file system has them
  assert.equal(fs.statSync(pack(b, 'Faithful.zip')).ino, fs.statSync(path.join(root, 'havihub-shared', 'resourcepacks', 'Faithful.zip')).ino);
  const items = await shared.mark(root, 'B', 'resourcepacks', [{ fileName: 'Faithful.zip' }, { fileName: 'Other.zip' }]);
  assert.deepEqual(items[0].shared, { id: r.id, origin: false });
  assert.equal(items[1].shared, undefined);
  const own = await shared.mark(root, 'A', 'resourcepacks', [{ fileName: 'Faithful.zip.disabled' }]);
  assert.equal(own[0].shared.origin, true);
  await assert.rejects(shared.share(root, { kind: 'resourcepacks', from: 'B', gameDir: b, fileName: 'Faithful.zip' }, insts), /Ya está en todos/);
});

test('shared: a profile made later gets it; one with its own file keeps it', async () => {
  await fsp.writeFile(pack(b, 'Faithful.zip.disabled'), 'their-own');
  await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Faithful.zip' }, insts);
  assert.equal(fs.existsSync(pack(b, 'Faithful.zip')), false);
  assert.equal(fs.readFileSync(pack(b, 'Faithful.zip.disabled'), 'utf8'), 'their-own');
  assert.equal(await shared.sync(root, { id: 'C', gameDir: c }), 1);
  assert.equal(fs.readFileSync(pack(c, 'Faithful.zip'), 'utf8'), 'faithful-bytes');
  assert.equal(await shared.sync(root, { id: 'C', gameDir: c }), 0, 'only once');
});

test('shared: removed from one profile, it does not come back there', async () => {
  await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Faithful.zip' }, insts);
  await fsp.rm(pack(b, 'Faithful.zip'));
  await shared.forget(root, 'B', 'resourcepacks', ['Faithful.zip']);
  assert.equal(await shared.sync(root, { id: 'B', gameDir: b }), 0);
  assert.equal(fs.existsSync(pack(b, 'Faithful.zip')), false);
});

test('shared: back to one profile moves the placed copies to the trash, keeps the one asked', async () => {
  const all = [...insts, { id: 'C', gameDir: c }];
  const r = await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Faithful.zip' }, all);
  assert.equal(r.placed, 2);
  const trashed = [];
  const out = await shared.unshare(root, r.id, all, async (f) => (trashed.push(f), fsp.rm(f)), 'B');
  assert.equal(out.removed, 1);
  assert.deepEqual(trashed, [pack(c, 'Faithful.zip')]);
  assert.equal(fs.readFileSync(pack(b, 'Faithful.zip'), 'utf8'), 'faithful-bytes', 'the profile asked keeps it');
  assert.equal(fs.existsSync(pack(a, 'Faithful.zip')), true, 'and so does the one it came from');
  assert.equal((await shared.read(root)).packs.length, 0);
  assert.equal(await shared.sync(root, { id: 'D', gameDir: path.join(tmp, 'D') }), 0);
});

test('shared: folder packs are copied; bad names and kinds are refused', async () => {
  await fsp.mkdir(pack(a, 'Dark UI'), { recursive: true });
  await fsp.writeFile(path.join(pack(a, 'Dark UI'), 'pack.mcmeta'), '{}');
  await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Dark UI' }, insts);
  assert.equal(fs.readFileSync(path.join(pack(b, 'Dark UI'), 'pack.mcmeta'), 'utf8'), '{}');
  await assert.rejects(shared.share(root, { kind: 'mods', from: 'A', gameDir: a, fileName: 'x.jar' }, insts), /no se puede/);
  await assert.rejects(shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: '../x.zip' }, insts), /no se puede/);
  await assert.rejects(shared.share(root, { kind: 'shaderpacks', from: 'A', gameDir: a, fileName: 'missing.zip' }, insts), /ya no está/);
});

test('shared: a broken registry reads as empty', async () => {
  await fsp.mkdir(path.join(root, 'havihub-shared'), { recursive: true });
  await fsp.writeFile(path.join(root, 'havihub-shared', 'shared.json'), '{nope');
  assert.deepEqual(await shared.read(root), { packs: [] });
  await fsp.writeFile(path.join(root, 'havihub-shared', 'shared.json'), JSON.stringify({ packs: [{ id: 'x', kind: 'resourcepacks', fileName: '../../evil' }] }));
  assert.deepEqual(await shared.read(root), { packs: [] });
});

test('shared: a profile whose game is open gets a copy, never a file it could change for all', async () => {
  const store = require('../src/main/contentStore');
  store.configure({ busy: (f) => f.startsWith(b) });
  try {
    await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Faithful.zip', name: 'Faithful' }, insts);
  } finally {
    store.configure({ busy: () => false });
  }
  assert.equal(fs.readFileSync(pack(b, 'Faithful.zip'), 'utf8'), 'faithful-bytes');
  assert.equal(fs.statSync(pack(b, 'Faithful.zip')).nlink, 1);
});

test('shared: a new profile with the name of a deleted one gets it', async () => {
  await shared.share(root, { kind: 'resourcepacks', from: 'A', gameDir: a, fileName: 'Faithful.zip' }, insts);
  await shared.forget(root, 'B', 'resourcepacks', ['Faithful.zip']);
  // both are deleted, the one it came from too, and made again
  for (const [id, g] of [['A', a], ['B', b]]) {
    await fsp.rm(g, { recursive: true });
    await shared.forgetProfile(root, id);
    await fsp.mkdir(g, { recursive: true });
    assert.equal(await shared.sync(root, { id, gameDir: g }), 1, id);
    assert.equal(fs.readFileSync(pack(g, 'Faithful.zip'), 'utf8'), 'faithful-bytes');
  }
});
