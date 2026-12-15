// A list of both services that grows a page at a time shows each project once,
// even when its two copies (CurseForge, Modrinth) come on different pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { appendPage } = require('../src/shared/sameProject');
const { isSameProject, mergeResults } = require('../src/main/platforms/unified');

const mr = (id, title, more = {}) => ({ source: 'modrinth', id, title, slug: title.toLowerCase(), author: 'jellysquid', description: `${title} makes the game faster`, ...more });
const cf = (id, title, more = {}) => ({ source: 'curseforge', id, title, slug: title.toLowerCase(), author: 'jellysquid', description: `${title} makes the game faster`, ...more });

test('a project whose other copy is on a later page becomes one entry, which knows both', () => {
  const page1 = [mr('AANobbMI', 'Sodium'), mr('gvQqBUqZ', 'Lithium')];
  const page2 = [cf('394468', 'Sodium', { downloads: 900 }), cf('360438', 'Lithium')];
  const list = appendPage(page1, page2);
  assert.deepEqual(list.map((p) => `${p.source}:${p.id}`), ['modrinth:AANobbMI', 'modrinth:gvQqBUqZ']);
  assert.equal(list[0].alsoOn.source, 'curseforge');
  assert.equal(list[0].alsoOn.id, '394468');
  assert.equal(list[0].downloads, 900);
  // what was shown is not changed in place (React state)
  assert.equal(page1[0].alsoOn, undefined);
});

test('the same entry again, or a copy already known, is not added twice', () => {
  const page1 = [{ ...mr('AANobbMI', 'Sodium'), alsoOn: { source: 'curseforge', id: '394468' } }];
  assert.equal(appendPage(page1, [mr('AANobbMI', 'Sodium'), cf('394468', 'Sodium')]).length, 1);
  // a merged hit whose other copy is the entry shown: the entry learns its copy
  const shown = [mr('AANobbMI', 'Sodium')];
  const list = appendPage(shown, [{ ...cf('394468', 'Sodium'), alsoOn: { source: 'modrinth', id: 'AANobbMI' } }]);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].alsoOn.source, list[0].alsoOn.id], ['curseforge', '394468']);
});

test('different projects with the same name stay apart, and new ones are added in order', () => {
  const other = cf('111', 'Sodium', { author: 'someone-else', slug: 'sodium-extra-stuff', description: 'a texture pack about salt and chemistry' });
  const list = appendPage([mr('AANobbMI', 'Sodium')], [other, cf('222', 'Iris')]);
  assert.deepEqual(list.map((p) => p.id), ['AANobbMI', '111', '222']);
});

test('the search of both services still uses the same matching', () => {
  assert.equal(isSameProject(mr('a', 'Sodium'), cf('b', 'Sodium')), true);
  const merged = mergeResults([mr('a', 'Sodium', { updated: '2026-01-01' })], [cf('b', 'Sodium', { updated: '2026-02-01' })], 'relevance');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'curseforge');
  assert.equal(merged[0].alsoOn.id, 'a');
});

// The same mod installed from the other service: known by name, slug or the
// id in its file, so the list doesn't offer it again and the installer
// doesn't add a second copy (which made both copies take turns forever)
const { installedNameKeys, projectNameKeys } = require('../src/shared/sameProject');
const isInstalledIn = (installed, p) => projectNameKeys(p).some((k) => installed.has(k));

test('an installed mod is known in the other service\'s results', () => {
  const fromMr = { name: 'Sodium', modId: 'sodium', meta: { provider: 'modrinth', projectId: 'AANobbMI', slug: 'sodium' } };
  const installed = new Set(installedNameKeys(fromMr));
  assert.ok(isInstalledIn(installed, cf('394468', 'Sodium', { slug: 'sodium' })));
  // by its title, with the loader in brackets (C2ME), or by the id in its file
  const c2me = new Set(installedNameKeys({ name: 'Concurrent Chunk Management Engine (Fabric)', modId: 'c2me', meta: { provider: 'modrinth', slug: 'c2me-fabric' } }));
  assert.ok(isInstalledIn(c2me, cf('533097', 'Concurrent Chunk Management Engine', { slug: 'concurrent-chunk-management-engine' })));
  assert.ok(isInstalledIn(new Set(installedNameKeys({ name: 'x.jar', modId: 'iris' })), mr('YL57xq9U', 'Iris', { slug: 'iris' })));
  // a different mod is not
  assert.ok(!isInstalledIn(installed, cf('1', 'Sodium Extra', { slug: 'sodium-extra' })));
  // names too short to tell apart are not used
  assert.deepEqual(installedNameKeys({ name: 'Ab', modId: 'x' }), []);
});

test('installing the other service\'s copy of an installed mod is skipped, not added twice', async () => {
  const { Platforms } = require('../src/main/platforms/unified');
  const { modrinth } = require('../src/main/platforms/modrinth');
  const items = [{ baseName: 'sodium-fabric-0.6.13.jar', fileName: 'sodium-fabric-0.6.13.jar', name: 'Sodium', modId: 'sodium', meta: { provider: 'curseforge', projectId: '394468', slug: 'sodium' } }];
  const p = new Platforms({ instances: {}, content: { list: async () => ({ items }) }, tasks: {}, appConfig: { get: () => ({}) }, emit: () => {} });
  p.installedIndex = async () => {
    const byName = new Map();
    for (const i of items) for (const k of installedNameKeys(i)) byName.set(k, i);
    return { byProject: new Map(), names: [], byName, files: new Set(items.map((i) => i.baseName.toLowerCase())), folder: '/nope', indexDir: '/nope' };
  };
  const version = (filename) => ({ id: 'v1', files: [{ primary: true, filename, url: `https://cdn.example/${filename}`, hashes: {} }], loaders: ['fabric'], gameVersions: ['26.4'], dependencies: [], versionNumber: '0.6.13', type: 'release' });
  const orig = modrinth.projects;
  modrinth.projects = async () => [{ id: 'AANobbMI', title: 'Sodium', slug: 'sodium' }];
  try {
    // by name: installed from CurseForge
    p.bestVersion = async () => version('sodium-fabric-0.6.13+mc26.4.jar');
    let result = { installed: [], skipped: [], blocked: [], failed: [] };
    await p.installOne({ source: 'modrinth', projectId: 'AANobbMI', instance: { id: 'i', mcVersion: '26.4' }, kind: 'mods', result, seen: new Set(), task: { progress() {} }, isDep: false });
    const { plain } = require('../src/shared/usertext');
    assert.deepEqual(result.skipped.map((x) => [x.title, plain(x.reason)]), [['Sodium', 'Ya está instalado (desde CurseForge)']]);
    assert.equal(result.installed.length, 0);
    // by its very file, whatever its name
    modrinth.projects = async () => [{ id: 'zzz', title: 'Otro nombre', slug: 'otro' }];
    p.bestVersion = async () => version('sodium-fabric-0.6.13.jar');
    result = { installed: [], skipped: [], blocked: [], failed: [] };
    await p.installOne({ source: 'modrinth', projectId: 'zzz', instance: { id: 'i', mcVersion: '26.4' }, kind: 'mods', result, seen: new Set(), task: { progress() {} }, isDep: false });
    assert.equal(result.skipped.length, 1);
  } finally {
    modrinth.projects = orig;
  }
});
