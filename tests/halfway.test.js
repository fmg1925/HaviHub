// What Havi Hub downloads or copies into place: the names others give a file
// never choose where it goes, and what stops half way doesn't stay as if it were done.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const http = require('../src/main/util/http');
const zip = require('../src/main/util/zip');
const { IniFile } = require('../src/main/util/ini');
const { PrismContext } = require('../src/main/prism/paths');
const { Instances } = require('../src/main/prism/instances');
const { Platforms } = require('../src/main/platforms/unified');
const { Modpacks } = require('../src/main/platforms/modpacks');
const { curseforge } = require('../src/main/platforms/curseforge');
const { JavaInstaller } = require('../src/main/javainstall');

const tasks = { run: (n, o, fn) => fn({ progress() {}, check() {}, cancelled: () => false }) };
const cfg = { get: () => ({ inGameDefaults: { enabled: false } }), update: async () => {}, replaceKey: async () => {} };

async function setup(t) {
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-half-')));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const data = path.join(dir, 'data');
  await fsp.mkdir(path.join(data, 'instances'), { recursive: true });
  await fsp.writeFile(path.join(data, 'prismlauncher.cfg'), '[General]\nInstanceDir=instances\n');
  const ctx = new PrismContext(data);
  return { dir, data, ctx, instances: new Instances(ctx, cfg), profiles: () => fs.readdirSync(path.join(data, 'instances')).filter((n) => !n.endsWith('.json')) };
}
const full = () => Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });

test("a Java download is kept under Havi Hub's own name", async (t) => {
  const { dir } = await setup(t);
  const to = [];
  t.mock.method(http, 'download', async (url, dest) => {
    to.push(dest);
    throw new Error('enough');
  });
  const java = new JavaInstaller({ dir: path.join(dir, 'java'), tasks, prismJavaDir: async () => dir });
  for (const [name, ext] of [['../../outside/x.zip', '.zip'], ['a/b.tar.gz', '.tar.gz']]) {
    java.latestAsset = async () => ({ name, url: 'https://example.org/x' });
    await assert.rejects(java.install(21), /enough/);
    assert.equal(to.pop(), path.join(dir, 'java', 'downloads', `temurin-21${ext}`));
  }
});

test('the Java of a profile goes into its settings as they are after the download', async (t) => {
  const { dir } = await setup(t);
  const file = path.join(dir, 'instance.cfg');
  await fsp.writeFile(file, '[General]\nname=before\n');
  const java = new JavaInstaller({ dir: path.join(dir, 'java'), tasks, prismJavaDir: async () => dir });
  java.installed = async () => null;
  java.install = async () => {
    await IniFile.edit(file, (c) => c.set('name', 'changed meanwhile'));
    return path.join(dir, 'java', 'bin');
  };
  const c = await IniFile.load(file);
  await java.ensureFor(c, '1.21.1');
  const now = await IniFile.load(file);
  assert.deepEqual([now.get('name'), now.get('JavaPath')], ['changed meanwhile', path.join(dir, 'java', 'bin')]);
});

test("a world from a platform: its file's name only names the world", async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'A', mcVersion: '1.21.1' });
  const p = new Platforms({ instances: s.instances, content: null, tasks, appConfig: cfg, emit() {} });
  t.mock.method(curseforge, 'mods', async () => [{ title: 'W' }]);
  t.mock.method(curseforge, 'file', async () => ({ id: 1, files: [{ primary: true, filename: '../../../escaped.zip', url: 'https://edge.forgecdn.net/x', hashes: {} }] }));
  t.mock.method(curseforge, 'hasKey', () => true);
  const to = [];
  t.mock.method(http, 'download', async (url, dest) => {
    to.push(path.basename(dest));
    await zip.writeZip(dest, [{ name: 'level.dat', buffer: Buffer.from('x') }]);
  });
  const r = await p.installWorld({ source: 'curseforge', projectId: '1', versionId: '1', instanceId: id });
  assert.deepEqual([to, r.failed], [['world.zip'], []]);
  assert.deepEqual(fs.readdirSync(path.join(s.data, 'instances', id, 'minecraft', 'saves')), ['.._.._.._escaped']);
});

test('a copy of a profile, or one from a .zip, that fails half way is not left in the list', async (t) => {
  const s = await setup(t);
  const id = await s.instances.create({ name: 'A', mcVersion: '1.21.1' });
  const cp = t.mock.method(fsp, 'cp', async (from, to) => {
    await fsp.mkdir(to, { recursive: true });
    await fsp.writeFile(path.join(to, 'instance.cfg'), 'name=half');
    throw full();
  });
  await assert.rejects(s.instances.clone(id, { name: 'B' }), { code: 'ENOSPC' });
  cp.mock.restore();
  const file = path.join(s.dir, 'p.zip');
  await zip.writeZip(file, [{ name: 'P/instance.cfg', buffer: Buffer.from('name=P\n') }]);
  const modpacks = new Modpacks({ ctxProvider: () => s.ctx, instances: s.instances, tasks, appConfig: cfg, emit() {} });
  const m = t.mock.method(IniFile, 'load', async () => {
    throw full();
  });
  await assert.rejects(modpacks.importArchive(file), { code: 'ENOSPC' });
  m.mock.restore();
  assert.deepEqual(s.profiles(), [id]);
  const two = await Promise.all([modpacks.importArchive(file), modpacks.importArchive(file)]);
  assert.notEqual(two[0].id, two[1].id);
});
