// Updating an installed modpack (src/main/platforms/packupdate.js): what the
// old version placed goes (to the backup), what the new one brings comes,
// and what the person did stays: their own mods, a mod they turned off or
// pinned, their options.txt and worlds. Links put in the game folder lead
// nowhere outside it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zip = require('../src/main/util/zip');
const { modrinth } = require('../src/main/platforms/modrinth');
const packupdate = require('../src/main/platforms/packupdate');

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const write = (f, s) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s);
};
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

// the files of each version: path -> [content, project]
const V2 = {
  'mods/a-2.jar': ['a2', 'A'],
  'mods/b-2.jar': ['b2', 'B'],
  'mods/c-2.jar': ['c2', 'C'],
  'mods/d-1.jar': ['d1', 'D'],
  'mods/same-1.jar': ['same', 'S'],
};
const PROJECT = { [sha1('a1')]: 'A', [sha1('b1')]: 'B', [sha1('c1')]: 'C', [sha1('same')]: 'S' };
for (const [, [c, p]] of Object.entries(V2)) PROJECT[sha1(c)] = p;

async function mrpack(dir, files, overrides) {
  const index = {
    formatVersion: 1,
    game: 'minecraft',
    versionId: '2.0',
    name: 'Pack',
    dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.16.0' },
    files: Object.entries(files).map(([p, [c]]) => ({ path: p, hashes: { sha1: sha1(c) }, downloads: [`https://cdn.example/${p}`], fileSize: c.length })),
  };
  const file = path.join(dir, 'pack.mrpack');
  await zip.writeZip(file, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify(index)) }, ...Object.entries(overrides).map(([n, s]) => ({ name: `overrides/${n}`, buffer: Buffer.from(s) }))]);
  return file;
}

async function setup() {
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-packupd-'));
  const root = path.join(work, 'inst');
  const game = path.join(root, 'minecraft');
  // version 1, as it was installed
  write(path.join(game, 'mods/a-1.jar'), 'a1');
  write(path.join(game, 'mods/b-1.jar.disabled'), 'b1'); // turned off by the person
  write(path.join(game, 'mods/c-1.jar'), 'c1'); // pinned by the person
  write(path.join(game, 'mods/.index/havihub-locked.json'), JSON.stringify(['c-1.jar']));
  write(path.join(game, 'mods/same-1.jar'), 'same');
  write(path.join(game, 'mods/old-override.jar'), 'oo');
  write(path.join(game, 'mods/mine.jar'), 'mine'); // added by hand
  write(path.join(game, 'config/a.toml'), 'old config');
  write(path.join(game, 'options.txt'), 'my options');
  write(path.join(game, 'saves/World/level.dat'), 'my world');
  write(
    path.join(root, packupdate.RECORD),
    JSON.stringify({
      versionId: 'v1',
      files: [
        { rel: 'mods/a-1.jar', sha1: sha1('a1') },
        { rel: 'mods/b-1.jar', sha1: sha1('b1') },
        { rel: 'mods/c-1.jar', sha1: sha1('c1') },
        { rel: 'mods/same-1.jar', sha1: sha1('same') },
      ],
      overrides: ['mods/old-override.jar', 'config/a.toml'],
    }),
  );
  const file = await mrpack(work, V2, { 'config/a.toml': 'new config', 'options.txt': 'pack options', 'saves/World/level.dat': 'pack world', 'config/new.toml': 'n' });
  const calls = { version: null, settings: null, downloaded: [] };
  const mp = {
    fetched: new Map(),
    emit() {},
    instances: {
      get: async () => ({ id: 'p', name: 'Pack', root, mcVersion: '1.21', loader: { id: 'fabric', version: '0.15.0' }, managed: { type: 'modrinth', id: 'proj', versionId: 'v1', versionName: '1.0', name: 'Pack' } }),
      setVersion: async (id, v) => (calls.version = v),
      setSettings: async (id, s) => (calls.settings = s),
    },
    fetchPack: async ({ versionId }) => {
      assert.equal(versionId, 'v2', 'only the new version is fetched: the old one is known from the record');
      const copy = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-packfile-')), 'pack.mrpack');
      await fsp.copyFile(file, copy);
      return { file: copy, format: 'modrinth', managed: { id: 'proj', versionId: 'v2', versionName: '2.0' } };
    },
    downloadPackFile: async (f, dest) => {
      calls.downloaded.push(path.relative(game, dest).split(path.sep).join('/'));
      const content = Object.entries(V2).find(([p]) => p === f.path)[1][0];
      write(dest, content);
    },
  };
  return { work, root, game, mp, calls };
}

