// Two things at once in the same profile, a file in use, an answer that is not
// one, and Havi Hub closed in the middle: nothing twice, nothing by halves
// that looks whole, and nothing lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const stub = new Proxy(function () {}, { get: (t, k) => (k === 'getPath' ? () => os.tmpdir() : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : stub), apply: () => stub, construct: () => stub });
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
test.after(() => {
  Module._load = load;
});

const http = require('../src/main/util/http');
const zip = require('../src/main/util/zip');
const gamefs = require('../src/main/util/gamefs');
const { TaskManager } = require('../src/main/tasks');
const { PrismContext } = require('../src/main/prism/paths');
const { Instances } = require('../src/main/prism/instances');
const unfinished = require('../src/main/prism/unfinished');
const { Content } = require('../src/main/prism/content');
const { Worlds } = require('../src/main/prism/worlds');
const { Launcher } = require('../src/main/prism/launch');
const { Platforms } = require('../src/main/platforms/unified');
const { Modpacks } = require('../src/main/platforms/modpacks');
const packupdate = require('../src/main/platforms/packupdate');
const { modrinth } = require('../src/main/platforms/modrinth');
const { PlayLog } = require('../src/main/playlog');
const { JavaInstaller } = require('../src/main/javainstall');
const hung = require('../src/main/prism/hunggames');
hung.gameOpenIn = async () => false;
const state = require('../src/main/app/state');
const api = require('../src/main/app/api/instances');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});
const fail = (code) => Object.assign(new Error(code), { code });
const cfg = { get: () => ({ inGameDefaults: { enabled: false }, autoInstallDependencies: true, writePrismMetadata: true }), update: async () => {}, replaceKey: async () => {}, forgetProfile: async () => {} };

async function setup(t) {
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-once-')));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const data = path.join(dir, 'data');
  await fsp.mkdir(path.join(data, 'instances'), { recursive: true });
  await fsp.writeFile(path.join(data, 'prismlauncher.cfg'), '[General]\nInstanceDir=instances\n');
  const ctx = new PrismContext(data);
  const instances = new Instances(ctx, cfg);
  const tasks = new TaskManager(() => {});
  const content = new Content(instances, path.join(dir, 'cache'));
  const platforms = new Platforms({ instances, content, tasks, appConfig: cfg, emit() {} });
  const modpacks = new Modpacks({ ctxProvider: () => ctx, instances, tasks, appConfig: cfg, emit() {} });
  const at = (id, ...p) => path.join(data, 'instances', id, ...p);
  return { dir, data, ctx, instances, tasks, content, platforms, modpacks, at, folders: () => fs.readdirSync(path.join(data, 'instances')).filter((n) => n !== 'instgroups.json') };
}

test('two mods installed at once that need the same one: it comes once', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'P', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.0' });
  const version = (projectId, v, deps = []) => ({ id: v, projectId, versionNumber: v, type: 'release', date: '2026-01-01', gameVersions: ['1.21.1'], loaders: ['fabric'], dependencies: deps, files: [{ primary: true, filename: `${v}.jar`, url: `https://cdn.modrinth.com/${v}`, hashes: {} }] });
  const all = { a1: version('A', 'a1', [{ type: 'required', projectId: 'API', versionId: 'api1' }]), b1: version('B', 'b1', [{ type: 'required', projectId: 'API' }]), api1: version('API', 'api1'), api2: version('API', 'api2') };
  t.mock.method(modrinth, 'version', async (v) => (await sleep(5), all[v]));
  t.mock.method(modrinth, 'versions', async (p) => (p === 'API' ? [all.api2] : []));
  t.mock.method(modrinth, 'projects', async (l) => l.map((x) => ({ id: x, slug: x.toLowerCase(), title: `Mod ${x}` })));
  t.mock.method(modrinth, 'versionsByHash', async () => ({}));
  http.setFetch(async (url) => (await sleep(30), new Response(url)));
  t.after(() => http.setFetch(null));
  const install = (p, v) => s.platforms.install({ source: 'modrinth', projectId: p, versionId: v, instanceId: id, title: p });
  const r = await Promise.all([install('A', 'a1'), install('B', 'b1')]);
  const jars = () => fs.readdirSync(s.at(id, 'minecraft', 'mods')).filter((n) => n.endsWith('.jar'));
  assert.equal(jars().filter((n) => n.startsWith('api')).length, 1, jars().join());
  assert.deepEqual([jars().length, r.flatMap((x) => [...x.failed, ...x.skipped])], [3, []]);
  // and the same one, twice
  const again = await Promise.all([install('API', 'api1'), install('API', 'api1')]);
  assert.deepEqual(jars().filter((n) => n.startsWith('api')), ['api1.jar']);
  assert.ok(again.some((x) => x.skipped.length === 1));
});

