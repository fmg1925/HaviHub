// A mod's update: the old file stays until the new one is here, whatever fails
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('../src/main/util/http');
const { Platforms } = require('../src/main/platforms/unified');
const { Content, readMetadata } = require('../src/main/prism/content');
const { Instances } = require('../src/main/prism/instances');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { TaskManager } = require('../src/main/tasks');
const store = require('../src/main/contentStore');
const { setKeyProvider, normalizeFile } = require('../src/main/platforms/curseforge');
const { isSameProject } = require('../src/shared/sameProject');

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
let versions;
let files;
let others = {}; // more projects: id → { title, versions }
let cf = null; // CurseForge: path → data
const V = (id, num, date, file, body, type = 'release') => ({
  id,
  project_id: 'P',
  version_number: num,
  name: num,
  version_type: type,
  date_published: date,
  loaders: ['fabric'],
  game_versions: ['1.21'],
  dependencies: [],
  files: [{ filename: file, url: `https://cdn.modrinth.com/${id}`, primary: true, size: body.length, hashes: { sha1: sha1(body) } }],
  _b: body,
});
http.setFetch(async (u, o) => {
  if (cf && /curseforge/.test(u)) {
    const hit = Object.entries(cf).find(([k]) => u.includes(k));
    return hit ? Response.json({ data: hit[1] }) : new Response('{}', { status: 404 });
  }
  if (/version_files\/update$/.test(u)) return Response.json(Object.fromEntries(JSON.parse(o.body).hashes.map((h) => [h, versions[0]])));
  if (/project\/P\/version/.test(u)) return Response.json(versions);
  if (/projects\?/.test(u)) {
    const project = (id, title, slug) => ({ id, slug, title, project_type: 'mod', client_side: 'required', server_side: 'required' });
    const ids = JSON.parse(new URL(u).searchParams.get('ids'));
    return Response.json(ids.map((id) => (others[id] ? project(id, others[id].title, id.toLowerCase()) : project('P', 'My Mod', 'mymod'))));
  }
  const all = [...versions, ...Object.values(others).flatMap((x) => x.versions)];
  const q = /project\/(\w+)\/version/.exec(u);
  if (q && others[q[1]]) return Response.json(others[q[1]].versions);
  const m = /\/version\/(\w+)$/.exec(u);
  if (m) return all.some((v) => v.id === m[1]) ? Response.json(all.find((v) => v.id === m[1])) : new Response('{}', { status: 404 });
  const f = all.find((v) => u.endsWith(`com/${v.id}`));
  if (f) return files(f);
  return new Response('{}', { status: 404 });
});
const one = () => V('v1', '1', '2025-01-01', 'mymod-1.jar', 'one');
const two = () => V('v2', '2', '2025-02-01', 'mymod-2.jar', 'two');
const toV2 = { source: 'modrinth', projectId: 'P', versionId: 'v2' };

async function setup(first) {
  others = {};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-replace-'));
  const data = path.join(tmp, 'data');
  fs.mkdirSync(path.join(data, 'instances'), { recursive: true });
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  const inst = new Instances(new PrismContext(data, null), cfg);
  const content = new Content(inst, path.join(tmp, 'c'));
  store.configure({ root: () => data, enabled: () => true, busy: () => false });
  setKeyProvider(() => (cf ? 'k' : ''));
  const p = new Platforms({ instances: inst, content, tasks: new TaskManager(() => {}), appConfig: cfg, emit() {} });
  const id = await inst.create({ name: 'A', mcVersion: '1.21', loader: 'fabric', loaderVersion: '1' });
  files = (v) => new Response(v._b);
  versions = [first];
  if (first) await p.install({ source: 'modrinth', projectId: 'P', instanceId: id, type: 'mod' });
  const mods = path.join(data, 'instances', id, 'minecraft', 'mods');
  return {
    p,
    cfg,
    id,
    mods,
    content,
    ls: () =>
      fs
        .readdirSync(mods)
        .filter((f) => f !== '.index')
        .sort(),
    meta: async () => [...(await readMetadata(path.join(mods, '.index'))).values()].map((m) => m.fileId),
  };
}

