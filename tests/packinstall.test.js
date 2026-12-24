// Installing a modpack: a profile that is all there, or none; and what the
// platform no longer gives is said, not left out in silence.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('../src/main/util/http');
const zip = require('../src/main/util/zip');
const { Modpacks } = require('../src/main/platforms/modpacks');
const packupdate = require('../src/main/platforms/packupdate');
const { curseforge, setKeyProvider } = require('../src/main/platforms/curseforge');
const { Instances } = require('../src/main/prism/instances');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { TaskManager } = require('../src/main/tasks');

const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
http.setFetch(async (url) => (/forgecdn/.test(url) ? new Response('jar') : new Response('{}', { status: 404 })));
setKeyProvider(() => 'k');

async function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-packinstall-'));
  const data = path.join(tmp, 'data');
  fs.mkdirSync(path.join(data, 'instances'), { recursive: true });
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  const ctx = new PrismContext(data, null);
  const instances = new Instances(ctx, cfg);
  const mp = new Modpacks({ ctxProvider: () => ctx, instances, tasks: new TaskManager(() => {}), appConfig: cfg, emit() {} });
  const folders = () => fs.readdirSync(path.join(data, 'instances')).filter((n) => n !== 'instgroups.json');
  return { tmp, data, instances, mp, folders };
}
const json = (name, v) => ({ name, buffer: Buffer.from(JSON.stringify(v)) });
const curse = (over = {}) => ({ minecraft: { version: '1.21.1', modLoaders: [{ id: 'fabric-0.16.0', primary: true }] }, name: 'Pack', files: [], ...over });

async function packs(tmp) {
  const at = (n) => path.join(tmp, n);
  const own = { name: 'overrides/config/a.toml', buffer: Buffer.from('x') };
  await zip.writeZip(at('a.mrpack'), [json('modrinth.index.json', { name: 'Pack', dependencies: { minecraft: '1.21.1' }, files: [] }), own]);
  await zip.writeZip(at('b.zip'), [json('manifest.json', curse()), own]);
  await zip.writeZip(at('c.zip'), [{ name: 'Mio/instance.cfg', buffer: Buffer.from('[General]\nname=Mio\n') }, json('Mio/mmc-pack.json', { components: [] })]);
  return [at('a.mrpack'), at('b.zip'), at('c.zip')];
}

test('a pack that can not be put in whole leaves no profile behind, nor its place in a group', async () => {
  const s = await setup();
  const files = await packs(s.tmp);
  const extract = zip.extractPrefix;
  try {
    for (const file of files) {
      zip.extractPrefix = async (f, prefix, dest, o) => {
        await extract(f, prefix, dest, o);
        throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      };
      await assert.rejects(s.mp.importArchive(file, { group: 'G' }), (e) => e.code === 'ENOSPC', path.basename(file));
      assert.deepEqual(s.folders(), [], path.basename(file));
      // cancelled half way: the same
      zip.extractPrefix = async (f, prefix, dest, o) => {
        await extract(f, prefix, dest, o);
        const [t] = s.mp.tasks.running();
        s.mp.tasks.cancel(t.id);
      };
      await assert.rejects(s.mp.importArchive(file, { group: 'G' }), (e) => e.code === 'CANCELLED', path.basename(file));
      for (let i = 0; i < 100 && s.folders().length; i++) await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(s.folders(), [], path.basename(file));
    }
    // (its place in the group goes after its folder)
    const groups = () => fs.readFileSync(path.join(s.data, 'instances', 'instgroups.json'), 'utf8');
    for (let i = 0; i < 100 && /Pack|Mio/.test(groups()); i++) await new Promise((r) => setTimeout(r, 20));
    assert.doesNotMatch(groups(), /Pack|Mio/);
  } finally {
    zip.extractPrefix = extract;
  }
  for (const file of files) await s.mp.importArchive(file, {});
  assert.equal(s.folders().length, 3);
});