test('a modpack update replaces what the pack placed and keeps what the person did', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async (hashes) => Object.fromEntries(hashes.filter((h) => PROJECT[h]).map((h) => [h, { projectId: PROJECT[h] }]));
  const { work, root, game, mp, calls } = await setup();
  try {
    const r = await packupdate.update(mp, 'p', 'v2');
    const has = (rel) => fs.existsSync(path.join(game, rel));
    const backup = path.join(root, packupdate.BACKUP);
    // the old version's files: to the backup
    assert.ok(!has('mods/a-1.jar') && read(path.join(backup, 'mods/a-1.jar')) === 'a1', 'the old version of a mod goes to the backup');
    assert.ok(!has('mods/old-override.jar') && fs.existsSync(path.join(backup, 'mods/old-override.jar')), 'a jar the old version carried in its folders goes too');
    // the new version's
    assert.equal(read(path.join(game, 'mods/a-2.jar')), 'a2');
    assert.equal(read(path.join(game, 'mods/d-1.jar')), 'd1');
    // what the person did
    assert.equal(read(path.join(game, 'mods/b-2.jar.disabled')), 'b2', 'a mod the person turned off stays off in its new version');
    assert.ok(!has('mods/b-2.jar'));
    assert.equal(read(path.join(game, 'mods/c-1.jar')), 'c1', 'a pinned mod stays');
    assert.ok(!has('mods/c-2.jar'), 'and its new version is not added next to it');
    assert.deepEqual(r.kept, ['c-1.jar']);
    assert.equal(read(path.join(game, 'mods/mine.jar')), 'mine', 'what the person added by hand stays');
    assert.ok(!calls.downloaded.includes('mods/same-1.jar'), 'an unchanged file is not downloaded again');
    assert.equal(read(path.join(game, 'mods/same-1.jar')), 'same');
    assert.equal(read(path.join(game, 'options.txt')), 'my options', 'options.txt stays');
    assert.equal(read(path.join(game, 'saves/World/level.dat')), 'my world', 'a world already there stays');
    // the pack's folders
    assert.equal(read(path.join(game, 'config/a.toml')), 'new config');
    assert.equal(read(path.join(backup, 'config/a.toml')), 'old config', 'a config it replaces is kept in the backup');
    assert.equal(read(path.join(game, 'config/new.toml')), 'n');
    // the profile follows the new version
    assert.deepEqual(calls.version, { mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.0' });
    assert.deepEqual(calls.settings, { ManagedPackVersionID: 'v2', ManagedPackVersionName: '2.0' });
    const rec = JSON.parse(read(path.join(root, packupdate.RECORD)));
    assert.equal(rec.versionId, 'v2');
    assert.ok(rec.files.some((f) => f.rel === 'mods/d-1.jar'));
    assert.equal(r.to, '2.0');
  } finally {
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('a modpack update never moves or writes through a link to outside the profile', { skip: process.platform === 'win32' }, async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => ({});
  const { work, root, game, mp } = await setup();
  const outside = path.join(work, 'outside');
  write(path.join(outside, 'a.toml'), 'private');
  // the game turned its config folder into a link to somewhere else
  await fsp.rm(path.join(game, 'config'), { recursive: true });
  await fsp.symlink(outside, path.join(game, 'config'));
  try {
    await packupdate.update(mp, 'p', 'v2');
    assert.equal(read(path.join(outside, 'a.toml')), 'private', 'the file outside is neither moved nor replaced');
    assert.ok(!fs.existsSync(path.join(outside, 'new.toml')), 'nothing is written outside');
    assert.ok(!fs.existsSync(path.join(root, packupdate.BACKUP, 'config/a.toml')));
  } finally {
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('a newer version is offered only when there is one, of the same kind', async () => {
  const before = modrinth.versions;
  modrinth.versions = async () => [
    { id: 'v3b', versionNumber: '3.0-beta', date: '2026-12-03', type: 'beta', gameVersions: ['1.21.1'] },
    { id: 'v2', versionNumber: '2.0', date: '2026-12-02', type: 'release', gameVersions: ['1.21.1'] },
    { id: 'v1', versionNumber: '1.0', date: '2026-12-01', type: 'release', gameVersions: ['1.21.1'] },
  ];
  try {
    const r = await packupdate.checkUpdate({ type: 'modrinth', id: 'p', versionId: 'v1' });
    assert.equal(r.latest.id, 'v2', 'a beta is not offered to a profile on a release');
    assert.equal(r.current.id, 'v1');
    assert.equal((await packupdate.checkUpdate({ type: 'modrinth', id: 'p', versionId: 'v2' })).latest, null);
    assert.equal(await packupdate.checkUpdate({ type: 'modrinth', id: '' }), null, 'a pack not from the platforms has no updates');
    // a newer version only for another Minecraft is listed, not offered
    modrinth.versions = async () => [
      { id: 'n26', versionNumber: '2.0', date: '2026-12-03', type: 'release', gameVersions: ['26.1'] },
      { id: 'o21', versionNumber: '1.0', date: '2026-12-01', type: 'release', gameVersions: ['1.21.1'] },
    ];
    const other = await packupdate.checkUpdate({ type: 'modrinth', id: 'p', versionId: 'o21' });
    assert.equal(other.latest, null);
    assert.equal(other.versions.length, 2);
  } finally {
    modrinth.versions = before;
  }
});