test('the same file name in every version: offered, and replaced in one step', async () => {
  const s = await setup(V('v1', '1', '2025-01-01', 'mymod.jar', 'one'));
  versions = [V('v2', '2', '2025-02-01', 'mymod.jar', 'two'), versions[0]];
  const u = (await s.p.checkUpdates(s.id, 'mods')).updates;
  assert.equal(u['mymod.jar'].versionId, 'v2');
  await s.p.updateAll(s.id, 'mods');
  assert.deepEqual(s.ls(), ['mymod.jar']);
  assert.equal(fs.readFileSync(path.join(s.mods, 'mymod.jar'), 'utf8'), 'two');
  assert.deepEqual(await s.meta(), ['v2']);
  assert.deepEqual((await s.p.checkUpdates(s.id, 'mods')).updates, {});
});

test('the old file in use (Windows, the game open): both as they were, and it says so', async () => {
  const s = await setup(V('v1', '1', '2025-01-01', 'mymod-1.jar', 'one'));
  versions = [V('v2', '2', '2025-02-01', 'mymod-2.jar', 'two'), versions[0]];
  const rm = fsp.rm;
  fsp.rm = (f, ...a) => (String(f).endsWith('mymod-1.jar') ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : rm(f, ...a));
  try {
    await assert.rejects(s.p.applyUpdate(s.id, 'mods', 'mymod-1.jar', { source: 'modrinth', projectId: 'P', versionId: 'v2' }), /cierra el juego/);
  } finally {
    fsp.rm = rm;
  }
  assert.deepEqual(s.ls(), ['mymod-1.jar']);
  assert.deepEqual(await s.meta(), ['v1']);
});

test('wrong bytes: the old one and its metadata stay, nothing else is left', async () => {
  const s = await setup(V('v1', '1', '2025-01-01', 'mymod-1.jar', 'one'));
  versions = [V('v2', '2', '2025-02-01', 'mymod-2.jar', 'two'), versions[0]];
  files = () => new Response('a captive portal page');
  await assert.rejects(s.p.applyUpdate(s.id, 'mods', 'mymod-1.jar', { source: 'modrinth', projectId: 'P', versionId: 'v2' }), (e) => e.code === 'HASH_MISMATCH');
  assert.deepEqual(s.ls(), ['mymod-1.jar']);
  assert.deepEqual(await s.meta(), ['v1']);
  files = (v) => new Response(v._b);
  await s.p.applyUpdate(s.id, 'mods', 'mymod-1.jar', { source: 'modrinth', projectId: 'P', versionId: 'v2' });
  assert.deepEqual(s.ls(), ['mymod-2.jar']);
  assert.deepEqual(await s.meta(), ['v2']);
});

test('a beta newer than the last stable one is never taken back; a newer stable one is offered', async () => {
  const s = await setup(V('b1', '2-beta', '2025-06-01', 'mymod-b1.jar', 'b1', 'beta'));
  const r1 = V('r1', '1', '2025-01-01', 'mymod-r1.jar', 'r1');
  versions = [versions[0], r1];
  assert.deepEqual((await s.p.checkUpdates(s.id, 'mods')).updates, {});
  versions = [V('b2', '3-beta', '2025-08-01', 'mymod-b2.jar', 'b2', 'beta'), ...versions];
  assert.deepEqual((await s.p.checkUpdates(s.id, 'mods')).updates, {});
  versions.splice(1, 0, V('r2', '2', '2025-07-01', 'mymod-r2.jar', 'r2'));
  assert.equal((await s.p.checkUpdates(s.id, 'mods')).updates['mymod-b1.jar'].versionId, 'r2');
});

test('a mod that is off stays off, and a locked one stays locked, under its new name', async () => {
  const s = await setup(one());
  versions = [two(), versions[0]];
  await s.content.setLocked(s.id, 'mods', 'mymod-1.jar', true);
  await s.content.setEnabled(s.id, 'mods', 'mymod-1.jar', false);
  assert.deepEqual(s.ls(), ['mymod-1.jar.disabled']);
  // (locked: not offered; but another version of it can be chosen)
  assert.deepEqual((await s.p.checkUpdates(s.id, 'mods')).updates, {});
  await s.p.switchVersion(s.id, 'mods', 'mymod-1.jar.disabled', toV2);
  assert.deepEqual(s.ls(), ['mymod-2.jar.disabled']);
  assert.equal((await s.content.list(s.id, 'mods')).items[0].locked, true);
  // the same from the project's page
  await s.p.install({ source: 'modrinth', projectId: 'P', versionId: 'v1', instanceId: s.id, type: 'mod' });
  assert.deepEqual(s.ls(), ['mymod-1.jar.disabled']);
  assert.equal((await s.content.list(s.id, 'mods')).items[0].locked, true);
});

