// Importing from ATLauncher, the FTB App and Technic (src/main/importers/),
// with folders laid out as each launcher leaves them
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { Importer } = require('../src/main/importer');
const common = require('../src/main/importers/common');
const at = require('../src/main/importers/atlauncher');
const ftb = require('../src/main/importers/ftb');
const technic = require('../src/main/importers/technic');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { IniFile } = require('../src/main/util/ini');
const { TaskManager } = require('../src/main/tasks');

let tmp;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');

function put(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2));
}

async function freshTarget(name) {
  const own = path.join(tmp, name);
  await fsp.mkdir(path.join(own, 'instances'), { recursive: true });
  const ctx = new PrismContext(own, null);
  const cfg = new AppConfig(path.join(tmp, `${name}-ud`));
  await cfg.load();
  const imp = new Importer({ ctxProvider: () => ctx, appConfig: cfg, tasks: new TaskManager(() => {}), emit: () => {} });
  return { own, imp };
}

const pack = (dest) => JSON.parse(fs.readFileSync(path.join(dest, 'mmc-pack.json'), 'utf8')).components.map((c) => [c.uid, c.version]);

test.before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-import-launchers-'));
  // ATLauncher: instances/<folder>/instance.json; turned-off mods in disabledmods
  const atl = path.join(tmp, 'ATLauncher');
  put(path.join(atl, 'instances', 'AllTheMods9', 'instance.json'), {
    id: '1.20.1',
    type: 'release',
    mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    launcher: {
      name: 'All the Mods 9',
      pack: 'All the Mods 9',
      version: '0.2.60',
      loaderVersion: { version: '47.2.0', rawVersion: '1.20.1-47.2.0', recommended: true, type: 'Forge' },
      maximumMemory: 8192,
      javaArguments: '-XX:+UseG1GC',
      lastPlayed: '2026-11-30T18:00:00Z',
      totalPlayTime: 7200,
      curseForgeProject: { id: 715572, name: 'All the Mods 9' },
      curseForgeFile: { id: 5123456, displayName: 'ATM9 0.2.60' },
    },
  });
  put(path.join(atl, 'instances', 'AllTheMods9', 'mods', 'jei.jar'), 'jar');
  put(path.join(atl, 'instances', 'AllTheMods9', 'disabledmods', 'optifine.jar'), 'jar');
  put(path.join(atl, 'instances', 'AllTheMods9', 'saves', 'Mundo', 'level.dat'), 'nbt');
  put(path.join(atl, 'instances', 'AllTheMods9', 'instance.png'), PNG);
  put(path.join(atl, 'instances', 'Vanilla', 'instance.json'), { id: '1.21.4', launcher: { name: 'Vanilla', lastPlayed: 1764525600000 } });
  put(path.join(atl, 'instances', 'Broken', 'instance.json'), '{ not json');
  put(path.join(atl, 'assets', 'indexes', '17.json'), '{}');
  // FTB App: instances/<uuid>/instance.json, folder.jpg
  const ftba = path.join(tmp, '.ftba');
  put(path.join(ftba, 'instances', '7a1d0f2c', 'instance.json'), {
    uuid: '7a1d0f2c',
    id: 119,
    versionId: 6000,
    name: 'FTB StoneBlock 3',
    version: '1.11.4',
    mcVersion: '1.18.2',
    modLoader: '1.18.2-forge-40.2.10',
    memory: 6144,
    jvmArgs: '-Dfml.readTimeout=180',
    width: 1280,
    height: 720,
    category: 'Skyblock',
    lastPlayed: 1764525600,
    totalPlayTime: 3600000,
    packType: 0,
  });
  put(path.join(ftba, 'instances', '7a1d0f2c', 'mods', 'stoneblock.jar'), 'jar');
  put(path.join(ftba, 'instances', '7a1d0f2c', 'folder.jpg'), 'jpg');
  // an FTB profile that says its loader only in version.json
  put(path.join(ftba, 'instances', '9b2e', 'instance.json'), { name: 'Fabric pack', mcVersion: '1.21.1', modLoader: '', packType: 1, id: 1234, versionId: 5678 });
  put(path.join(ftba, 'instances', '9b2e', 'version.json'), { id: 'fabric-loader-0.16.5-1.21.1', inheritsFrom: '1.21.1', libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.5' }, { name: 'net.fabricmc:intermediary:1.21.1' }] });
  // Technic: modpacks/<slug>/bin/version.json; name in cache/<slug>.json
  const tech = path.join(tmp, '.technic');
  put(path.join(tech, 'modpacks', 'tekkit', 'bin', 'version.json'), { id: '1.12.2-forge1.12.2-14.23.5.2860', libraries: [{ name: 'net.minecraftforge:forge:1.12.2-14.23.5.2860' }, { name: 'org.ow2.asm:asm-all:5.2' }] });
  put(path.join(tech, 'modpacks', 'tekkit', 'bin', 'modpack.jar'), 'jar');
  put(path.join(tech, 'modpacks', 'tekkit', 'mods', 'ic2.jar'), 'jar');
  put(path.join(tech, 'cache', 'tekkit.json'), { name: 'tekkit', displayName: 'Tekkit Legends' });
  put(path.join(tech, 'assets', 'packs', 'tekkit', 'icon.png'), PNG);
  put(path.join(tech, 'modpacks', 'old-1710', 'bin', 'version.json'), { id: '1.7.10', libraries: [{ name: 'net.minecraftforge:forge:1.7.10-10.13.4.1614-1.7.10' }] });
  // a pack that was never downloaded: no version.json
  fs.mkdirSync(path.join(tech, 'modpacks', 'not-installed'), { recursive: true });
});
test.after(() => fsp.rm(tmp, { recursive: true, force: true }));

