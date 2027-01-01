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
const { UserError } = require('../src/shared/usertext');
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
  return { tmp, data, ctx, instances, mp, folders };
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

test('Cancel while a big pack is unpacked stops it, and nothing of it stays', async () => {
  const s = await setup();
  // (a first file that takes longer than Cancel waits; many more after it)
  const items = Array.from({ length: 30 }, (_, i) => ({ name: `config/${i}.toml`, buffer: Buffer.from('x') }));
  const mr = path.join(s.tmp, 'big.mrpack');
  await zip.writeZip(mr, [json('modrinth.index.json', { name: 'Pack', dependencies: { minecraft: '1.21.1' }, files: [] }), ...items.map((i) => ({ ...i, name: `overrides/${i.name}` }))]);
  const prism = path.join(s.tmp, 'big.zip');
  await zip.writeZip(prism, [{ name: 'Mio/instance.cfg', buffer: Buffer.from('[General]\nname=Mio\n') }, ...items.map((i) => ({ ...i, name: `Mio/minecraft/${i.name}` }))]);
  const extract = zip.extractPrefix;
  let taken = 0;
  zip.extractPrefix = (f, prefix, dest, o = {}) =>
    extract(f, prefix, dest, {
      ...o,
      accept: async (rel) => {
        if (o.accept && !(await o.accept(rel))) return false;
        if (rel.includes('config/') && ++taken === 1) {
          s.mp.tasks.cancel(s.mp.tasks.running()[0].id);
          await new Promise((r) => setTimeout(r, 3300));
        }
        return true;
      },
    });
  try {
    for (const file of [mr, prism]) {
      taken = 0;
      await assert.rejects(s.mp.importArchive(file, {}), (e) => e.code === 'CANCELLED');
      assert.equal(taken, 1, 'it stops at the next file');
      assert.deepEqual(s.folders(), []);
    }
  } finally {
    zip.extractPrefix = extract;
  }
});

test('a profile half made when Havi Hub closed goes at the next start; one that was played stays', async () => {
  const s = await setup();
  const unfinished = require('../src/main/prism/unfinished');
  const extract = zip.extractPrefix;
  const files = await packs(s.tmp);
  const half = path.join(s.data, 'instances', 'Pack');
  try {
    for (const file of files) {
      // closed while it unpacks: from here on that Havi Hub does nothing more
      const unpacking = new Promise((began) => (zip.extractPrefix = () => new Promise(() => began())));
      s.mp.importArchive(file, { group: 'G' });
      await unpacking;
      assert.equal(s.folders().length, 1);
      assert.equal(await unfinished.clean(s.ctx), 1);
      assert.deepEqual(s.folders(), []);
    }
  } finally {
    zip.extractPrefix = extract;
  }
  // played meanwhile in Prism Launcher: it has a world of its own
  fs.mkdirSync(path.join(half, 'minecraft', 'saves', 'Mine'), { recursive: true });
  fs.mkdirSync(path.join(half, 'minecraft', 'saves', 'Theirs'), { recursive: true });
  await unfinished.begin(half, { worlds: ['Theirs'] });
  assert.equal(await unfinished.clean(s.ctx), 0);
  assert.equal(await unfinished.isUnfinished(half), false);
  // the same with only the world the pack brings
  fs.rmSync(path.join(half, 'minecraft', 'saves', 'Mine'), { recursive: true });
  await unfinished.begin(half, { worlds: ['Theirs'] });
  assert.equal(await unfinished.clean(s.ctx), 1);
  // and a whole one has no note
  const { id } = await s.mp.importArchive(files[0], {});
  assert.equal(await unfinished.clean(s.ctx), 0);
  assert.deepEqual(s.folders(), [id]);
});

