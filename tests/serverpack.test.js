// "Mods para servidor": which mods of a profile go to a dedicated server, and
// the .zip with them and their configuration.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const http = require('../src/main/util/http');
const mock = require('../scripts/mock-net.cjs');
http.setFetch(mock.fetch);

const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { TaskManager } = require('../src/main/tasks');
const { writeMetadata, readModInfo } = require('../src/main/prism/content');
const { setKeyProvider } = require('../src/main/platforms/curseforge');
const { ServerPack, classifyMod } = require('../src/main/platforms/serverpack');
const zip = require('../src/main/util/zip');

setKeyProvider(() => 'test-key');

let tmp, instances, sp;
const ID = '26.2 Vanilla';

test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-sp-'));
  const data = path.join(tmp, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'make-fixtures.mjs'), data]);
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  instances = new Instances(new PrismContext(data, null), cfg);
  sp = new ServerPack({ instances, tasks: new TaskManager(() => {}) });

  const game = path.join(data, 'instances', ID, 'minecraft');
  const mods = path.join(game, 'mods');
  const fabricJar = (id) => ({ name: 'fabric.mod.json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, id, version: '1.0.0', name: id, environment: '*' })) });
  // Modrinth says where these run (by the project in their metadata)
  for (const [file, slug, projectId] of [
    ['sodium-0.6.jar', 'sodium', 'AANobbMI'],
    ['lithium-0.14.jar', 'lithium', 'gvQqBUqZ'],
  ]) {
    await zip.writeZip(path.join(mods, file), [fabricJar(slug)]);
    await writeMetadata(path.join(mods, '.index'), { slug, name: slug, filename: file, provider: 'modrinth', projectId, fileId: 'v1', hash: '', hashFormat: 'sha1' });
  }
  // a Forge mod that says it is only for the game
  await zip.writeZip(path.join(mods, 'clientonly-forge.jar'), [{ name: 'META-INF/mods.toml', buffer: Buffer.from('modLoader="javafml"\nloaderVersion="[47,)"\nclientSideOnly=true\n[[mods]]\nmodId="clienty"\nversion="1.0"\ndisplayName="Clienty"\n') }]);
  // nobody knows this one, but it is a well known client-only mod
  await zip.writeZip(path.join(mods, 'zoomify-2.0.jar'), [fabricJar('zoomify')]);
  // configuration: goes, except what is only for the game
  fs.mkdirSync(path.join(game, 'config'), { recursive: true });
  fs.writeFileSync(path.join(game, 'config', 'lithium.properties'), 'mixin.ai=true\n');
  fs.mkdirSync(path.join(game, 'kubejs', 'server_scripts'), { recursive: true });
  fs.mkdirSync(path.join(game, 'kubejs', 'client_scripts'), { recursive: true });
  fs.writeFileSync(path.join(game, 'kubejs', 'server_scripts', 'recipes.js'), '// server\n');
  fs.writeFileSync(path.join(game, 'kubejs', 'client_scripts', 'tooltips.js'), '// client\n');
  fs.writeFileSync(path.join(game, 'config', 'heap.hprof'), 'a memory dump');
});