test('a pack that stops for a full disk downloads nothing more, and leaves no folder', async (t) => {
  const s = await setup(t);
  const file = path.join(s.dir, 'p.mrpack');
  await zip.writeZip(file, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify({ name: 'Pack', dependencies: { minecraft: '1.21.1' }, files: Array.from({ length: 30 }, (_, i) => ({ path: `mods/${i}.jar`, downloads: [`https://x.test/${i}`], hashes: {} })) })) }]);
  let asked = 0;
  t.mock.method(http, 'download', async (url, dest) => {
    if (++asked === 3) throw fail('ENOSPC');
    await sleep(20);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, 'x');
  });
  await assert.rejects(s.modpacks.importArchive(file), /espacio/);
  const then = asked;
  await sleep(80);
  assert.deepEqual([asked, s.folders()], [then, []]);
});

test('a copy of a profile cut half way goes at the next start, and can not be played', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'Vida', mcVersion: '1.21.1' });
  await fsp.mkdir(s.at(id, 'minecraft', 'saves', 'Casa'), { recursive: true });
  await fsp.writeFile(s.at(id, 'minecraft', 'saves', 'Casa', 'level.dat'), 'x');
  const copying = new Promise((began) => t.mock.method(gamefs, 'copyTree', () => (began(), never())));
  s.instances.clone(id, { name: 'Copia' });
  await copying;
  assert.ok((await s.instances.list()).instances.some((i) => i.id === 'Copia'));
  await assert.rejects(s.modpacks.beforeStart('Copia'), /le faltan archivos/);
  assert.equal(await unfinished.clean(s.ctx), 1);
  assert.deepEqual(s.folders(), [id]);
  gamefs.copyTree.mock.restore();
  const whole = await s.instances.clone(id, { name: 'Copia' });
  assert.equal(await unfinished.clean(s.ctx), 0);
  assert.equal(fs.readFileSync(s.at(whole, 'minecraft', 'saves', 'Casa', 'level.dat'), 'utf8'), 'x');
});

test('a profile that can not be deleted stays in the list to try again; cut half way, it goes at the next start', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'Vida', mcVersion: '1.21.1' });
  await fsp.writeFile(s.at(id, 'zz.txt'), 'x');
  const real = fsp.rm;
  let how = async () => {
    throw fail('EBUSY');
  };
  // (a whole folder at once: as the system does it, its settings go before the file in use)
  fsp.rm = async (p, o) => {
    if (p === s.at(id, 'zz.txt')) return how();
    if (p === s.at(id) && fs.existsSync(s.at(id, 'zz.txt'))) await real(s.at(id, 'instance.cfg'), { force: true }).then(() => how());
    return real(p, o);
  };
  t.after(() => (fsp.rm = real));
  await assert.rejects(s.instances.remove(id), /Otro programa está usando la carpeta/);
  assert.deepEqual((await s.instances.list()).instances.map((i) => i.id), [id]);
  // (not one to be taken away by itself: the person may leave it)
  assert.equal(await unfinished.clean(s.ctx), 0);
  how = never;
  s.instances.remove(id);
  await sleep(50);
  fsp.rm = real;
  assert.equal(await unfinished.clean(s.ctx), 1);
  assert.deepEqual(s.folders(), []);
});