test('cancelled half way: the old file and its metadata stay, and nothing else is left', async () => {
  const s = await setup(one());
  versions = [two(), versions[0]];
  let task;
  const run = s.p.tasks.run.bind(s.p.tasks);
  s.p.tasks.run = (title, o, fn) => run(title, o, (t) => fn((task = t)));
  files = () => {
    setTimeout(() => s.p.tasks.cancel(task.id), 20);
    return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('t')) }));
  };
  await assert.rejects(s.p.applyUpdate(s.id, 'mods', 'mymod-1.jar', toV2), (e) => e.code === 'CANCELLED');
  assert.deepEqual(s.ls(), ['mymod-1.jar']);
  assert.equal(fs.readFileSync(path.join(s.mods, 'mymod-1.jar'), 'utf8'), 'one');
  assert.deepEqual(await s.meta(), ['v1']);
});

test('metadata whose file is gone is not a mod installed', async () => {
  const s = await setup(one());
  versions = [two(), versions[0]];
  fs.rmSync(path.join(s.mods, 'mymod-1.jar'));
  const r = await s.p.install({ source: 'modrinth', projectId: 'P', versionId: 'v1', instanceId: s.id, type: 'mod' });
  assert.equal(r.installed.length, 1);
  assert.deepEqual(s.ls(), ['mymod-1.jar']);
  // off is not gone
  await s.content.setEnabled(s.id, 'mods', 'mymod-1.jar', false);
  assert.equal((await s.p.install({ source: 'modrinth', projectId: 'P', versionId: 'v1', instanceId: s.id, type: 'mod' })).skipped.length, 1);
  assert.deepEqual(s.ls(), ['mymod-1.jar.disabled']);
});

test('a version of another project is not installed under this one', async () => {
  const s = await setup(null);
  versions = [one()];
  others = { Q: { title: 'Other', versions: [{ ...V('q1', '1', '2025-01-01', 'other.jar', 'q'), project_id: 'Q' }] } };
  const r = await s.p.install({ source: 'modrinth', projectId: 'P', versionId: 'q1', instanceId: s.id, type: 'mod' });
  assert.equal(r.failed.length, 1);
  assert.equal(r.installed.length, 0);
  // (a project named by its slug is that same project)
  versions[0].project_id = 'P';
  assert.equal((await s.p.install({ source: 'modrinth', projectId: 'mymod', versionId: 'v1', instanceId: s.id, type: 'mod' })).installed.length, 1);
});

test('a dependency with a title in another alphabet is installed too', async () => {
  const s = await setup(null);
  const lib = (id, title) => ({ title, versions: [{ ...V(`${id}1`, '1', '2025-01-01', `${id}.jar`, id), project_id: id }] });
  others = { A: lib('A', '\u6c34\u8def'), B: lib('B', '\u6838\u5fc3\u5e93') };
  others.A.versions[0].dependencies = [{ project_id: 'B', dependency_type: 'required' }];
  versions = [];
  const r = await s.p.install({ source: 'modrinth', projectId: 'A', instanceId: s.id, type: 'mod' });
  assert.deepEqual(
    r.installed.map((x) => x.fileName),
    ['A.jar', 'B.jar'],
  );
  assert.equal(isSameProject({ title: '\u6c34\u8def', author: 'x' }, { title: '\u6838\u5fc3\u5e93', author: 'x' }), false);
  assert.equal(isSameProject({ title: '', author: 'x' }, { title: '', author: 'x' }), false);
  assert.equal(isSameProject({ title: '\u6c34\u8def', author: 'x' }, { title: '\u6c34\u8def', author: 'x' }), true);
});