test('loaders and times as each launcher writes them', () => {
  assert.deepEqual(common.loaderFromName('1.20.1-forge-47.2.0', '1.20.1'), { id: 'forge', version: '47.2.0' });
  assert.deepEqual(common.loaderFromName('neoforge-21.1.73'), { id: 'neoforge', version: '21.1.73' });
  assert.deepEqual(common.loaderFromName('fabric-loader-0.15.11-1.20.1', '1.20.1'), { id: 'fabric', version: '0.15.11' });
  assert.equal(common.loaderFromName('vanilla'), null);
  assert.deepEqual(common.loaderFromLibraries([{ name: 'net.minecraftforge:forge:1.7.10-10.13.4.1614-1.7.10' }], '1.7.10'), { id: 'forge', version: '10.13.4.1614' });
  assert.deepEqual(common.loaderFromLibraries([{ name: 'net.neoforged:neoforge:21.1.73' }]), { id: 'neoforge', version: '21.1.73' });
  assert.equal(common.when(1764525600), 1764525600000);
  assert.equal(common.when(1764525600000), 1764525600000);
  assert.equal(common.when('2026-11-30T18:00:00Z'), Date.parse('2026-11-30T18:00:00Z'));
  assert.equal(common.when('0001-01-01T00:00:00'), 0);
  assert.equal(common.seconds(3600000, 'ms'), 3600);
  assert.equal(common.seconds(3e12), 3e9);
  assert.equal(common.seconds(7200), 7200);
});

test('ATLauncher: profiles, the modpack it came from, and turned-off mods', async () => {
  const root = path.join(tmp, 'ATLauncher');
  assert.equal(await at.resolveRoot(root), path.join(root, 'instances'));
  assert.equal(await at.resolveRoot(path.join(root, 'instances', 'Vanilla')), path.join(root, 'instances'));
  const { own, imp } = await freshTarget('HaviAT');
  const listed = await imp.listFrom('atlauncher', root);
  assert.equal(listed.label, 'ATLauncher');
  assert.deepEqual(listed.instances.map((i) => i.name).sort(), ['All the Mods 9', 'Vanilla'], 'the unreadable one is left out');
  const atm = listed.instances.find((i) => i.id === 'AllTheMods9');
  assert.equal(atm.loader.name, 'Forge');
  assert.ok(atm.icon);

  const r = await imp.runFrom({ source: 'atlauncher', srcDir: root, ids: ['AllTheMods9', 'Vanilla'], shared: true });
  assert.deepEqual(r.failed, []);
  const dest = path.join(own, 'instances', 'All the Mods 9');
  const game = path.join(dest, 'minecraft');
  assert.deepEqual(pack(dest), [
    ['net.minecraft', '1.20.1'],
    ['net.minecraftforge', '47.2.0'],
  ]);
  assert.ok(fs.existsSync(path.join(game, 'mods', 'jei.jar')));
  assert.ok(fs.existsSync(path.join(game, 'mods', 'optifine.jar.disabled')), 'a turned-off mod stays turned off');
  assert.ok(fs.existsSync(path.join(game, 'saves', 'Mundo', 'level.dat')));
  for (const f of ['instance.json', 'disabledmods', 'instance.png']) assert.equal(fs.existsSync(path.join(game, f)), false, `${f} not copied`);
  const cfg = await IniFile.load(path.join(dest, 'instance.cfg'));
  assert.equal(cfg.get('MaxMemAlloc'), '8192');
  assert.equal(cfg.get('JvmArgs'), '-XX:+UseG1GC');
  assert.equal(cfg.get('ManagedPackType'), 'flame');
  assert.equal(cfg.get('ManagedPackID'), '715572');
  assert.equal(cfg.get('ManagedPackVersionID'), '5123456');
  assert.equal(cfg.get('lastLaunchTime'), String(Date.parse('2026-11-30T18:00:00Z')));
  assert.equal(cfg.get('totalTimePlayed'), '7200');
  assert.deepEqual(pack(path.join(own, 'instances', 'Vanilla')), [['net.minecraft', '1.21.4']]);
  // the game files ATLauncher downloaded are reused
  assert.ok(fs.existsSync(path.join(own, 'assets', 'indexes', '17.json')));
});

