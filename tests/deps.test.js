// Which mods need which, the ones Havi Hub installed on its own for another,
// and the ones nothing needs anymore.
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

const deps = require('../src/main/prism/deps');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { Content } = require('../src/main/prism/content');
const { TaskManager } = require('../src/main/tasks');
const { Platforms } = require('../src/main/platforms/unified');
const { setKeyProvider } = require('../src/main/platforms/curseforge');

setKeyProvider(() => 'test-key');
const B = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o));

test('deps: what a Fabric mod says it needs, without the game and the loader', () => {
  const d = deps.ownDeps(new Map([['fabric.mod.json', B({ id: 'sodium-extra', depends: { minecraft: '>=26.2', fabricloader: '*', java: '>=21', sodium: '*', 'fabric-resource-loader-v0': '*' }, provides: ['sodiumextra'] })]]));
  assert.deepEqual(d.requires.sort(), ['fabric-resource-loader-v0', 'sodium']);
  assert.deepEqual(d.provides, ['sodiumextra']);
});

test('deps: Quilt, and Forge / NeoForge required dependencies (not the optional ones)', () => {
  const q = deps.ownDeps(new Map([['quilt.mod.json', B({ quilt_loader: { id: 'q', depends: ['quilt_loader', { id: 'qsl' }, { id: 'opt', optional: true }, 'minecraft'] } })]]));
  assert.deepEqual(q.requires, ['qsl']);
  const forge = `modLoader="javafml"\n[[mods]]\nmodId="jei"\n[[dependencies.jei]]\nmodId="forge"\nmandatory=true\n[[dependencies.jei]]\nmodId="architectury"\nmandatory=true\n[[dependencies.jei]]\nmodId="emi"\nmandatory=false\n`;
  assert.deepEqual(deps.ownDeps(new Map([['META-INF/mods.toml', B(forge)]])).requires, ['architectury']);
  const neo = `[[mods]]\nmodId="x"\n[[dependencies.x]]\nmodId="neoforge"\ntype="required"\n[[dependencies.x]]\nmodId="geckolib"\ntype="required"\n[[dependencies.x]]\nmodId="jei"\ntype="optional"\n`;
  assert.deepEqual(deps.ownDeps(new Map([['META-INF/neoforge.mods.toml', B(neo)]])).requires, ['geckolib']);
  assert.deepEqual(deps.ownDeps(new Map([['fabric.mod.json', B('{ "id": "x", "depends": { "y": "*", }, }')]])).requires, ['y'], 'a trailing comma is forgiven');
  assert.deepEqual(deps.ownDeps(new Map()), { requires: [], provides: [] });
});

const item = (name, o = {}) => ({ name, fileName: `${name}.jar`, baseName: `${name}.jar`, enabled: true, modId: '', requires: [], provides: [], depIds: [], meta: null, ...o });

test('deps: who needs whom, Fabric API by any of its modules, and only mods turned on count', () => {
  const api = item('Fabric API', { modId: 'fabric-api', meta: { provider: 'modrinth', projectId: 'P7dR8mSH' } });
  const sodium = item('Sodium', { modId: 'sodium' });
  const extra = item('Sodium Extra', { modId: 'sodium-extra', requires: ['sodium', 'fabric-networking-api-v1'] });
  const menu = item('Mod Menu', { meta: { provider: 'modrinth', projectId: 'mOgUt4GM' }, depIds: ['P7dR8mSH'] });
  const off = item('Apagado', { enabled: false, requires: ['sodium'] });
  const cloth = item('Cloth Config', { modId: 'cloth-config', provides: ['cloth-config2'] });
  const uses = item('Usa Cloth', { requires: ['cloth-config2', 'not-installed'] });
  const r = deps.relations([api, sodium, extra, menu, off, cloth, uses], { mods: {} });
  const of = (n) => r[[api, sodium, extra, menu, off, cloth, uses].findIndex((x) => x.name === n)];
  assert.deepEqual(of('Fabric API').requiredBy, ['Mod Menu', 'Sodium Extra']);
  assert.deepEqual(of('Sodium').requiredBy, ['Sodium Extra'], 'not the one turned off');
  assert.deepEqual(of('Cloth Config').requiredBy, ['Usa Cloth'], 'by the id it provides');
  assert.deepEqual(of('Sodium Extra').requiredBy, []);
  assert.equal(of('Fabric API').unused, false, 'not marked as installed alone: never "unused"');
});

