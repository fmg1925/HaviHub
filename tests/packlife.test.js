// The life of a modpack's profile with the real services (Modpacks, Instances,
// the tasks) and Modrinth's and packwiz's answers made here: installed,
// changed by the person, updated, cancelled, several at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('../src/main/util/http');
const zip = require('../src/main/util/zip');
const { Modpacks } = require('../src/main/platforms/modpacks');
const { modrinth } = require('../src/main/platforms/modrinth');
const { Instances } = require('../src/main/prism/instances');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { TaskManager } = require('../src/main/tasks');

const digest = (algo, b) => crypto.createHash(algo).update(b).digest('hex');
const sha1 = (b) => digest('sha1', b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-packlife-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
for (const k of ['version', 'versions', 'versionsByHash', 'projects']) {
  const was = modrinth[k];
  test.after(() => (modrinth[k] = was));
}

// versions: { v1: { files: { 'mods/a.jar': [content, project] }, overrides: { path: content } } }
async function world(versions = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'w-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(path.join(data, 'instances'), { recursive: true });
  const cfg = new AppConfig(path.join(dir, 'ud'));
  await cfg.load();
  const ctx = new PrismContext(data, null);
  const instances = new Instances(ctx, cfg);
  const tasks = new TaskManager(() => {});
  const mp = new Modpacks({ ctxProvider: () => ctx, instances, tasks, appConfig: cfg, emit() {} });
  const w = { dir, data, ctx, instances, tasks, mp, hook: null, site: new Map(), versions: [] };
  const project = {};
  for (const [id, v] of Object.entries(versions)) {
    const files = Object.entries(v.files || {}).map(([p, [content, proj]]) => {
      const url = `https://cdn.modrinth.com/${id}/${encodeURIComponent(p)}`;
      w.site.set(url, Buffer.from(content));
      project[sha1(content)] = proj;
      return { path: p, hashes: { sha1: sha1(content) }, downloads: [url], fileSize: content.length };
    });
    const index = { formatVersion: 1, game: 'minecraft', versionId: id, name: 'Pack', dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.16.0' }, files };
    const file = path.join(dir, `${id}.mrpack`);
    await zip.writeZip(file, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify(index)) }, ...Object.entries(v.overrides || {}).map(([n, c]) => ({ name: `overrides/${n}`, buffer: Buffer.from(c) }))]);
    const bytes = fs.readFileSync(file);
    const url = `https://cdn.modrinth.com/pack/${id}.mrpack`;
    w.site.set(url, bytes);
    w.versions.push({ id, versionNumber: id, name: id, date: `2026-01-0${w.versions.length + 1}T00:00:00Z`, type: 'release', gameVersions: ['1.21.1'], files: [{ primary: true, url, filename: `${id}.mrpack`, hashes: { sha1: sha1(bytes) } }] });
  }
  modrinth.version = async (id) => w.versions.find((v) => v.id === id);
  modrinth.versions = async () => [...w.versions];
  modrinth.versionsByHash = async (hashes) => Object.fromEntries(hashes.filter((h) => project[h]).map((h) => [h, { projectId: project[h], id: 'x' }]));
  modrinth.projects = async () => [];
  http.setFetch(async (url) => {
    const r = w.hook && (await w.hook(url));
    if (r) return r;
    const b = w.site.get(url);
    return b ? new Response(b) : new Response('{}', { status: 404 });
  });
  w.folders = () => fs.readdirSync(path.join(data, 'instances')).filter((n) => n !== 'instgroups.json');
  w.game = (id) => path.join(data, 'instances', id, 'minecraft');
  w.mods = (id) =>
    fs
      .readdirSync(path.join(w.game(id), 'mods'))
      .filter((n) => /\.jar(\.disabled)?$/.test(n))
      .sort();
  w.install = (versionId, opts) => mp.install({ source: 'modrinth', projectId: 'proj', versionId, name: 'Pack', ...opts });
  return w;
}
const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`mods/m${i}.jar`, [`m${i}`, `P${i}`]]));

