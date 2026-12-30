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
    dropPack: (p) => fsp.rm(path.dirname(p.file), { recursive: true, force: true }).catch(() => {}),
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
      calls.downloaded.push(dest.split(path.sep).join('/').replace(/^.*\/\.havihub-pack-update\/new\//, ''));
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
    // it ended well: what it took out is not "missing"
    assert.deepEqual(await packupdate.backupLeftovers(root, async () => ''), []);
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

test('a download that fails leaves the profile exactly as it was', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => ({});
  const { work, root, game, mp, calls } = await setup();
  const download = mp.downloadPackFile;
  mp.downloadPackFile = async (f, dest) => {
    if (f.path === 'mods/d-1.jar') throw new Error('timeout');
    return download(f, dest);
  };
  try {
    await assert.rejects(packupdate.update(mp, 'p', 'v2'), /No se pudo descargar 1 archivo/);
    assert.equal(read(path.join(game, 'mods/a-1.jar')), 'a1', 'the installed mods stay where they are');
    assert.equal(read(path.join(game, 'mods/old-override.jar')), 'oo');
    assert.equal(read(path.join(game, 'config/a.toml')), 'old config');
    assert.ok(!fs.existsSync(path.join(game, 'mods/a-2.jar')), 'nothing new is put in');
    assert.ok(!fs.existsSync(path.join(game, 'config/new.toml')));
    assert.equal(calls.settings, null, 'the profile stays on its version');
    assert.ok(!fs.existsSync(path.join(root, packupdate.WORK)), 'the downloads are cleaned up');
  } finally {
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('an update that fails while it is applied is undone', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => ({});
  const { work, root, game, mp } = await setup();
  const cfg = path.join(root, 'instance.cfg');
  write(cfg, '[General]\nManagedPackVersionID=v1\n');
  mp.instances.setVersion = async () => write(cfg, 'changed');
  mp.instances.setSettings = async () => {
    throw new Error('disk full');
  };
  try {
    await assert.rejects(packupdate.update(mp, 'p', 'v2'), /disk full/);
    assert.equal(read(path.join(game, 'mods/a-1.jar')), 'a1', 'what went to the backup comes back');
    assert.equal(read(path.join(game, 'mods/old-override.jar')), 'oo');
    assert.equal(read(path.join(game, 'mods/b-1.jar.disabled')), 'b1');
    assert.equal(read(path.join(game, 'config/a.toml')), 'old config');
    assert.ok(!fs.existsSync(path.join(game, 'mods/a-2.jar')), 'what it put in goes');
    assert.ok(!fs.existsSync(path.join(game, 'mods/b-2.jar.disabled')));
    assert.ok(!fs.existsSync(path.join(game, 'config/new.toml')));
    assert.equal(read(path.join(game, 'mods/mine.jar')), 'mine');
    assert.equal(read(path.join(game, 'options.txt')), 'my options');
    assert.equal(read(cfg), '[General]\nManagedPackVersionID=v1\n', 'instance.cfg as it was');
    assert.ok(!fs.existsSync(path.join(root, packupdate.WORK)));
  } finally {
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('an update cut off in the middle (Havi Hub closed) is undone the next time', async () => {
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-packrec-'));
  const root = path.join(work, 'inst');
  const game = path.join(root, 'minecraft');
  try {
    write(path.join(root, packupdate.BACKUP, 'mods/a-1.jar'), 'a1');
    write(path.join(game, 'mods/a-2.jar'), 'a2');
    write(path.join(game, 'mods/mine.jar'), 'mine');
    write(path.join(root, 'mmc-pack.json'), 'new');
    write(path.join(root, packupdate.WORK, 'journal.json'), JSON.stringify({ moved: ['mods/a-1.jar'], added: ['mods/a-2.jar', '../../outside.txt'], pack: 'old' }));
    write(path.join(work, 'outside.txt'), 'keep');
    assert.equal(await packupdate.recover(root), true);
    assert.equal(read(path.join(game, 'mods/a-1.jar')), 'a1');
    assert.ok(!fs.existsSync(path.join(game, 'mods/a-2.jar')));
    assert.equal(read(path.join(game, 'mods/mine.jar')), 'mine');
    assert.equal(read(path.join(root, 'mmc-pack.json')), 'old');
    assert.equal(read(path.join(work, 'outside.txt')), 'keep', 'a path that leads outside is never touched');
    assert.ok(!fs.existsSync(path.join(root, packupdate.WORK)));
    assert.equal(await packupdate.recover(root), false, 'nothing to undo the second time');
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('files an unfinished update left only in the backup can be put back', async () => {
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-packbak-'));
  const root = path.join(work, 'inst');
  const game = path.join(root, 'minecraft');
  const modId = async (f) => ({ 'a-1.jar': 'a', 'a-2.jar': 'a', 'b-1.jar': 'b' })[path.basename(f)] || '';
  try {
    const bak = path.join(root, packupdate.BACKUP);
    write(path.join(bak, 'mods/a-1.jar'), 'a1'); // replaced by a-2: not brought back
    write(path.join(bak, 'mods/b-1.jar'), 'b1');
    write(path.join(bak, 'mods/c-1.jar.disabled'), 'c1');
    write(path.join(bak, 'config/x.toml'), 'x');
    write(path.join(bak, 'config/y.toml'), 'old y'); // y.toml is there: stays in the backup
    write(path.join(game, 'mods/a-2.jar'), 'a2');
    write(path.join(game, 'config/y.toml'), 'new y');
    const left = await packupdate.backupLeftovers(root, modId);
    assert.deepEqual(left.map((f) => f.rel).sort(), ['config/x.toml', 'mods/b-1.jar', 'mods/c-1.jar.disabled']);
    const r = await packupdate.restoreBackup(root, modId);
    assert.equal(r.restored, 3);
    assert.equal(read(path.join(game, 'mods/b-1.jar')), 'b1');
    assert.equal(read(path.join(game, 'mods/c-1.jar.disabled')), 'c1');
    assert.equal(read(path.join(game, 'config/x.toml')), 'x');
    assert.equal(read(path.join(game, 'config/y.toml')), 'new y');
    assert.ok(!fs.existsSync(path.join(game, 'mods/a-1.jar')));
    assert.equal((await packupdate.backupLeftovers(root, modId)).length, 0);
  } finally {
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

// what a profile has, without Havi Hub's own folders for the update
function snapshot(dir, out = {}, rel = '') {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (at.startsWith('.havihub-pack') || at.endsWith('.tmp')) continue;
    if (e.isDirectory()) snapshot(dir, out, at);
    else out[at] = fs.readFileSync(path.join(dir, at), 'utf8');
  }
  return out;
}

test('an update stopped at any point is undone whole, even when the undoing is stopped too', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => ({});
  // from the nth thing done on the disk on, nothing works: Havi Hub is gone
  const OPS = ['rename', 'rm', 'writeFile', 'copyFile', 'mkdir', 'open'];
  const real = Object.fromEntries(OPS.map((k) => [k, fsp[k]]));
  const createWriteStream = fs.createWriteStream;
  let done = 0;
  let limit = Infinity;
  const gone = () => ++done > limit;
  for (const k of OPS) fsp[k] = (...a) => (gone() ? Promise.reject(Object.assign(new Error('gone'), { code: 'GONE' })) : real[k].apply(fsp, a));
  fs.createWriteStream = (...a) => createWriteStream.apply(fs, gone() ? [path.join(os.tmpdir(), 'havihub-none', 'x')] : a);
  const errors = console.error;
  console.error = () => {};
  // false: the update went through before that point
  const run = async (stopAt, undoStopAt) => {
    limit = Infinity;
    const { work, root, game, mp } = await setup();
    write(path.join(root, 'instance.cfg'), '[General]\nConfigVersion=1.3\nname=P\n');
    write(path.join(root, 'mmc-pack.json'), '{}');
    // a file of the pack that keeps its name and changes, and one the pack's folders bring over the person's
    write(path.join(game, 'mods/d-1.jar'), 'mine too');
    mp.instances.setSettings = async () => fsp.writeFile(path.join(root, 'instance.cfg'), '[General]\nConfigVersion=1.3\nname=New\n');
    const was = snapshot(root);
    done = 0;
    limit = stopAt;
    const failed = await packupdate.update(mp, 'p', 'v2').then(
      () => false,
      () => true,
    );
    if (failed) {
      if (undoStopAt) {
        done = 0;
        limit = undoStopAt;
        await packupdate.recover(root).catch(() => {});
      }
      limit = Infinity;
      await packupdate.recover(root);
      assert.deepEqual(snapshot(root), was, `stopped at ${stopAt}${undoStopAt ? `, and at ${undoStopAt} while undoing` : ''}`);
    }
    limit = Infinity;
    await fsp.rm(work, { recursive: true, force: true });
    return failed;
  };
  try {
    let points = 0;
    while (await run(points)) points++;
    assert.ok(points > 20, `${points} points`);
    for (let at = 12; at < points; at += 5) for (const undoAt of [1, 3, 6, 10]) await run(at, undoAt);
  } finally {
    limit = Infinity;
    Object.assign(fsp, real);
    fs.createWriteStream = createWriteStream;
    console.error = errors;
    modrinth.versionsByHash = before;
  }
});

test('a mod turned off stays off with Modrinth out of reach too', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => {
    throw new Error('offline');
  };
  const { work, game, root, mp } = await setup();
  // nothing pinned: only the mod that is off
  await fsp.rm(path.join(game, 'mods/.index'), { recursive: true });
  try {
    await packupdate.update(mp, 'p', 'v2');
    assert.equal(read(path.join(game, 'mods/b-2.jar.disabled')), 'b2');
    assert.equal(read(path.join(game, 'mods/b-2.jar')), null);
    assert.equal(read(path.join(game, 'mods/a-2.jar')), 'a2');
    assert.ok(fs.existsSync(path.join(root, packupdate.BACKUP, 'mods/b-1.jar.disabled')));
  } finally {
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('a mod that was pinned is still the pack’s: once free, the next update replaces it', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async (hashes) => Object.fromEntries(hashes.filter((h) => PROJECT[h]).map((h) => [h, { projectId: PROJECT[h] }]));
  const { work, game, root, mp } = await setup();
  try {
    await packupdate.update(mp, 'p', 'v2');
    const rec = JSON.parse(read(path.join(root, packupdate.RECORD)));
    assert.ok(rec.files.some((f) => f.rel === 'mods/c-1.jar'));
    await fsp.rm(path.join(game, 'mods/.index'), { recursive: true });
    const get = mp.instances.get;
    mp.instances.get = async () => {
      const i = await get();
      return { ...i, managed: { ...i.managed, versionId: 'v2' } };
    };
    await packupdate.update(mp, 'p', 'v2');
    assert.equal(read(path.join(game, 'mods/c-1.jar')), null);
    assert.equal(read(path.join(game, 'mods/c-2.jar')), 'c2');
  } finally {
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});

test('a game folder on another disk: files are copied whole, and nothing is lost when that disk is full', async () => {
  const before = modrinth.versionsByHash;
  modrinth.versionsByHash = async () => ({});
  const { rename, copyFile } = fsp;
  const { work, root, game, mp } = await setup();
  const disk = (p) => (path.resolve(String(p)).startsWith(game + path.sep) ? 'game' : 'profile');
  fsp.rename = async (a, b) => {
    if (disk(a) !== disk(b)) throw Object.assign(new Error('other disk'), { code: 'EXDEV' });
    return rename(a, b);
  };
  try {
    const was = snapshot(root);
    let copies = 0;
    fsp.copyFile = async (a, b, m) => {
      if (disk(b) === 'profile' && ++copies === 2) {
        fs.writeFileSync(b, 'h');
        throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      }
      return copyFile(a, b, m);
    };
    await assert.rejects(packupdate.update(mp, 'p', 'v2'), (e) => e.code === 'ENOSPC');
    assert.deepEqual(snapshot(root), was);
    fsp.copyFile = copyFile;
    await packupdate.update(mp, 'p', 'v2');
    assert.equal(read(path.join(game, 'mods/a-2.jar')), 'a2');
    assert.equal(read(path.join(game, 'mods/a-1.jar')), null);
    assert.equal(read(path.join(root, packupdate.BACKUP, 'mods/a-1.jar')), 'a1');
  } finally {
    Object.assign(fsp, { rename, copyFile });
    modrinth.versionsByHash = before;
    await fsp.rm(work, { recursive: true, force: true });
  }
});
