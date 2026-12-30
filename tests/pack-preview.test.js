// What updating a modpack changes, shown before it does (modpacks.comparePacks).
const test = require('node:test');
const assert = require('node:assert/strict');
const { comparePacks, stemOf } = require('../src/main/platforms/modpacks');

const mr = (id, name, file, folder = 'mods') => ({ source: 'modrinth', id, name, file, folder });

test('pack preview: a file name without its version', () => {
  assert.equal(stemOf('sodium-fabric-0.6.1+mc1.21.jar'), 'sodium-fabric');
  assert.equal(stemOf('fabric-api-0.92.0+1.20.1.jar.disabled'), 'fabric-api');
  assert.equal(stemOf('Complementary_v5.2.zip'), 'complementary');
  assert.equal(stemOf('lithium.jar'), 'lithium');
});

test('pack preview: new, updated, removed, the same, and the person\'s own', () => {
  const before = [mr('A', 'Sodium', 'sodium-1.0.jar'), mr('B', 'Fabric API', 'fabric-api-1.0.jar'), mr('C', 'Lithium', 'lithium-1.0.jar'), { name: 'config', file: 'x.json', folder: 'config' }];
  const after = [mr('A', 'Sodium', 'sodium-1.0.jar'), mr('B', 'Fabric API', 'fabric-api-2.0.jar'), mr('D', 'Iris Shaders', 'iris-1.0.jar')];
  const have = [
    { folder: 'mods', file: 'sodium-1.0.jar', name: 'Sodium' },
    { folder: 'mods', file: 'fabric-api-1.0.jar', name: 'Fabric API' },
    { folder: 'mods', file: 'lithium-1.0.jar', name: 'Lithium' },
    { folder: 'mods', file: 'journeymap.jar', name: 'JourneyMap' },
    { folder: 'resourcepacks', file: 'Faithful.zip', name: 'Faithful' },
  ];
  const r = comparePacks(before, after, have);
  assert.deepEqual(r.added.map((e) => e.name), ['Iris Shaders']);
  assert.deepEqual(r.updated.map((e) => [e.name, e.from, e.file]), [['Fabric API', 'fabric-api-1.0.jar', 'fabric-api-2.0.jar']]);
  assert.deepEqual(r.removed.map((e) => e.name), ['Lithium']);
  assert.equal(r.same, 1);
  assert.equal(r.yours, 2);
  assert.deepEqual(r.yoursNames.sort(), ['Faithful', 'JourneyMap']);
  assert.equal(r.known, true);
});

test('pack preview: pinned files stay; files without a project match by name', () => {
  const before = [{ name: 'cool', file: 'cool-1.0.jar', folder: 'mods' }, { name: 'gone', file: 'gone-1.jar', folder: 'mods' }];
  const after = [{ name: 'cool', file: 'cool-2.0.jar', folder: 'mods' }];
  const have = [
    { folder: 'mods', file: 'cool-1.0.jar', name: 'Cool', locked: true },
    { folder: 'mods', file: 'gone-1.jar', name: 'Gone' },
  ];
  const r = comparePacks(before, after, have);
  assert.deepEqual(r.updated, []);
  assert.deepEqual(r.kept.map((e) => e.file), ['cool-2.0.jar']);
  assert.deepEqual(r.removed.map((e) => e.file), ['gone-1.jar']);
});

test('pack preview: an unknown installed version only lists what comes', () => {
  const r = comparePacks(null, [mr('A', 'Sodium', 's.jar')], [{ folder: 'mods', file: 'x.jar', name: 'X' }]);
  assert.equal(r.known, false);
  assert.equal(r.added.length, 1);
  assert.equal(r.yours, 0);
});

test('pack preview: a mod of the pack the person updated gives way to the pack’s, unless pinned', () => {
  const before = [mr('A', 'Sodium', 'sodium-0.5.0.jar')];
  const after = [mr('A', 'Sodium', 'sodium-0.5.8.jar')];
  const mine = (locked) => [{ folder: 'mods', file: 'sodium-0.6.0.jar', name: 'Sodium', source: 'modrinth', id: 'A', locked }];
  const r = comparePacks(before, after, mine(false));
  assert.deepEqual(r.updated.map((e) => [e.from, e.file]), [['sodium-0.6.0.jar', 'sodium-0.5.8.jar']]);
  assert.equal(r.yours, 0);
  const pinned = comparePacks(before, after, mine(true));
  assert.deepEqual([pinned.updated.length, pinned.kept.map((e) => e.from)], [0, ['sodium-0.6.0.jar']]);
});