// a packwiz pack's web page, published at w.site
function publish(w, version, mods) {
  const base = 'https://pack.example/';
  let index = 'hash-format = "sha256"\n';
  for (const [name, v] of Object.entries(mods)) {
    const jar = `${name}-${v}.jar`;
    const meta = `name = "${name}"\nfilename = "${jar}"\nside = "both"\n${v === 'locked' ? '' : `[download]\nurl = "${base}dl/${jar}"\nhash-format = "sha256"\nhash = "${digest('sha256', jar)}"\n`}`;
    w.site.set(`${base}dl/${jar}`, Buffer.from(jar));
    w.site.set(`${base}mods/${name}.pw.toml`, Buffer.from(meta));
    index += `[[files]]\nfile = "mods/${name}.pw.toml"\nhash = "${digest('sha256', meta)}"\nmetafile = true\n`;
  }
  w.site.set(`${base}index.toml`, Buffer.from(index));
  w.site.set(`${base}pack.toml`, Buffer.from(`name = "Pw"\nversion = "${version}"\npack-format = "packwiz:1.1.0"\n[index]\nfile = "index.toml"\nhash-format = "sha256"\nhash = "${digest('sha256', index)}"\n[versions]\nminecraft = "1.21.1"\nfabric = "0.16.0"\n`));
  return `${base}pack.toml`;
}

test('packwiz: a mod whose description does not download is not taken for one that is gone', async () => {
  const w = await world();
  const url = publish(w, '1', { sodium: 1, lithium: 1, create: 1 });
  const { id } = await w.mp.install({ source: 'packwiz', projectId: url, name: 'Pw' });
  const was = ['create-1.jar', 'lithium-1.jar', 'sodium-1.jar'];
  assert.deepEqual(w.mods(id), was);
  publish(w, '2', { sodium: 2, lithium: 1, create: 1 });
  const { latest } = await w.mp.checkUpdate(id);
  w.hook = (u) => (u.endsWith('create.pw.toml') ? new Response('busy', { status: 410 }) : null);
  // (looked at first: what was read then is not used again)
  await w.mp.contents({ source: 'packwiz', projectId: url, versionId: latest.id });
  await assert.rejects(w.mp.update(id, latest.id), /No se pudieron descargar 1 archivos \(create\)/);
  assert.deepEqual(w.mods(id), was);
  w.hook = null;
  assert.deepEqual((await w.mp.update(id, latest.id)).failed, []);
  assert.deepEqual(w.mods(id), ['create-1.jar', 'lithium-1.jar', 'sodium-2.jar']);
  // one that can never be downloaded from here: the one it has stays, and it is said
  publish(w, '3', { sodium: 3, lithium: 1, create: 'locked' });
  const r = await w.mp.update(id, (await w.mp.checkUpdate(id)).latest.id);
  assert.deepEqual(w.mods(id), ['create-1.jar', 'lithium-1.jar', 'sodium-3.jar']);
  assert.deepEqual(r.failed, [{ title: 'mods/create.pw.toml', reason: { text: 'No dice de dónde descargarlo' } }]);
});

test('several packs installed or updated at once: each has its own file to the end', async () => {
  const pack = { files: many(6), overrides: { 'config/a.toml': '1' } };
  let w = await world({ A: pack, B: pack, C: pack, D: pack });
  w.hook = async (u) => void (/mods/.test(u) && (await sleep(60)));
  const all = [];
  for (const v of 'ABCD') {
    all.push(w.install(v, { projectId: `proj-${v}`, name: `Pack ${v}` }));
    await sleep(20);
  }
  assert.deepEqual((await Promise.all(all)).map((r) => r.failed.length), [0, 0, 0, 0]);
  // two profiles of one pack, updated at the same time
  w = await world({ v1: pack, v2: { files: { ...pack.files, 'mods/y.jar': ['y', 'Y'], 'mods/z.jar': ['z', 'Z'] }, overrides: { 'config/a.toml': '2' } } });
  const ids = [(await w.install('v1')).id, (await w.install('v1')).id];
  w.hook = async (u) => void (/v2.*mods/.test(u) && (await sleep(120)));
  const one = w.mp.update(ids[0], 'v2');
  await sleep(60);
  await Promise.all([one, w.mp.update(ids[1], 'v2')]);
  for (const id of ids) assert.equal(w.mods(id).length, 8);
});

test('the name a platform gives a pack file is not a path', async () => {
  const w = await world({ v1: { overrides: { 'config/a.toml': '1' } } });
  const box = path.join(w.dir, 'temp');
  fs.mkdirSync(box);
  fs.writeFileSync(path.join(box, 'other-program.txt'), 'x');
  const real = os.tmpdir;
  os.tmpdir = () => box;
  try {
    for (const name of ['../v1.mrpack', '../../v1.mrpack', 'a:b?.mrpack', '..']) {
      w.versions[0].files[0].filename = name;
      await w.install('v1');
      assert.deepEqual(fs.readdirSync(box), ['other-program.txt'], name);
    }
  } finally {
    os.tmpdir = real;
  }
});