test.after(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

test('classifyMod: the jar first, then Modrinth, CurseForge, the metadata and the list', () => {
  assert.deepEqual(classifyMod({ jar: 'client', modrinth: { client: 'required', server: 'required' } }), { server: false, source: 'jar', sure: true });
  assert.deepEqual(classifyMod({ jar: 'both', modrinth: { client: 'required', server: 'unsupported' } }), { server: false, source: 'modrinth', sure: true });
  assert.deepEqual(classifyMod({ jar: 'both', modrinth: { client: 'optional', server: 'optional' } }), { server: true, source: 'modrinth', sure: true });
  assert.deepEqual(classifyMod({ jar: 'both', modrinth: { client: 'required', server: 'unknown' }, curseforge: 'client' }), { server: false, source: 'curseforge', sure: true });
  assert.deepEqual(classifyMod({ jar: 'both', curseforge: 'both' }), { server: true, source: 'curseforge', sure: true });
  assert.deepEqual(classifyMod({ jar: 'both', metaSide: 'client' }), { server: false, source: 'metadata', sure: true });
  assert.deepEqual(classifyMod({ jar: 'both', ids: ['Sodium_Extra'] }), { server: false, source: 'list', sure: true });
  // nothing says anything: it goes, not confirmed (a missing mod stops a server)
  assert.deepEqual(classifyMod({ jar: 'both', ids: ['create'] }), { server: true, source: 'unknown', sure: false });
  assert.deepEqual(classifyMod({}), { server: true, source: 'unknown', sure: false });
});

test('readModInfo: Forge / NeoForge mods that say they are client-only', async () => {
  const forge = path.join(tmp, 'f.jar');
  await zip.writeZip(forge, [{ name: 'META-INF/mods.toml', buffer: Buffer.from('clientSideOnly=true\n[[mods]]\nmodId="a"\nversion="1"\n') }]);
  assert.equal((await readModInfo(forge)).env, 'client');
  const neo = path.join(tmp, 'n.jar');
  await zip.writeZip(neo, [{ name: 'META-INF/neoforge.mods.toml', buffer: Buffer.from('[[mods]]\nmodId="b"\nversion="1"\ndisplayTest="IGNORE_SERVER_VERSION"\n') }]);
  assert.equal((await readModInfo(neo)).env, 'client');
  const both = path.join(tmp, 'b.jar');
  await zip.writeZip(both, [{ name: 'META-INF/mods.toml', buffer: Buffer.from('[[mods]]\nmodId="c"\nversion="1"\n') }]);
  assert.equal((await readModInfo(both)).env, 'both');
});

test('preview: which mods go to the server, and why', async () => {
  const pv = await sp.preview(ID);
  assert.equal(pv.mcVersion, '26.2');
  assert.equal(pv.loader.id, 'fabric');
  const by = Object.fromEntries(pv.mods.map((m) => [m.fileName, m]));
  assert.equal(by['sodium-0.6.jar'].server, false);
  assert.equal(by['sodium-0.6.jar'].source, 'modrinth');
  assert.equal(by['lithium-0.14.jar'].server, true);
  assert.equal(by['lithium-0.14.jar'].sure, true);
  assert.equal(by['clientonly-forge.jar'].server, false);
  assert.equal(by['clientonly-forge.jar'].source, 'jar');
  assert.equal(by['zoomify-2.0.jar'].server, false);
  assert.equal(by['zoomify-2.0.jar'].source, 'list');
  // the fixture's Fabric mods that say "client" in fabric.mod.json
  assert.equal(by['sodium-extra-fabric-0.9.4+mc26.2.jar'].server, false);
  assert.equal(by['continuity-3.0.1+26.2.jar'].server, false);
  // disabled mods are not in the list: the game doesn't load them either
  assert.ok(!pv.mods.some((m) => m.fileName.endsWith('.disabled')));
  assert.deepEqual(pv.folders, ['config', 'kubejs']);
});

test('export: the chosen mods, the server configuration and the instructions', async () => {
  const dest = path.join(tmp, 'server.zip');
  const r = await sp.export(ID, dest);
  assert.equal(r.dest, dest);
  const names = await zip.listEntries(dest);
  assert.ok(names.includes('mods/lithium-0.14.jar'));
  assert.ok(names.includes('mods/fabric-api-0.161.0+26.2.jar'));
  assert.ok(!names.includes('mods/sodium-0.6.jar'));
  assert.ok(!names.includes('mods/zoomify-2.0.jar'));
  assert.ok(!names.some((n) => n.startsWith('resourcepacks/') || n.startsWith('saves/') || n === 'options.txt'));
  assert.ok(names.includes('config/lithium.properties'));
  assert.ok(names.includes('kubejs/server_scripts/recipes.js'));
  assert.ok(!names.includes('kubejs/client_scripts/tooltips.js'));
  assert.ok(!names.includes('config/heap.hprof'));
  assert.ok(names.includes('LEEME-SERVIDOR.txt'));
  const readme = (await zip.readEntry(dest, 'LEEME-SERVIDOR.txt')).toString('utf8');
  assert.match(readme, /Minecraft 26\.2 · Fabric 0\.20\.1/);
  assert.match(readme, /fabricmc\.net/);
  assert.match(readme, /Sodium/);

  // what the person chose in the dialog wins; names that aren't enabled mods are ignored
  const dest2 = path.join(tmp, 'server2.zip');
  const r2 = await sp.export(ID, dest2, { mods: ['sodium-0.6.jar', '../../options.txt', 'EnchantmentDescriptions-Fabric-26.2-26.2.0.2.jar.disabled', 'nope.jar'] });
  assert.equal(r2.mods, 1);
  const names2 = await zip.listEntries(dest2);
  assert.deepEqual(names2.filter((n) => n.startsWith('mods/')), ['mods/sodium-0.6.jar']);
});

test('export: a mod that turns a file, or its folder, into a link while the pack is made gets nothing private in it', { skip: process.platform === 'win32' }, async () => {
  const dir = path.join((await instances.get(ID)).gameDir, 'mods');
  const own = fs.readFileSync(path.join(dir, 'lithium-0.14.jar'));
  const away = path.join(tmp, 'away');
  fs.mkdirSync(away);
  fs.writeFileSync(path.join(away, 'lithium-0.14.jar'), 'my private key');
  const swaps = {
    file: [() => (fs.rmSync(path.join(dir, 'lithium-0.14.jar')), fs.symlinkSync(path.join(away, 'lithium-0.14.jar'), path.join(dir, 'lithium-0.14.jar'))), () => (fs.rmSync(path.join(dir, 'lithium-0.14.jar')), fs.writeFileSync(path.join(dir, 'lithium-0.14.jar'), own))],
    folder: [() => (fs.renameSync(dir, `${dir}-was`), fs.symlinkSync(away, dir)), () => (fs.rmSync(dir), fs.renameSync(`${dir}-was`, dir))],
  };
  for (const [what, [swap, back]] of Object.entries(swaps)) {
    const racing = new ServerPack({ instances, tasks: new TaskManager(() => {}) });
    // (what Modrinth and CurseForge are asked takes its time: the change comes then)
    racing.preview = async (id) => sp.preview(id).then((pv) => (swap(), pv));
    const dest = path.join(tmp, `raced-${what}.zip`);
    await racing.export(ID, dest).catch(() => {});
    back();
    const got = fs.existsSync(dest) ? await zip.readEntry(dest, 'mods/lithium-0.14.jar') : null;
    assert.ok(!got || !got.toString().includes('private'), what);
  }
  // the person's own mods on another disk still go
  fs.renameSync(dir, path.join(tmp, 'disk'));
  fs.symlinkSync(path.join(tmp, 'disk'), dir);
  await sp.export(ID, path.join(tmp, 'disk.zip'));
  assert.deepEqual(await zip.readEntry(path.join(tmp, 'disk.zip'), 'mods/lithium-0.14.jar'), own);
});
