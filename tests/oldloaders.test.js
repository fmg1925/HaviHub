// Legacy Fabric and Cleanroom: listed for the versions they run on, put into
// a profile as its own components, changed and taken out again; a Cleanroom
// zip puts nothing into the profile but its own components and empty jars.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const http = require('../src/main/util/http');
const { writeZip } = require('../src/main/util/zip');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances, readPack } = require('../src/main/prism/instances');
const { OldLoaders } = require('../src/main/platforms/oldloaders');
const { modLoadersFor, loadersRun } = require('../src/shared/compat');

const CR_FORGE = { formatVersion: 1, uid: 'net.minecraftforge', name: 'Cleanroom', version: '0.7.21-alpha', mainClass: 'top.outlands.foundation.boot.Foundation', compatibleJavaMajors: [25], requires: [{ uid: 'net.minecraft', equals: '1.12.2' }], libraries: [] };
let crZip;
const asked = [];

function fakeFetch(url) {
  asked.push(url);
  const u = new URL(url);
  const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.host === 'meta.legacyfabric.net') {
    if (u.pathname === '/v2/versions/game') return json([{ version: '1.12.2', stable: true }, { version: '1.8.9', stable: true }]);
    if (u.pathname === '/v2/versions/loader') return json([{ version: '0.20.1', stable: true }, { version: '0.20.2-beta', stable: false }]);
    const m = /^\/v2\/versions\/loader\/([^/]+)\/([^/]+)\/profile\/json$/.exec(u.pathname);
    if (m) {
      return json({
        id: `fabric-loader-${m[2]}-${m[1]}`,
        mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
        libraries: [
          { name: `net.legacyfabric:intermediary:${m[1]}`, url: 'https://maven.legacyfabric.net/' },
          { name: `net.fabricmc:fabric-loader:${m[2]}`, url: 'https://maven.fabricmc.net/' },
          { name: 'org.lwjgl.lwjgl:lwjgl:2.9.4+legacyfabric.18', url: 'https://maven.legacyfabric.net/' },
        ],
      });
    }
  }
  if (u.host === 'download.cleanroommc.com') {
    const link = (v) => `<a href="https://github.com/CleanroomMC/Cleanroom/releases/download/${v}/cleanroom-${v}.zip">zip</a>`;
    return new Response(`<html>${link('0.7.21-alpha')}${link('0.7.20-alpha')}${link('0.7.21-alpha')}</html>`, { status: 200 });
  }
  if (u.host === 'github.com' && u.pathname.endsWith('.zip')) return new Response(crZip, { status: 200 });
  return new Response('not found', { status: 404 });
}

let tmp;
let instances;

test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-oldloaders-'));
  const data = path.join(tmp, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'make-fixtures.mjs'), data]);
  const cfg = new AppConfig(path.join(tmp, 'userdata'));
  await cfg.load();
  instances = new Instances(new PrismContext(data, path.join(data, 'prismlauncher')), cfg);
  // a Cleanroom zip with things it must not put anywhere
  const zip = path.join(tmp, 'cr.zip');
  await writeZip(zip, [
    { name: 'instance.cfg', buffer: Buffer.from('InstanceType=OneSix\n') },
    { name: 'mmc-pack.json', buffer: Buffer.from(JSON.stringify({ formatVersion: 1, components: [{ uid: 'net.minecraft', version: '1.12.2' }, { uid: 'org.lwjgl', version: '3.4.3' }, { uid: 'net.minecraftforge', version: '0.7.21-alpha' }, { uid: 'evil.component', version: '1' }] })) },
    { name: 'patches/net.minecraftforge.json', buffer: Buffer.from(JSON.stringify(CR_FORGE)) },
    { name: 'patches/org.lwjgl.json', buffer: Buffer.from(JSON.stringify({ formatVersion: 1, uid: 'org.lwjgl', version: '3.4.3', libraries: [] })) },
    { name: 'patches/evil.component.json', buffer: Buffer.from('{}') },
    { name: 'libraries/lwjgl-999999.0-empty.jar', buffer: Buffer.from('PK') },
    { name: 'libraries/payload.jar', buffer: Buffer.from('PK') },
    { name: 'minecraft/mods/payload.jar', buffer: Buffer.from('PK') },
  ]);
  crZip = await fsp.readFile(zip);
  http.setFetch(fakeFetch);
});