test('deps: one installed for another is "unused" once nothing turned on needs it', () => {
  const api = item('Fabric API', { modId: 'fabric-api', meta: { provider: 'modrinth', projectId: 'P7dR8mSH' } });
  const menu = item('Mod Menu', { enabled: false, depIds: ['P7dR8mSH'], meta: { provider: 'modrinth', projectId: 'mOgUt4GM' } });
  const auto = { mods: { 'modrinth:P7dR8mSH': { name: 'Fabric API', for: ['Mod Menu'] } } };
  const [a] = deps.relations([api, menu], auto);
  assert.deepEqual(a.auto, ['Mod Menu']);
  assert.equal(a.unused, true);
  const [b] = deps.relations([api, { ...menu, enabled: true }], auto);
  assert.equal(b.unused, false);
  assert.deepEqual(b.requiredBy, ['Mod Menu']);
});

test('deps: the list of what came alone, kept across calls and forgotten on request', async () => {
  const game = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-autodeps-'));
  try {
    assert.deepEqual(await deps.readAuto(game), { mods: {} });
    await deps.markAuto(game, 'modrinth:A', { name: 'A', forName: 'X' });
    await deps.markAuto(game, 'modrinth:A', { name: 'A', forName: 'Y' });
    assert.deepEqual((await deps.readAuto(game)).mods['modrinth:A'].for, ['X', 'Y']);
    await deps.forgetAuto(game, ['modrinth:A']);
    assert.deepEqual((await deps.readAuto(game)).mods, {});
    fs.writeFileSync(path.join(game, '.havihub', 'autodeps.json'), 'not json');
    assert.deepEqual(await deps.readAuto(game), { mods: {} }, 'a broken file is an empty list');
  } finally {
    await fsp.rm(game, { recursive: true, force: true });
  }
});

let tmp, instances, content, platforms;
test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-deps-'));
  const data = path.join(tmp, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'make-fixtures.mjs'), data]);
  const ctx = new PrismContext(data, null);
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  instances = new Instances(ctx, cfg);
  content = new Content(instances, path.join(tmp, 'cache'));
  platforms = new Platforms({ instances, content, tasks: new TaskManager(() => {}), appConfig: cfg, emit: () => {} });
});
// (a cache about to be saved would be written into the folder being deleted)
test.after(() => {
  clearTimeout(content.saveTimer);
  return fsp.rm(tmp, { recursive: true, force: true });
});

test('deps: installing a mod writes down the dependency that came with it, and the list says so', async () => {
  const id = await instances.create({ name: 'Deps', mcVersion: '26.2', loader: 'fabric', loaderVersion: '0.20.1' });
  await platforms.install({ source: 'modrinth', projectId: 'mOgUt4GM', instanceId: id, type: 'mod', title: 'Mod Menu' });
  let { items } = await content.list(id, 'mods');
  const api = items.find((i) => i.name === 'Fabric API');
  assert.deepEqual(api.autoFor, ['Mod Menu']);
  assert.deepEqual(api.requiredBy, ['Mod Menu']);
  assert.equal(api.unused, false);
  const menu = items.find((i) => i.name === 'Mod Menu');
  assert.equal(menu.autoFor, null, 'the one asked for is not "alone"');
  // Mod Menu goes: Fabric API is left with no one
  await content.remove(id, 'mods', menu.fileName);
  ({ items } = await content.list(id, 'mods'));
  assert.equal(items.find((i) => i.name === 'Fabric API').unused, true);
  // installing it on purpose makes it the person's
  await platforms.install({ source: 'modrinth', projectId: 'P7dR8mSH', instanceId: id, type: 'mod', title: 'Fabric API' });
  const again = (await content.list(id, 'mods')).items.find((i) => i.name === 'Fabric API');
  assert.equal(again.autoFor, null);
  assert.equal(again.unused, false);
});