test('FTB App: profiles with their loader, group, window and memory', async () => {
  const root = path.join(tmp, '.ftba');
  assert.equal(await ftb.resolveRoot(path.join(root, 'instances', '9b2e')), path.join(root, 'instances'));
  const { own, imp } = await freshTarget('HaviFTB');
  const listed = await imp.listFrom('ftb', root);
  assert.equal(listed.label, 'FTB App');
  assert.deepEqual(listed.groups, ['Skyblock']);
  const fab = listed.instances.find((i) => i.id === '9b2e');
  assert.equal(fab.loader.name, 'Fabric', 'from version.json when instance.json does not say it');
  await imp.runFrom({ source: 'ftb', srcDir: root, ids: ['7a1d0f2c', '9b2e'], groups: true });
  const dest = path.join(own, 'instances', 'FTB StoneBlock 3');
  assert.deepEqual(pack(dest), [
    ['net.minecraft', '1.18.2'],
    ['net.minecraftforge', '40.2.10'],
  ]);
  assert.ok(fs.existsSync(path.join(dest, 'minecraft', 'mods', 'stoneblock.jar')));
  assert.equal(fs.existsSync(path.join(dest, 'minecraft', 'instance.json')), false);
  const cfg = await IniFile.load(path.join(dest, 'instance.cfg'));
  assert.equal(cfg.get('MaxMemAlloc'), '6144');
  assert.equal(cfg.get('MinecraftWinWidth'), '1280');
  assert.equal(cfg.get('totalTimePlayed'), '3600');
  assert.equal(cfg.get('lastLaunchTime'), '1764525600000');
  assert.ok(!cfg.get('ManagedPack'), 'an FTB modpack is not followed (Prism cannot update it)');
  const cf = await IniFile.load(path.join(own, 'instances', 'Fabric pack', 'instance.cfg'));
  assert.equal(cf.get('ManagedPackType'), 'flame');
  assert.equal(cf.get('ManagedPackID'), '1234');
  assert.deepEqual(pack(path.join(own, 'instances', 'Fabric pack')), [
    ['net.minecraft', '1.21.1'],
    ['net.fabricmc.fabric-loader', '0.16.5'],
  ]);
});

test('Technic: installed modpacks, their name and picture; bin is left behind', async () => {
  const root = path.join(tmp, '.technic');
  assert.equal(await technic.resolveRoot(path.join(root, 'modpacks')), root);
  assert.equal(await technic.resolveRoot(path.join(root, 'modpacks', 'tekkit')), root);
  const { own, imp } = await freshTarget('HaviTechnic');
  const listed = await imp.listFrom('technic', root);
  assert.deepEqual(listed.instances.map((i) => i.name).sort(), ['Old 1710', 'Tekkit Legends'], 'a pack never downloaded is left out');
  const old = (await technic.listProfiles(root)).find((p) => p.id === 'old-1710');
  assert.equal(old.mcVersion, '1.7.10');
  assert.deepEqual(old.loader, { id: 'forge', version: '10.13.4.1614' });
  await imp.runFrom({ source: 'technic', srcDir: root, ids: ['tekkit'] });
  const dest = path.join(own, 'instances', 'Tekkit Legends');
  assert.deepEqual(pack(dest), [
    ['net.minecraft', '1.12.2'],
    ['net.minecraftforge', '14.23.5.2860'],
  ]);
  assert.ok(fs.existsSync(path.join(dest, 'minecraft', 'mods', 'ic2.jar')));
  assert.equal(fs.existsSync(path.join(dest, 'minecraft', 'bin')), false);
});