test('what was turned off or left out of the pack’s own folders stays so in its next versions', async () => {
  const own = { 'mods/off.jar': 'O', 'mods/out.jar': 'X', 'config/a.toml': '1' };
  const w = await world({
    v1: { files: { 'mods/b-1.jar': ['b1', 'B'] }, overrides: own },
    v2: { files: { 'mods/b-2.jar': ['b2', 'B'] }, overrides: { ...own, 'mods/off.jar': 'O2', 'config/a.toml': '2' } },
    v3: { files: { 'mods/b-2.jar': ['b2', 'B'] }, overrides: { 'mods/off-3.jar': 'O3', 'mods/out-3.jar': 'X3', 'mods/new.jar': 'N' } },
  });
  const { id } = await w.install('v1', { exclude: ['o:mods/out.jar'] });
  const mods = path.join(w.game(id), 'mods');
  assert.deepEqual(w.mods(id), ['b-1.jar', 'off.jar']);
  fs.renameSync(path.join(mods, 'off.jar'), path.join(mods, 'off.jar.disabled'));
  await w.mp.update(id, 'v2');
  assert.deepEqual(w.mods(id), ['b-2.jar', 'off.jar.disabled']);
  assert.equal(fs.readFileSync(path.join(mods, 'off.jar.disabled'), 'utf8'), 'O2');
  assert.equal(fs.readFileSync(path.join(w.game(id), 'config', 'a.toml'), 'utf8'), '2');
  await w.mp.update(id, 'v3');
  assert.deepEqual(w.mods(id), ['b-2.jar', 'new.jar', 'off-3.jar.disabled']);
  // back to the first one: it is still left out
  await w.mp.update(id, 'v1');
  assert.deepEqual(w.mods(id), ['b-1.jar', 'off.jar.disabled']);
});

// a mod updated by the person: its new file, and the metadata the platforms leave
function updateMod(w, id, from, to, project) {
  const mods = path.join(w.game(id), 'mods');
  fs.rmSync(path.join(mods, from));
  fs.writeFileSync(path.join(mods, to), to);
  const name = to.replace(/[-.].*/, '');
  fs.mkdirSync(path.join(mods, '.index'), { recursive: true });
  fs.writeFileSync(path.join(mods, '.index', `${name}.pw.toml`), `filename = '${to.replace(/\.disabled$/, '')}'\nname = '${name}'\nside = 'both'\n[download]\nhash = 'x'\nhash-format = 'sha1'\nmode = 'url'\nurl = 'https://cdn.modrinth.com/x'\n[update.modrinth]\nmod-id = '${project}'\nversion = 'v'\n`);
}

test('a mod of the pack that the person updated is not there twice after the pack’s update', async () => {
  const versions = {
    v1: { files: { 'mods/sodium-0.5.0.jar': ['s50', 'SOD'], 'mods/b-1.jar': ['b1', 'B'], 'mods/off-1.jar': ['o1', 'OFF'] }, overrides: { 'mods/carried-1.jar': 'c1' } },
    v2: { files: { 'mods/sodium-0.5.8.jar': ['s58', 'SOD'], 'mods/b-2.jar': ['b2', 'B'], 'mods/off-2.jar': ['o2', 'OFF'] }, overrides: { 'mods/carried-1.jar': 'c1' } },
  };
  let w = await world(versions);
  let { id } = await w.install('v1');
  const change = () => {
    updateMod(w, id, 'sodium-0.5.0.jar', 'sodium-0.6.0.jar', 'SOD');
    updateMod(w, id, 'off-1.jar', 'off-3.jar.disabled', 'OFF');
    updateMod(w, id, 'carried-1.jar', 'carried-2.jar', 'CAR');
    fs.writeFileSync(path.join(w.game(id), 'mods', 'mine-1.jar'), 'mine');
  };
  change();
  await w.mp.update(id, 'v2');
  assert.deepEqual(w.mods(id), ['b-2.jar', 'carried-1.jar', 'mine-1.jar', 'off-2.jar.disabled', 'sodium-0.5.8.jar']);
  const backup = path.join(w.data, 'instances', id, '.havihub-pack-backup', 'mods');
  for (const n of ['sodium-0.6.0.jar', 'off-3.jar.disabled', 'carried-2.jar', '.index/sodium.pw.toml']) assert.ok(fs.existsSync(path.join(backup, n)), n);
  // pinned, the person's stays and the pack's doesn't go in
  w = await world(versions);
  ({ id } = await w.install('v1'));
  change();
  fs.writeFileSync(path.join(w.game(id), 'mods', '.index', 'havihub-locked.json'), JSON.stringify(['sodium-0.6.0.jar', 'carried-2.jar']));
  const r = await w.mp.update(id, 'v2');
  assert.deepEqual(w.mods(id), ['b-2.jar', 'carried-2.jar', 'mine-1.jar', 'off-2.jar.disabled', 'sodium-0.6.0.jar']);
  assert.deepEqual(r.kept.sort(), ['carried-2.jar', 'sodium-0.6.0.jar']);
});

