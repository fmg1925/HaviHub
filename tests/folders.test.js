// Folders to sort a profile's mods, resource packs and shaders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const folders = require('../src/main/prism/folders');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { Content } = require('../src/main/prism/content');

let tmp, game, content;
test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-folders-'));
  const data = path.join(tmp, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'make-fixtures.mjs'), data]);
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  content = new Content(new Instances(new PrismContext(data, null), cfg), path.join(tmp, 'cache'));
  game = path.join(data, 'instances', '26.2 Vanilla', 'minecraft');
});
// (a cache about to be saved would be written into the folder being deleted)
test.after(() => {
  clearTimeout(content.saveTimer);
  return fsp.rm(tmp, { recursive: true, force: true });
});

test('folders: made, named once per kind, renamed and removed', async () => {
  const perf = await folders.create(game, 'mods', '  Rendimiento ');
  assert.equal(perf.name, 'Rendimiento');
  await assert.rejects(folders.create(game, 'mods', 'rendimiento'), /Ya hay una carpeta con ese nombre/);
  await assert.rejects(folders.create(game, 'mods', '   '), /Ponle un nombre/);
  await assert.rejects(folders.create(game, 'datapacks', 'x'), /no se pueden hacer carpetas/);
  const packs = await folders.create(game, 'resourcepacks', 'Rendimiento');
  assert.ok(packs.id !== perf.id, 'the same name in another kind is another folder');
  const renamed = await folders.rename(game, perf.id, 'Optimización');
  assert.equal(renamed.name, 'Optimización');
  const { folders: list } = folders.forKind(await folders.read(game), 'mods');
  assert.deepEqual(list.map((f) => f.name), ['Optimización']);
  await folders.remove(game, packs.id);
  assert.deepEqual(folders.forKind(await folders.read(game), 'resourcepacks').folders, []);
});

test('folders: the list says where each item is, by project (an update keeps it) or by file', async () => {
  const magic = await folders.create(game, 'mods', 'Magia');
  let items = (await content.list('26.2 Vanilla', 'mods')).items;
  const clumps = items.find((i) => i.name === 'Clumps');
  const plain = items.find((i) => !i.meta);
  assert.match(clumps.key, /^curseforge:|^modrinth:/);
  assert.match(plain.key, /^file:/);
  await folders.move(game, 'mods', [clumps.key, plain.key], magic.id);
  items = (await content.list('26.2 Vanilla', 'mods')).items;
  assert.equal(items.find((i) => i.name === 'Clumps').folder, magic.id);
  assert.equal(items.find((i) => i.fileName === plain.fileName).folder, magic.id);
  assert.equal(items.filter((i) => i.folder === magic.id).length, 2);
  // out of the folder
  await folders.move(game, 'mods', [plain.key], null);
  items = (await content.list('26.2 Vanilla', 'mods')).items;
  assert.equal(items.find((i) => i.fileName === plain.fileName).folder, null);
  // a folder removed leaves its items without one, and the files where they were
  const before = fs.readdirSync(path.join(game, 'mods')).sort();
  await folders.remove(game, magic.id);
  items = (await content.list('26.2 Vanilla', 'mods')).items;
  assert.ok(items.every((i) => !i.folder));
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods')).sort(), before);
  await assert.rejects(folders.move(game, 'mods', [clumps.key], magic.id), /ya no existe/);
});

test('folders: a broken or odd file is read as no folders', async () => {
  const other = path.join(tmp, 'other-game');
  fs.mkdirSync(path.join(other, '.havihub'), { recursive: true });
  fs.writeFileSync(path.join(other, '.havihub', 'folders.json'), '{ nope');
  assert.deepEqual(await folders.read(other), { folders: [], items: {} });
  fs.writeFileSync(path.join(other, '.havihub', 'folders.json'), JSON.stringify({ folders: [{ id: 'a', name: 'A', kind: 'mods' }, { id: 'a', name: 'dup', kind: 'mods' }, { id: 'b', name: 'B', kind: 'nope' }], items: { 'mods|x': 'a', 'mods|y': 'gone' } }));
  const d = await folders.read(other);
  assert.deepEqual(d.folders.map((f) => f.name), ['A']);
  assert.deepEqual(d.items, { 'mods|x': 'a' }, 'items of a folder that is not there are dropped');
});