test('detectAll finds them too, only in the folders given (tests)', async () => {
  const env = { ...process.env };
  process.env.HAVIHUB_MOCK_NET = '1';
  process.env.HAVIHUB_IMPORT_AT_DIRS = path.join(tmp, 'ATLauncher');
  process.env.HAVIHUB_IMPORT_FTB_DIRS = path.join(tmp, '.ftba');
  process.env.HAVIHUB_IMPORT_TECHNIC_DIRS = path.join(tmp, '.technic');
  try {
    const { imp } = await freshTarget('HaviDetectMore');
    const all = await imp.detectAll();
    assert.deepEqual(
      ['atlauncher', 'ftb', 'technic'].map((s) => all[s].map((x) => x.count)),
      [[2], [2], [2]],
    );
    assert.deepEqual(all.curseforge, []);
    assert.deepEqual(all.prism, []);
    await assert.rejects(imp.listFrom('technic', path.join(tmp, 'ATLauncher')), (e) => e.code === 'BAD_SOURCE');
  } finally {
    process.env = env;
  }
});

test('FTB App: profiles moved elsewhere (instanceLocation) and the loader in .ftbapp/version.json', async () => {
  const ftba = path.join(tmp, 'home-ftb', '.ftba');
  const elsewhere = path.join(tmp, 'D', 'FTB Instances');
  put(path.join(ftba, 'storage', 'settings.json'), { instanceLocation: elsewhere, theme: 'dark' });
  put(path.join(elsewhere, 'c3d4', 'instance.json'), { uuid: 'c3d4', id: 100, versionId: 200, name: 'FTB Evolution', version: '1.0', mcVersion: '1.20.1', modLoader: '', totalPlayTime: 0 });
  put(path.join(elsewhere, 'c3d4', '.ftbapp', 'version.json'), {
    targets: [
      { name: 'minecraft', version: '1.20.1', type: 'game' },
      { name: 'neoforge', version: '47.1.106', type: 'modloader' },
    ],
  });
  put(path.join(elsewhere, 'c3d4', 'mods', 'a.jar'), 'jar');
  assert.equal(await ftb.resolveRoot(ftba), elsewhere, 'the folder the app was told to use');
  const listed = await ftb.listProfiles(await ftb.resolveRoot(ftba));
  assert.equal(listed.length, 1);
  assert.deepEqual(listed[0].loader, { id: 'neoforge', version: '47.1.106' });
  // older versions keep the settings in bin/
  const old = path.join(tmp, 'home-ftb-old', '.ftba');
  put(path.join(old, 'bin', 'settings.json'), { instanceLocation: elsewhere });
  assert.equal(await ftb.resolveRoot(old), elsewhere);
  // a location that is gone: the usual instances folder
  const gone = path.join(tmp, 'home-ftb-gone', '.ftba');
  put(path.join(gone, 'storage', 'settings.json'), { instanceLocation: path.join(tmp, 'nowhere') });
  fs.mkdirSync(path.join(gone, 'instances'), { recursive: true });
  assert.equal(await ftb.resolveRoot(gone), path.join(gone, 'instances'));
});

test('Technic: a moved launcher, packs in folders of their own, version.json only inside modpack.jar', async () => {
  const { writeZip } = require('../src/main/util/zip');
  const tech = path.join(tmp, 'tech2', '.technic');
  const moved = path.join(tmp, 'tech2', 'Juegos', 'Technic');
  put(path.join(tech, 'settings.json'), { directory: moved, buildStream: 'stable' });
  const own = path.join(tmp, 'tech2', 'MisPacks', 'hexxit');
  put(path.join(moved, 'installedPacks'), {
    selected: 'hexxit',
    installedPacks: {
      hexxit: { name: 'hexxit', build: 'recommended', directory: own },
      attack: { name: 'attack', build: 'recommended', directory: '%MODPACKS%\\attack-of-the-bteam' },
      addpack: { name: 'addpack', build: 'recommended', directory: '%MODPACKS%\\addpack' },
    },
  });
  put(path.join(own, 'bin', 'version.json'), { id: '1.5.2', libraries: [{ name: 'net.minecraftforge:minecraftforge:7.8.1.738' }] });
  put(path.join(own, 'mods', 'x.jar'), 'jar');
  const attackBin = path.join(moved, 'modpacks', 'attack-of-the-bteam', 'bin');
  fs.mkdirSync(attackBin, { recursive: true });
  await writeZip(path.join(attackBin, 'modpack.jar'), [
    { name: 'version.json', buffer: Buffer.from(JSON.stringify({ id: '1.6.4-Forge9.11.1.1345', inheritsFrom: '1.6.4', libraries: [{ name: 'net.minecraftforge:minecraftforge:9.11.1.1345' }] })) },
  ]);
  assert.equal(await technic.resolveRoot(tech), moved, 'settings.json says where it went');
  const listed = await technic.listProfiles(moved);
  assert.deepEqual(listed.map((p) => p.id).sort(), ['attack', 'hexxit']);
  assert.equal(listed.find((p) => p.id === 'hexxit').dir, own);
  assert.equal(listed.find((p) => p.id === 'attack').mcVersion, '1.6.4', 'read from inside modpack.jar');
});