test('Cancel while the new version is put in leaves the old one whole; once it is in, it can not be cancelled', async () => {
  const w = await world({
    v1: { files: { 'mods/a-1.jar': ['a1', 'A'] }, overrides: { 'config/a.toml': '1' } },
    v2: { files: { 'mods/a-2.jar': ['a2', 'A'] }, overrides: { 'config/a.toml': '2', 'config/b.toml': '2' } },
  });
  const { id } = await w.install('v1');
  const extract = zip.extractPrefix;
  zip.extractPrefix = async (...a) => {
    w.tasks.cancel(w.tasks.running()[0].id);
    return extract(...a);
  };
  try {
    await assert.rejects(w.mp.update(id, 'v2'), (e) => e.code === 'CANCELLED');
  } finally {
    zip.extractPrefix = extract;
  }
  assert.deepEqual(w.mods(id), ['a-1.jar']);
  assert.equal(fs.readFileSync(path.join(w.game(id), 'config', 'a.toml'), 'utf8'), '1');
  assert.equal((await w.instances.get(id)).managed.versionId, 'v1');
  // too late
  const set = w.instances.setSettings;
  w.instances.setSettings = async (...a) => {
    assert.equal(await w.tasks.cancel(w.tasks.running()[0].id), false);
    return set.apply(w.instances, a);
  };
  await w.mp.update(id, 'v2');
  assert.deepEqual(w.mods(id), ['a-2.jar']);
  assert.equal(w.tasks.list()[0].status, 'done');
});

test('a pack that lost its connection says what to ask for again; with nothing at all, it is not installed', async () => {
  const w = await world({ v1: { files: many(6), overrides: { 'config/a.toml': '1' } } });
  let left = 4;
  const drops = (u) => {
    if (/mods/.test(u) && --left < 0) throw new Error('net::ERR_INTERNET_DISCONNECTED');
  };
  w.hook = drops;
  const r = await w.install('v1');
  assert.deepEqual([w.mods(r.id).length, r.failed.length, r.retry], [4, 2, 'v1']);
  // one of them comes now
  left = 1;
  const again = await w.mp.update(r.id, r.retry);
  assert.deepEqual([w.mods(r.id).length, again.failed.length, again.retry], [5, 1, 'v1']);
  // none: the profile stays as it was
  await assert.rejects(w.mp.update(r.id, 'v1'), /quedó como estaba/);
  assert.equal(w.mods(r.id).length, 5);
  w.hook = null;
  const last = await w.mp.update(r.id, 'v1');
  assert.deepEqual([w.mods(r.id).length, last.failed.length, last.retry], [6, 0, undefined]);
  // gone for good: nothing to ask for again, and the rest is a modpack
  w.hook = (u) => (/m0/.test(u) ? new Response('', { status: 404 }) : null);
  const gone = await w.install('v1');
  assert.deepEqual([gone.failed.length, gone.retry], [1, undefined]);
  const was = w.folders();
  left = 0;
  w.hook = drops;
  await assert.rejects(w.install('v1'), /Revisa tu internet/);
  assert.deepEqual(w.folders(), was);
  // nor on a full disk
  w.hook = null;
  const { download } = http;
  http.download = async (u, ...a) => {
    if (/m3/.test(u)) throw Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' });
    return download(u, ...a);
  };
  try {
    await assert.rejects(w.install('v1'), /No hay espacio/);
  } finally {
    http.download = download;
  }
  assert.deepEqual(w.folders(), was);
});