test('deleting a profile stops what was being done in it, and its folder does not come back', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'Pack', mcVersion: '1.21.1', extraSettings: { ManagedPack: true, ManagedPackType: 'modrinth', ManagedPackID: 'x', ManagedPackVersionID: 'v1' } });
  const pack = path.join(s.dir, 'v2.mrpack');
  await zip.writeZip(pack, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify({ name: 'Pack', dependencies: { minecraft: '1.21.1' }, files: Array.from({ length: 12 }, (_, i) => ({ path: `mods/${i}.jar`, downloads: [`https://x.test/${i}`], hashes: {} })) })) }]);
  await packupdate.writeRecord(s.at(id), 'v1', { files: [], overrides: [] });
  s.modpacks.fetchPack = async () => ({ file: pack, format: 'modrinth', managed: { id: 'x', versionId: 'v2' } });
  let began;
  const downloading = new Promise((r) => (began = r));
  http.setFetch(async () => {
    began();
    await sleep(40);
    return new Response('jar');
  });
  t.after(() => http.setFetch(null));
  state.config = cfg;
  state.ctx = s.ctx;
  state.services = { ...s, launcher: { isRunning: () => false }, sync: { forgetInstance: async () => {} } };
  const updating = s.modpacks.update(id, 'v2');
  updating.catch(() => {});
  await downloading;
  await assert.rejects(api['instances.clone'](id, {}), /actualización del modpack/);
  await api['instances.remove'](id);
  await assert.rejects(updating, (e) => e.code === 'CANCELLED');
  await sleep(150);
  assert.deepEqual(s.folders(), []);
  assert.deepEqual(s.tasks.running(), []);
});

test('a profile is not played while it changes of version', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'P', mcVersion: '1.21.1' });
  let go;
  const moving = s.platforms.applyVersionChange(id, { mcVersion: '1.21.4' }, { setVersion: () => new Promise((r) => (go = r)) });
  await assert.rejects(s.platforms.applyVersionChange(id, {}, {}), /ya está cambiando/);
  const why = new Error('changing');
  const launcher = new Launcher(() => s.ctx, () => {}, { busy: (x) => (s.platforms.changing.has(x) ? why : null), engine: { ensure: async () => Promise.reject(new Error('engine')) } });
  await assert.rejects(launcher.launch(id), why);
  assert.equal(launcher.isRunning(id), false);
  while (!go) await sleep(1);
  go();
  await moving;
  await assert.rejects(launcher.launch(id), /engine/);
});

test('servers added at once are all kept; an empty list is a new one, a damaged one stays', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'P', mcVersion: '1.21.1' });
  const worlds = new Worlds(s.instances);
  const names = async () => (await worlds.listServers(id)).map((x) => x.name);
  await Promise.all(['a', 'b', 'c'].map((x) => worlds.addServer(id, { name: x, ip: `${x}.net` })));
  assert.deepEqual((await names()).sort(), ['a', 'b', 'c']); // (whichever came first)
  const file = await worlds.serversFile(id);
  await fsp.writeFile(file, '');
  await worlds.addServer(id, { name: 'd', ip: 'd.net' });
  assert.deepEqual(await names(), ['d']);
  await fsp.writeFile(file, 'not a list');
  await assert.rejects(worlds.addServer(id, { name: 'e', ip: 'e.net' }), /No se pudo leer servers\.dat/);
  assert.equal(await fsp.readFile(file, 'utf8'), 'not a list');
});