test('CurseForge: the update is for the loader of the file that is installed', async () => {
  const index = (fileId, modLoader, gameVersion) => ({ fileId, modLoader, gameVersion, releaseType: 1, filename: `f${fileId}.jar` });
  const offered = async (loader, mcVersion, loaders, indexes, fileId = 100) => {
    const s = await setup(null);
    s.p.instances = { get: async (id) => ({ id, mcVersion, loader: { id: loader } }) };
    cf = { '/mods': [{ id: 7, name: 'M', slug: 'm', classId: 6, latestFilesIndexes: indexes.map(([id, l]) => index(id, l, mcVersion)) }] };
    s.content.list = async () => ({ items: [{ fileName: 'm.jar', baseName: 'm.jar', enabled: true, meta: { provider: 'curseforge', projectId: '7', fileId: String(fileId), loaders, mcVersions: [mcVersion] } }] });
    setKeyProvider(() => 'k');
    try {
      const u = (await s.p.checkUpdates(s.id, 'mods')).updates['m.jar'];
      return u ? u.versionId : null;
    } finally {
      cf = null;
    }
  };
  const [FORGE, FABRIC, QUILT, NEO] = [1, 4, 5, 6];
  assert.equal(
    await offered(
      'quilt',
      '1.21',
      ['fabric'],
      [
        [200, FABRIC],
        [300, FORGE],
      ],
    ),
    '200',
  );
  assert.equal(
    await offered(
      'quilt',
      '1.21',
      ['quilt', 'fabric'],
      [
        [200, FABRIC],
        [150, QUILT],
      ],
    ),
    '150',
  );
  assert.equal(
    await offered(
      'legacy-fabric',
      '1.8.9',
      ['fabric'],
      [
        [200, FABRIC],
        [300, FORGE],
      ],
    ),
    '200',
  );
  assert.equal(await offered('legacy-fabric', '1.8.9', ['fabric'], [[300, FORGE]]), null);
  assert.equal(
    await offered(
      'neoforge',
      '1.20.1',
      ['neoforge'],
      [
        [200, FORGE],
        [300, NEO],
      ],
    ),
    '300',
  );
  assert.equal(
    await offered(
      'neoforge',
      '1.20.1',
      ['neoforge'],
      [
        [301, FORGE],
        [300, NEO],
      ],
      300,
    ),
    null,
  );
  assert.equal(
    await offered(
      'fabric',
      '1.21',
      ['fabric'],
      [
        [200, FABRIC],
        [250, null],
      ],
    ),
    '250',
  );
});

test('CurseForge: a file is only taken from its own servers', () => {
  const url = (downloadUrl) => normalizeFile({ id: 1, modId: 1, fileName: 'a.jar', downloadUrl, gameVersions: [], hashes: [] });
  for (const good of ['https://edge.forgecdn.net/files/1/a.jar', 'https://mediafilez.forgecdn.net/files/1/a.jar']) assert.equal(url(good).files[0].url, good);
  for (const bad of ['http://edge.forgecdn.net/a.jar', 'https://evilforgecdn.net/a.jar', 'file:///a.jar', '', null]) {
    assert.equal(url(bad).files[0].url, null);
    assert.equal(url(bad).blocked, true);
  }
});

test('moved to another Minecraft: a beta that runs there and is newer than the last stable one stays', async () => {
  const s = await setup(V('b1', '2-beta', '2025-06-01', 'mymod-b1.jar', 'b1', 'beta'));
  versions = [
    { ...versions[0], game_versions: ['1.21', '1.21.1'] },
    { ...V('r1', '1', '2025-01-01', 'mymod-r1.jar', 'r1'), game_versions: ['1.21.1'] },
  ];
  let plan = await s.p.planVersionChange(s.id, { mcVersion: '1.21.1' });
  assert.deepEqual([plan.updates.length, plan.same], [0, 1]);
  versions.push({ ...V('r2', '2', '2025-07-01', 'mymod-r2.jar', 'r2'), game_versions: ['1.21.1'] });
  plan = await s.p.planVersionChange(s.id, { mcVersion: '1.21.1' });
  assert.deepEqual(
    plan.updates.map((u) => u.upd.versionId),
    ['r2'],
  );
});

test('moved to another Minecraft and cancelled: nothing more is downloaded, and what is for the old one goes off', async () => {
  const s = await setup(null);
  const asked = [];
  const off = [];
  s.p.applyUpdate = async (_id, _kind, fileName) => {
    asked.push(fileName);
    if (fileName === 'b.jar') throw Object.assign(new Error('Cancelado'), { code: 'CANCELLED' });
    return { installed: [{ fileName }], skipped: [], blocked: [], failed: [] };
  };
  s.p.content = { setEnabled: async (_id, _kind, fileName, on) => off.push([fileName, on]) };
  const updates = ['a', 'b', 'c'].map((n) => ({ fileName: `${n}.jar`, name: n, enabled: true, upd: {} }));
  await s.p.applyVersionChange(s.id, { mcVersion: '1.21.1', loader: 'fabric', plan: { updates, missing: [] } }, { setVersion: async () => {} });
  assert.deepEqual(asked, ['a.jar', 'b.jar']);
  assert.deepEqual(off, [
    ['b.jar', false],
    ['c.jar', false],
  ]);
});