test('a loader with no version is refused before anything is made', async () => {
  const s = await setup();
  await assert.rejects(s.instances.create({ name: 'A', mcVersion: '1.21.1', loader: 'forge', loaderVersion: '' }), /versión del cargador/);
  assert.deepEqual(s.folders(), []);
  const id = await s.instances.create({ name: 'A', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.0' });
  const file = path.join(s.data, 'instances', id, 'mmc-pack.json');
  const was = fs.readFileSync(file, 'utf8');
  await assert.rejects(s.instances.setVersion(id, { mcVersion: '1.20.1', loader: 'forge', loaderVersion: '' }), /versión del cargador/);
  assert.equal(fs.readFileSync(file, 'utf8'), was);
  await s.instances.setVersion(id, { loader: 'vanilla' });
});

test('files CurseForge no longer gives are said, by their project; one with only an MD5 is checked by it', async () => {
  const s = await setup();
  const { filesByIds, mods } = curseforge;
  const good = { id: '1', projectId: '10', name: 'v1', type: 'release', loaders: ['fabric'], gameVersions: ['1.21.1'], files: [{ filename: 'good.jar', url: 'https://edge.forgecdn.net/good.jar', hashes: { md5: md5('jar') } }] };
  const bad = { ...good, id: '3', projectId: '30', files: [{ filename: 'bad.jar', url: 'https://edge.forgecdn.net/bad.jar', hashes: { md5: md5('other') } }] };
  curseforge.filesByIds = async () => [good, bad];
  curseforge.mods = async (ids) =>
    [
      { id: '10', title: 'Good', slug: 'good', classId: 6 },
      { id: '20', title: 'Gone', slug: 'gone', classId: 6 },
      { id: '30', title: 'Bad', slug: 'bad', classId: 6 },
    ].filter((m) => ids.map(String).includes(m.id));
  try {
    const file = path.join(s.tmp, 'p.zip');
    await zip.writeZip(file, [json('manifest.json', curse({ files: [1, 2, 3, 4].map((n) => ({ projectID: n * 10, fileID: n })) }))]);
    const r = await s.mp.importArchive(file, {});
    assert.deepEqual(r.failed.map((f) => f.title).sort(), ['CurseForge 40', 'Gone', 'bad.jar']);
    assert.deepEqual(
      fs.readdirSync(path.join(s.data, 'instances', r.id, 'minecraft', 'mods')).filter((n) => n.endsWith('.jar')),
      ['good.jar'],
    );
  } finally {
    Object.assign(curseforge, { filesByIds, mods });
  }
});

test('an update whose new version lists a file CurseForge no longer gives keeps the one installed', async () => {
  const s = await setup();
  const { filesByIds, mods } = curseforge;
  const fv = (id, projectId, name) => ({ id, projectId, name: id, type: 'release', loaders: [], gameVersions: [], files: [{ filename: name, url: `https://edge.forgecdn.net/${name}`, hashes: {} }] });
  const known = [fv('1', '10', 'a-1.jar'), fv('2', '20', 'b-1.jar'), fv('11', '10', 'a-2.jar')];
  curseforge.filesByIds = async (ids) => known.filter((f) => ids.map(String).includes(f.id));
  curseforge.mods = async (ids) =>
    [
      { id: '10', title: 'A', slug: 'a', classId: 6 },
      { id: '20', title: 'B', slug: 'b', classId: 6 },
    ].filter((m) => ids.map(String).includes(m.id));
  const pack = async (n, files) => {
    const file = path.join(fs.mkdtempSync(path.join(s.tmp, 'dl-')), 'p.zip');
    await zip.writeZip(file, [json('manifest.json', curse({ files }))]);
    return { file, format: 'curseforge', managed: { id: '99', versionId: `v${n}`, versionName: `${n}` }, managedType: 'flame' };
  };
  try {
    s.mp.fetchPack = async ({ versionId }) =>
      versionId === 'v2'
        ? pack(2, [
            { projectID: 10, fileID: 11 },
            { projectID: 20, fileID: 22 },
          ])
        : pack(1, [
            { projectID: 10, fileID: 1 },
            { projectID: 20, fileID: 2 },
          ]);
    const { id } = await s.mp.install({ source: 'curseforge', projectId: '99', versionId: 'v1' });
    const mods2 = () =>
      fs
        .readdirSync(path.join(s.data, 'instances', id, 'minecraft', 'mods'))
        .filter((n) => n.endsWith('.jar'))
        .sort();
    assert.deepEqual(mods2(), ['a-1.jar', 'b-1.jar']);
    const r = await s.mp.update(id, 'v2');
    assert.deepEqual(mods2(), ['a-2.jar', 'b-1.jar']);
    assert.deepEqual(
      r.failed.map((f) => f.title),
      ['B'],
    );
    assert.deepEqual(r.kept, ['b-1.jar']);
    const rec = JSON.parse(fs.readFileSync(path.join(s.data, 'instances', id, packupdate.RECORD), 'utf8'));
    assert.deepEqual(rec.files.map((f) => f.rel).sort(), ['mods/a-2.jar', 'mods/b-1.jar']);
  } finally {
    Object.assign(curseforge, { filesByIds, mods });
  }
});

test('NeoForge’s version in a CurseForge pack: with its Minecraft or without', async () => {
  const s = await setup();
  const versionOf = async (id, mc) => {
    const file = path.join(s.tmp, `${id}.zip`);
    await zip.writeZip(file, [json('manifest.json', curse({ minecraft: { version: mc, modLoaders: [{ id, primary: true }] } }))]);
    const plan = await packupdate.planOf({ file, format: 'curseforge' });
    const r = await s.mp.importArchive(file, {});
    const inst = await s.instances.get(r.id);
    assert.deepEqual([inst.loader.id, inst.loader.version], [plan.loader, plan.loaderVersion]);
    return { id: r.id, v: inst.loader.version };
  };
  const first = await versionOf('neoforge-1.20.1-47.1.106', '1.20.1');
  assert.equal(first.v, '47.1.106');
  assert.equal((await versionOf('neoforge-21.1.73', '1.21.1')).v, '21.1.73');
  assert.equal((await versionOf('forge-1.20.1-47.2.0', '1.20.1')).v, '47.2.0');
  // and exported, it is read back the same
  const out = path.join(s.tmp, 'out.zip');
  await s.mp.exportCurseZip(first.id, out, { name: 'Out' });
  assert.equal(JSON.parse(await zip.readEntry(out, 'manifest.json')).minecraft.modLoaders[0].id, 'neoforge-1.20.1-47.1.106');
  const again = await s.instances.get((await s.mp.importArchive(out, {})).id);
  assert.equal(again.loader.version, '47.1.106');
});

test('a game does not start while its pack is being updated; an update left half done is undone first', async () => {
  const s = await setup();
  const [file] = await packs(s.tmp);
  const { id } = await s.mp.importArchive(file, {});
  await s.instances.setSettings(id, { ManagedPackID: 'x', ManagedPackVersionID: 'v1' });
  const root = path.join(s.data, 'instances', id);
  await s.mp.beforeStart(id);
  let go;
  s.mp.fetchPack = () => new Promise((_, reject) => (go = () => reject(new Error('no'))));
  const updating = s.mp.update(id, 'v2');
  await assert.rejects(s.mp.beforeStart(id), /se está actualizando/);
  while (!go) await new Promise((r) => setTimeout(r, 5));
  go();
  await assert.rejects(updating, /no/);
  // Havi Hub was closed in the middle of one
  fs.mkdirSync(path.join(root, packupdate.WORK), { recursive: true });
  fs.mkdirSync(path.join(root, packupdate.BACKUP, 'mods'), { recursive: true });
  fs.writeFileSync(path.join(root, packupdate.BACKUP, 'mods', 'a.jar'), 'a');
  fs.writeFileSync(path.join(root, packupdate.WORK, 'journal.json'), JSON.stringify({ moved: ['mods/a.jar'], added: [] }));
  await Promise.all([s.mp.beforeStart(id), s.mp.beforeStart(id)]);
  assert.equal(fs.readFileSync(path.join(root, 'minecraft', 'mods', 'a.jar'), 'utf8'), 'a');
  assert.equal(fs.existsSync(path.join(root, packupdate.WORK)), false);
});

test('a CurseForge pack that arrives changed is not installed', async () => {
  const s = await setup();
  const { file } = curseforge;
  curseforge.file = async () => ({ id: '5', name: 'v5', files: [{ filename: 'p.zip', url: 'https://edge.forgecdn.net/p.zip', hashes: { sha1: 'a'.repeat(40) } }] });
  try {
    await assert.rejects(s.mp.install({ source: 'curseforge', projectId: '99', versionId: '5' }), (e) => e.code === 'HASH_MISMATCH');
    assert.deepEqual(s.folders(), []);
  } finally {
    curseforge.file = file;
  }
});