test('a pack being installed can not be played yet, and deleting it stops the install', async () => {
  const s = await setup();
  const [file] = await packs(s.tmp);
  const extract = zip.extractPrefix;
  let go;
  let began;
  const at = new Promise((r) => (began = r));
  zip.extractPrefix = async (...a) => {
    began();
    await new Promise((r) => (go = r));
    return extract(...a);
  };
  try {
    const installing = s.mp.importArchive(file, {});
    installing.catch(() => {});
    await at;
    const [id] = s.folders();
    await assert.rejects(s.mp.beforeStart(id), /todavía se está instalando/);
    const stopped = s.mp.stopMaking(id);
    go();
    await stopped;
    await assert.rejects(installing, (e) => e.code === 'CANCELLED');
    assert.deepEqual(s.folders(), []);
    zip.extractPrefix = extract;
    const done = await s.mp.importArchive(file, {});
    await s.mp.beforeStart(done.id);
  } finally {
    zip.extractPrefix = extract;
  }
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

test('a damaged file, or one that is no modpack, is said in plain words and leaves nothing', async () => {
  const s = await setup();
  const [mr] = await packs(s.tmp);
  const at = (n, data) => (fs.writeFileSync(path.join(s.tmp, n), data), path.join(s.tmp, n));
  const whole = fs.readFileSync(mr);
  const bad = [at('half.mrpack', whole.subarray(0, whole.length / 2)), at('empty.zip', ''), at('page.zip', '<html>not found</html>')];
  const pack = async (n, name, text) => {
    const file = path.join(s.tmp, n);
    await zip.writeZip(file, [{ name, buffer: Buffer.from(text) }]);
    bad.push(file);
  };
  await pack('1.mrpack', 'modrinth.index.json', '{oops');
  await pack('2.mrpack', 'modrinth.index.json', 'null');
  await pack('3.mrpack', 'modrinth.index.json', '{"files":{"a":1}}');
  await pack('4.zip', 'manifest.json', '[]');
  await pack('5.zip', 'manifest.json', '{"files":"x"}');
  for (const file of bad) {
    await assert.rejects(
      s.mp.archiveLaunchSettings(file).then(() => s.mp.importArchive(file, {})),
      (e) => e instanceof UserError && /dañado|no es un modpack/.test(e.message),
      path.basename(file),
    );
  }
  assert.deepEqual(s.folders(), []);
  // odd, and still a pack
  const odd = path.join(s.tmp, 'odd.mrpack');
  await zip.writeZip(odd, [{ name: 'modrinth.index.json', buffer: Buffer.from('\ufeff{"dependencies":{"minecraft":"1.21.1"},"files":[null,3]}') }]);
  assert.ok((await s.mp.importArchive(odd, {})).id);
});

test('files left out of an import for their name are said', async () => {
  const s = await setup();
  const odd = ['config/srv:25565.json', 'config/aux.toml'].map((n) => ({ name: n, buffer: Buffer.from('x') }));
  const under = (prefix) => [...odd, { name: 'config/fine.toml', buffer: Buffer.from('x') }].map((i) => ({ ...i, name: prefix + i.name }));
  const at = (n) => path.join(s.tmp, n);
  await zip.writeZip(at('a.mrpack'), [json('modrinth.index.json', { name: 'A', dependencies: { minecraft: '1.21.1' }, files: [] }), ...under('overrides/')]);
  await zip.writeZip(at('b.zip'), [json('manifest.json', curse()), ...under('overrides/')]);
  await zip.writeZip(at('c.zip'), [{ name: 'Mio/instance.cfg', buffer: Buffer.from('[General]\nname=Mio\n') }, ...under('Mio/minecraft/')]);
  for (const n of ['a.mrpack', 'b.zip', 'c.zip']) {
    const r = await s.mp.importArchive(at(n), {});
    assert.deepEqual(r.failed.map((f) => path.posix.basename(f.title)).sort(), ['aux.toml', 'srv:25565.json'], n);
    assert.deepEqual(fs.readdirSync(path.join(s.data, 'instances', r.id, 'minecraft', 'config')), ['fine.toml']);
  }
});

test('a loader the format can not carry is said, on the way out and on the way in; what is off goes too', async () => {
  const s = await setup();
  const at = (n) => path.join(s.tmp, n);
  const old = await s.instances.create({ name: 'Old', mcVersion: '1.8.9' });
  const file = path.join(s.data, 'instances', old, 'mmc-pack.json');
  const pack = JSON.parse(fs.readFileSync(file, 'utf8'));
  pack.components.push({ uid: 'net.legacyfabric.fabric-loader', version: '0.16.0' });
  fs.writeFileSync(file, JSON.stringify(pack));
  await assert.rejects(s.mp.exportMrpack(old, at('a.mrpack')), /no puede llevar Legacy Fabric/);
  await assert.rejects(s.mp.exportCurseZip(old, at('a.zip')), /no puede llevar Legacy Fabric/);
  await zip.writeZip(at('b.zip'), [json('manifest.json', curse({ minecraft: { version: '1.7.10', modLoaders: [{ id: 'rift-1.0', primary: true }] } }))]);
  await zip.writeZip(at('b.mrpack'), [json('modrinth.index.json', { name: 'B', dependencies: { minecraft: '1.7.10', rift: '1.0' }, files: [] })]);
  assert.deepEqual((await s.mp.importArchive(at('b.zip'), {})).failed.map((f) => f.title), ['rift-1.0']);
  assert.deepEqual((await s.mp.importArchive(at('b.mrpack'), {})).failed.map((f) => f.title), ['rift']);
  // a CurseForge mod turned off
  const id = await s.instances.create({ name: 'C', mcVersion: '1.21.1' });
  const mods = path.join(s.data, 'instances', id, 'minecraft', 'mods');
  fs.mkdirSync(path.join(mods, '.index'), { recursive: true });
  fs.writeFileSync(path.join(mods, 'off.jar.disabled'), 'off');
  fs.writeFileSync(path.join(mods, '.index', 'off.pw.toml'), "filename = 'off.jar'\nname = 'Off'\n[download]\nhash = 'x'\nhash-format = 'sha1'\nmode = 'metadata:curseforge'\n[update.curseforge]\nfile-id = 5\nproject-id = 6\n");
  await s.mp.exportCurseZip(id, at('c.zip'));
  assert.deepEqual(JSON.parse(await zip.readEntry(at('c.zip'), 'manifest.json')).files, []);
  const back = await s.mp.importArchive(at('c.zip'), {});
  assert.deepEqual(fs.readdirSync(path.join(s.data, 'instances', back.id, 'minecraft', 'mods')), ['off.jar.disabled']);
});

test('a pack or a profile with something that is not text where its versions go: text is what the list gets', async () => {
  const s = await setup();
  const at = (n) => path.join(s.tmp, n);
  const odd = { a: 1 };
  await zip.writeZip(at('a.zip'), [{ name: 'Mio/instance.cfg', buffer: Buffer.from('[General]\nname=Mio\n') }, json('Mio/mmc-pack.json', { components: [{ uid: 'net.minecraft', version: odd, cachedVersion: '1.21.1' }, { uid: 'net.fabricmc.fabric-loader', version: [odd] }] })]);
  await s.mp.importArchive(at('a.zip'), {});
  await zip.writeZip(at('b.mrpack'), [json('modrinth.index.json', { name: odd, dependencies: { minecraft: odd }, files: [] })]);
  await zip.writeZip(at('b.zip'), [json('manifest.json', curse({ name: odd, minecraft: { version: odd } }))]);
  await assert.rejects(s.mp.importArchive(at('b.mrpack'), {}), /Falta la versión de Minecraft/);
  await assert.rejects(s.mp.importArchive(at('b.zip'), {}), /Falta la versión de Minecraft/);
  await zip.writeZip(at('c.mrpack'), [json('modrinth.index.json', { name: odd, dependencies: { minecraft: '1.21.1', forge: odd }, files: [] })]);
  await s.mp.importArchive(at('c.mrpack'), {});
  const { instances } = await s.instances.list();
  assert.equal(instances.length, 2);
  for (const i of instances) {
    assert.deepEqual([i.broken, i.mcVersion], [undefined, '1.21.1']);
    assert.ok(!i.loader || i.loader.version === '');
  }
  assert.ok(instances.some((i) => i.name === 'c'));
});

test('what a pack with thousands of mods in its own folders brings is known without stopping the window', async () => {
  const s = await setup();
  const file = path.join(s.tmp, 'big.mrpack');
  await zip.writeZip(file, [json('modrinth.index.json', { name: 'P', dependencies: { minecraft: '1.21.1' }, files: [] }), ...Array.from({ length: 20000 }, (_, i) => ({ name: `overrides/mods/m${i}.jar`, buffer: Buffer.from('x') }))]);
  let longest = 0;
  let last = Date.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, Date.now() - last);
    last = Date.now();
  }, 10);
  const { entries } = await s.mp.contents({ file });
  clearInterval(beat);
  longest = Math.max(longest, Date.now() - last);
  assert.equal(entries.length, 20000);
  assert.ok(longest < 1500, `stopped for ${longest} ms`);
});