test.after(async () => {
  http.setFetch(null);
  await fsp.rm(tmp, { recursive: true, force: true });
});

test('listed only for the versions they run on, newest first', async () => {
  const o = new OldLoaders(null);
  assert.deepEqual(await o.loadersFor('1.12.2'), ['legacy-fabric', 'cleanroom']);
  assert.deepEqual(await o.loadersFor('1.8.9'), ['legacy-fabric']);
  assert.deepEqual(await o.loadersFor('1.20.1'), []);
  assert.deepEqual(await o.versions('legacy-fabric', '1.20.1'), []);
  assert.deepEqual(await o.versions('cleanroom', '1.8.9'), []);
  const lf = await o.versions('legacy-fabric', '1.8.9');
  assert.deepEqual(lf.map((v) => [v.version, v.recommended, v.type]), [['0.20.1', true, 'release'], ['0.20.2-beta', false, 'beta']]);
  const cr = await o.versions('cleanroom', '1.12.2');
  assert.deepEqual(cr.map((v) => [v.version, v.recommended]), [['0.7.21-alpha', true], ['0.7.20-alpha', false]]);
});

test('a Legacy Fabric profile: its own component, without its LWJGL; follows the Minecraft version', async () => {
  const id = await instances.create({ name: 'Viejito', mcVersion: '1.8.9', loader: 'legacy-fabric', loaderVersion: '0.20.1' });
  const root = await instances.locate(id);
  const patch = JSON.parse(await fsp.readFile(path.join(root, 'patches', 'net.legacyfabric.fabric-loader.json'), 'utf8'));
  assert.equal(patch.uid, 'net.legacyfabric.fabric-loader');
  assert.equal(patch.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.deepEqual(patch.libraries.map((l) => l.name), ['net.legacyfabric:intermediary:1.8.9', 'net.fabricmc:fabric-loader:0.20.1']);
  assert.deepEqual(patch.requires, [{ uid: 'net.minecraft', equals: '1.8.9' }]);
  const pack = await readPack(root);
  assert.equal(pack.loader.id, 'legacy-fabric');
  assert.equal(pack.loader.version, '0.20.1');
  assert.deepEqual(modLoadersFor(pack), ['legacy-fabric', 'fabric']);
  // another Minecraft: the mappings of that one
  await instances.setVersion(id, { mcVersion: '1.12.2' });
  const again = JSON.parse(await fsp.readFile(path.join(root, 'patches', 'net.legacyfabric.fabric-loader.json'), 'utf8'));
  assert.equal(again.libraries[0].name, 'net.legacyfabric:intermediary:1.12.2');
  // one it doesn't run on: said so, nothing changed
  await assert.rejects(instances.setVersion(id, { mcVersion: '1.20.1' }), /Legacy Fabric no funciona en Minecraft 1\.20\.1/);
  // to Forge: its file goes
  await instances.setVersion(id, { loader: 'forge', loaderVersion: '14.23.5.2860' });
  assert.equal(fs.existsSync(path.join(root, 'patches', 'net.legacyfabric.fabric-loader.json')), false);
  assert.equal((await readPack(root)).loader.id, 'forge');
});

test('a Cleanroom profile: its components and empty jars, nothing else; out again cleanly', async () => {
  const id = await instances.create({ name: 'Limpio', mcVersion: '1.12.2', loader: 'cleanroom', loaderVersion: '0.7.21-alpha' });
  const root = await instances.locate(id);
  const pack = JSON.parse(await fsp.readFile(path.join(root, 'mmc-pack.json'), 'utf8'));
  assert.deepEqual(
    pack.components.map((c) => [c.uid, c.version]),
    [
      ['net.minecraft', '1.12.2'],
      ['org.lwjgl', '3.4.3'],
      ['net.minecraftforge', '0.7.21-alpha'],
    ],
  );
  assert.deepEqual((await fsp.readdir(path.join(root, 'patches'))).sort(), ['net.minecraftforge.json', 'org.lwjgl.json']);
  assert.deepEqual(await fsp.readdir(path.join(root, 'libraries')), ['lwjgl-999999.0-empty.jar']);
  assert.equal(fs.existsSync(path.join(root, 'minecraft', 'mods', 'payload.jar')), false);
  const read = await readPack(root);
  assert.deepEqual([read.loader.id, read.loader.name, read.loader.version], ['cleanroom', 'Cleanroom', '0.7.21-alpha']);
  assert.deepEqual(modLoadersFor(read), ['forge']);
  // Cleanroom is for 1.12.2 alone
  await assert.rejects(instances.setVersion(id, { mcVersion: '1.16.5' }), /Cleanroom solo funciona en Minecraft 1\.12\.2/);
  // to Forge: Cleanroom's files and its LWJGL go, Forge stays as Forge
  await instances.setVersion(id, { loader: 'forge', loaderVersion: '14.23.5.2860' });
  const after = JSON.parse(await fsp.readFile(path.join(root, 'mmc-pack.json'), 'utf8'));
  assert.deepEqual(after.components.map((c) => c.uid), ['net.minecraft', 'net.minecraftforge']);
  assert.deepEqual(await fsp.readdir(path.join(root, 'patches')), []);
  assert.deepEqual(await fsp.readdir(path.join(root, 'libraries')), []);
  assert.equal((await readPack(root)).loader.id, 'forge');
  // and back to Cleanroom, from a Forge profile with the engine's LWJGL 2
  after.components.splice(1, 0, { uid: 'org.lwjgl', version: '2.9.4-nightly-20150209', dependencyOnly: true });
  await fsp.writeFile(path.join(root, 'mmc-pack.json'), JSON.stringify(after));
  await instances.setVersion(id, { loader: 'cleanroom', loaderVersion: '0.7.21-alpha' });
  const back = JSON.parse(await fsp.readFile(path.join(root, 'mmc-pack.json'), 'utf8'));
  assert.deepEqual(
    back.components.map((c) => [c.uid, c.version]),
    [
      ['net.minecraft', '1.12.2'],
      ['org.lwjgl', '3.4.3'],
      ['net.minecraftforge', '0.7.21-alpha'],
    ],
  );
});

test('a loader that can not be fetched leaves the profile as it was', async () => {
  const id = await instances.create({ name: 'Sin red', mcVersion: '1.12.2', loader: 'cleanroom', loaderVersion: '0.7.21-alpha' });
  const root = await instances.locate(id);
  const all = async () => {
    const out = {};
    for (const n of ['mmc-pack.json', ...(await fsp.readdir(path.join(root, 'patches'))).map((f) => `patches/${f}`), ...(await fsp.readdir(path.join(root, 'libraries'))).map((f) => `libraries/${f}`)]) out[n] = await fsp.readFile(path.join(root, n), 'utf8');
    return out;
  };
  const was = await all();
  http.setFetch(async () => new Response('gone', { status: 404 }));
  try {
    await assert.rejects(instances.setVersion(id, { loader: 'legacy-fabric', loaderVersion: '0.99.0' }));
    await assert.rejects(instances.setVersion(id, { loader: 'cleanroom', loaderVersion: '0.7.20-alpha' }));
  } finally {
    http.setFetch(fakeFetch);
  }
  assert.deepEqual(await all(), was);
  assert.deepEqual((await fsp.readdir(root)).filter((n) => n.startsWith('.havihub-loader')), []);
  // and one Cleanroom over another: the new one's files are there
  await instances.setVersion(id, { loader: 'cleanroom', loaderVersion: '0.7.21-alpha' });
  assert.deepEqual(await all(), was);
});

test('searches ask for the mods each loader runs', () => {
  assert.deepEqual(loadersRun('legacy-fabric'), ['legacy-fabric', 'fabric']);
  assert.deepEqual(loadersRun('cleanroom'), ['forge']);
  assert.deepEqual(loadersRun('quilt'), ['quilt', 'fabric']);
  assert.deepEqual(loadersRun('forge'), ['forge']);
  assert.deepEqual(loadersRun(''), []);
});