test('a finished pack update is never undone; one whose journal can not be read now is not forgotten', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'Pack', mcVersion: '1.21.1', extraSettings: { ManagedPack: true, ManagedPackType: 'modrinth', ManagedPackID: 'x', ManagedPackVersionID: 'v1' } });
  const pack = path.join(s.dir, 'v2.mrpack');
  await zip.writeZip(pack, [
    { name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify({ name: 'Pack', dependencies: { minecraft: '1.21.1' }, files: [] })) },
    { name: 'overrides/saves/Mapa/level.dat', buffer: Buffer.from('new') },
  ]);
  await packupdate.writeRecord(s.at(id), 'v1', { files: [], overrides: [] });
  s.modpacks.fetchPack = async () => ({ file: pack, format: 'modrinth', managed: { id: 'x', versionId: 'v2', versionName: '2' } });
  const work = s.at(id, packupdate.WORK);
  const journal = path.join(work, 'journal.json');
  // (Windows: another program has the journal open all along)
  const real = fsp.rm;
  fsp.rm = async (p, o) => {
    if ((p === journal || p === work) && fs.existsSync(journal)) throw fail('EBUSY');
    return real(p, o);
  };
  try {
    await s.modpacks.update(id, 'v2');
  } finally {
    fsp.rm = real;
  }
  const level = s.at(id, 'minecraft', 'saves', 'Mapa', 'level.dat');
  await fsp.writeFile(level, 'played');
  await s.modpacks.beforeStart(id);
  assert.equal(await fsp.readFile(level, 'utf8'), 'played');
  assert.equal((await s.instances.get(id)).managed.versionId, 'v2');
  // one left half way, and the journal in use just then
  await fsp.mkdir(path.join(s.at(id, packupdate.BACKUP), 'mods'), { recursive: true });
  await fsp.writeFile(path.join(s.at(id, packupdate.BACKUP), 'mods', 'a.jar'), 'a');
  await fsp.mkdir(work, { recursive: true });
  await fsp.writeFile(journal, JSON.stringify({ moved: ['mods/a.jar'], added: [] }));
  const read = fsp.readFile;
  fsp.readFile = async (p, ...a) => (p === journal ? Promise.reject(fail('EBUSY')) : read(p, ...a));
  try {
    await assert.rejects(s.modpacks.beforeStart(id), /quedó a medias/);
  } finally {
    fsp.readFile = read;
  }
  await s.modpacks.beforeStart(id);
  assert.equal(await fsp.readFile(s.at(id, 'minecraft', 'mods', 'a.jar'), 'utf8'), 'a');
});

test('what was played: two games that end at once are both noted, and a list that can not be read is not lost', async (t) => {
  const s = await setup(t);
  let now = 1e12;
  const game = { id: 'x', name: 'X', start: 1, end: 2 };
  const file = path.join(s.dir, 'playlog.json');
  await fsp.writeFile(file, JSON.stringify({ games: [game] }));
  const play = async (log, ids) => {
    for (const id of ids) await log.onRunning({ id, running: true }, {});
    now += 3600e3;
    return Promise.all(ids.map((id) => log.onRunning({ id, running: false }, { name: id, on: true })));
  };
  const noted = async () => JSON.parse(await fsp.readFile(file, 'utf8')).games.map((g) => g.id);
  await play(new PlayLog({ dir: s.dir, now: () => now }), ['a', 'b']);
  assert.deepEqual(await noted(), ['x', 'a', 'b']);
  const log = new PlayLog({ dir: s.dir, now: () => now });
  const read = fsp.readFile;
  fsp.readFile = async (p, ...a) => (p === file ? Promise.reject(fail('EBUSY')) : read(p, ...a));
  await assert.rejects(play(log, ['c']), { code: 'EBUSY' });
  fsp.readFile = read;
  await play(log, ['d']);
  assert.deepEqual(await noted(), ['x', 'a', 'b', 'd']);
  await fsp.writeFile(file, '{"games":[{"id"');
  await play(new PlayLog({ dir: s.dir, now: () => now }), ['e']);
  assert.ok(fs.readdirSync(s.dir).some((n) => n.startsWith('playlog.json.damaged-')));
});

test('a page instead of the answer, or Adoptium down: said in plain words', async (t) => {
  const s = await setup(t);
  http.setFetch(async () => new Response('<!DOCTYPE html><title>Wi-Fi del hotel</title>'));
  t.after(() => http.setFetch(null));
  await assert.rejects(http.getJson('https://api.modrinth.com/v2/x'), (e) => e.code === 'NETWORK' && Boolean(e.i18n) && /api\.modrinth\.com/.test(e.message) && !/JSON|token/.test(e.message));
  const java = new JavaInstaller({ dir: path.join(s.dir, 'java'), tasks: s.tasks });
  await assert.rejects(java.install(21), /Adoptium no responde/);
  http.setFetch(async () => new Response('[]'));
  await assert.rejects(java.install(21), /no tiene Java 21/);
});
