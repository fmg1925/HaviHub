// "Compartir perfil" → "Otro launcher": the same choice of what goes
// (mods, resource packs, shaders, settings, servers, worlds) for every
// launcher's file, and Technic's pack with what starts its loader.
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

const share = require('../src/main/platforms/sharepack');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { Modpacks } = require('../src/main/platforms/modpacks');
const { TaskManager } = require('../src/main/tasks');
const { setKeyProvider } = require('../src/main/platforms/curseforge');
const zip = require('../src/main/util/zip');

setKeyProvider(() => 'test-key');

let tmp, data, ctx, modpacks, game;
const ID = '26.2 Vanilla';

test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-share-'));
  data = path.join(tmp, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'make-fixtures.mjs'), data]);
  ctx = new PrismContext(data, null);
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  const instances = new Instances(ctx, cfg);
  modpacks = new Modpacks({ ctxProvider: () => ctx, instances, tasks: new TaskManager(() => {}), appConfig: cfg, emit: () => {} });
  game = path.join(data, 'instances', ID, 'minecraft');
  // what a played profile also has: the game's settings and the mods' settings
  fs.writeFileSync(path.join(game, 'options.txt'), 'lang:es_cl\n');
  fs.mkdirSync(path.join(game, 'config'), { recursive: true });
  fs.writeFileSync(path.join(game, 'config', 'sodium-extra.json'), '{}');
});

test.after(() => fsp.rm(tmp, { recursive: true, force: true }));

test('share: each path belongs to one part, and logs or backups never go', () => {
  assert.equal(share.partOf('mods/a.jar'), 'mods');
  assert.equal(share.partOf('resourcepacks/Dark UI/pack.mcmeta'), 'resourcepacks');
  assert.equal(share.partOf('shaderpacks/x.zip'), 'shaderpacks');
  assert.equal(share.partOf('saves/World/level.dat'), 'worlds');
  assert.equal(share.partOf('options.txt'), 'options');
  assert.equal(share.partOf('servers.dat'), 'servers');
  assert.equal(share.partOf('config/x.json'), 'other');
  for (const p of ['logs/latest.log', 'crash-reports/c.txt', 'screenshots/a.png', 'backups/w.zip', '.havihub/x', 'mods/a.jar.part']) assert.equal(share.partOf(p), null, p);
  for (const p of ['core/a.json', 'config/core.json', 'score.txt', 'config/x/core']) assert.equal(share.partOf(p), 'other', p);
  assert.equal(share.partOf('core', true), 'other', 'a folder with that name');
});

test('share: the choice leaves out files by name (on or off), parts, and worlds not picked', () => {
  const out = share.excluder(share.normalizeChoice({ options: false, without: { mods: ['B.jar'] }, worlds: ['Mine'] }));
  assert.equal(out('mods/a.jar'), false);
  assert.equal(out('mods/b.jar'), true, 'by name, whatever the case');
  assert.equal(out('mods/B.jar.disabled'), true, 'turned off too');
  assert.equal(out('options.txt'), true);
  assert.equal(out('servers.dat'), false);
  assert.equal(out('saves', true), false, 'the folder stays when a world goes');
  assert.equal(out('saves/Mine', true), false);
  assert.equal(out('saves/Mine/level.dat'), false);
  assert.equal(out('saves/Other', true), true);
  assert.equal(out('logs', true), true);
  const none = share.excluder(share.normalizeChoice({}));
  assert.equal(none('saves', true), true, 'no worlds unless picked');
  const all = share.excluder(share.normalizeChoice({ worlds: true }));
  assert.equal(all('saves/Any/level.dat'), false);
  assert.equal(share.normalizeChoice(null), null);
});

test('share: what the dialog lists of a profile', async () => {
  const c = await share.contentsOf(game, { worldNames: new Map([['Creativo', 'Mundo creativo']]) });
  assert.ok(c.mods.length >= 9, String(c.mods.length));
  const off = c.mods.find((m) => /EnchantmentDescriptions/.test(m.fileName));
  assert.equal(off.enabled, false, 'a mod turned off is listed as such');
  assert.ok(!off.fileName.endsWith('.disabled'), 'by its own name');
  assert.ok(c.mods.some((m) => m.name === 'Clumps'), 'named from its metadata');
  assert.deepEqual(c.resourcepacks.map((r) => r.fileName).sort(), ['Dark UI', 'Soft Shadows Pack.zip']);
  assert.deepEqual(c.worlds.map((w) => w.name).sort(), ['Hardcore', 'Hardcore - copia', 'Mundo creativo']);
  assert.equal(c.options, true);
  assert.equal(c.servers, true);
  assert.ok(c.other >= 1, 'the config folder');
});

const choice = { options: false, servers: false, without: { mods: ['Clumps-fabric-26.2-26.2.1.jar', 'BadOptimizations-2.4.1-26.2-fabric.jar'], resourcepacks: ['Dark UI'] }, worlds: ['Creativo'] };

test('share: a CurseForge (and FTB App) zip keeps to the choice', async () => {
  const dest = path.join(tmp, 'cf.zip');
  await modpacks.exportCurseZip(ID, dest, { name: 'Para FTB', choice, label: 'FTB App' });
  const names = await zip.listEntries(dest);
  const manifest = JSON.parse((await zip.readEntry(dest, 'manifest.json')).toString('utf8'));
  assert.equal(manifest.name, 'Para FTB');
  assert.ok(!manifest.files.some((f) => f.projectID === 256717), 'a CurseForge mod left out is not listed');
  assert.ok(!names.some((n) => /BadOptimizations/.test(n)), 'a copied mod left out is not copied');
  assert.ok(names.some((n) => /^overrides\/mods\/sodium-extra/.test(n)) || manifest.files.length > 0, 'the rest go');
  assert.ok(!names.some((n) => n.startsWith('overrides/resourcepacks/Dark UI')), 'a pack left out');
  assert.ok(names.includes('overrides/resourcepacks/Soft Shadows Pack.zip'));
  assert.ok(names.some((n) => n.startsWith('overrides/saves/Creativo/')), 'the world picked');
  assert.ok(!names.some((n) => n.startsWith('overrides/saves/Hardcore')), 'not the others');
  assert.ok(!names.includes('overrides/options.txt'));
  assert.ok(!names.includes('overrides/servers.dat'));
  assert.ok(names.includes('overrides/config/sodium-extra.json'));
  assert.ok(!names.some((n) => n.startsWith('overrides/logs/') || n.startsWith('overrides/screenshots/')));
});

test('share: a .mrpack (Modrinth, ATLauncher) can carry worlds now', async () => {
  const dest = path.join(tmp, 'pack.mrpack');
  await modpacks.exportMrpack(ID, dest, { name: 'Para ATLauncher', choice: { worlds: ['Hardcore'] } });
  const names = await zip.listEntries(dest);
  const index = JSON.parse((await zip.readEntry(dest, 'modrinth.index.json')).toString('utf8'));
  assert.equal(index.name, 'Para ATLauncher');
  assert.ok(names.some((n) => n.startsWith('overrides/saves/Hardcore/')));
  assert.ok(!names.some((n) => n.startsWith('overrides/saves/Creativo')));
  assert.ok(names.includes('overrides/options.txt'), 'the game settings go unless left out');
  // without a choice, as before: no worlds
  const plain = path.join(tmp, 'plain.mrpack');
  await modpacks.exportMrpack(ID, plain, {});
  assert.ok(!(await zip.listEntries(plain)).some((n) => n.startsWith('overrides/saves/')));
});

test('share: a Prism zip with a new name, without the mods left out nor their metadata', async () => {
  const dest = path.join(tmp, 'prism.zip');
  await modpacks.exportZip(ID, dest, { name: 'Copia para Juan', choice: { without: { mods: ['capes-1.5.11+26.2-fabric.jar'] } } });
  const names = await zip.listEntries(dest);
  assert.ok(!names.some((n) => /mods\/capes-/.test(n)), 'the mod');
  assert.ok(!names.some((n) => /\.index\/capes\.pw\.toml$/.test(n)), 'and its metadata');
  assert.ok(names.some((n) => /\.index\/clumps\.pw\.toml$/.test(n)), 'the others keep theirs');
  assert.ok(!names.some((n) => /\/saves\//.test(n)), 'no worlds unless picked');
  const cfg = (await zip.readEntry(dest, 'instance.cfg')).toString('utf8');
  assert.match(cfg, /^name=Copia para Juan$/m);
  // the profile itself keeps its name
  assert.match(fs.readFileSync(path.join(data, 'instances', ID, 'instance.cfg'), 'utf8'), /^name=\[26\.2\] Vanilla$/m);
});

test('share: the accounts mods keep, what was typed, who was seen and what a crash leaves go in no format', async () => {
  const OWN = ['command_history.txt', 'usercache.json', 'usernamecache.json', 'accounts.json', 'launcher_accounts_microsoft_store.json', 'essential/microsoft_accounts.json', 'config/ias.json', 'config/ias/accounts_v2.dat', 'meteor-client/accounts.nbt', 'wurst/alts.encrypted_json'];
  // (a memory dump has the session of who was playing)
  const DUMPS = ['hs_err_pid4242.log', 'hs_err_pid4242.mdmp', 'replay_pid4242.log', 'java_pid4242.hprof', 'config/spark/heap.hprof.gz', 'crash.dmp', 'rec.jfr', 'core', 'core.4242', 'core.java.1000.4242'];
  OWN.push(...DUMPS);
  const KEPT = ['essential/config.toml', 'config/sodium-extra.json', 'wurst/settings.json'];
  for (const f of OWN) {
    assert.equal(share.partOf(f), null, f);
    assert.equal(share.partOf(f.toUpperCase()), null, f);
  }
  for (const f of KEPT) assert.equal(share.partOf(f), 'other', f);
  const root = path.dirname(game);
  const made = [...OWN, ...KEPT.filter((f) => !fs.existsSync(path.join(game, f)))].map((f) => path.join(game, f));
  // (and Havi Hub's own folders beside the game folder)
  made.push(path.join(root, '.havihub-own-settings', 'options.txt'), path.join(root, 'hs_err_pid77.log'));
  for (const f of made) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'secret');
  }
  try {
    const none = (names) => assert.deepEqual(names.filter((n) => /accounts|\/ias|alts|command_history|usercache|usernamecache|havihub-own|_pid|hprof|dmp|jfr|\/core/i.test(n)), []);
    // as the local network asks for it, as "Exportar" does, and with a choice
    for (const opts of [{ includeWorlds: false, personalSettings: 'drop' }, {}, { choice: { worlds: true } }]) {
      const dest = path.join(tmp, 'own.zip');
      await modpacks.exportZip(ID, dest, opts);
      const names = await zip.listEntries(dest);
      assert.ok(names.includes('minecraft/essential/config.toml'), 'the rest goes');
      none(names);
    }
    for (const how of ['exportCurseZip', 'exportMrpack']) {
      const dest = path.join(tmp, `own-${how}.zip`);
      await modpacks[how](ID, dest, {});
      const names = await zip.listEntries(dest);
      assert.ok(names.includes('overrides/essential/config.toml'), how);
      none(names);
    }
  } finally {
    for (const f of made) fs.rmSync(f, { force: true });
  }
});

test('share: the account a profile is played with and its notes stay on this computer', async () => {
  const file = path.join(data, 'instances', ID, 'instance.cfg');
  const before = fs.readFileSync(file, 'utf8');
  const mine = /InstanceAccountId|UseAccountForInstance|notes|069a79f4|hunter2/i;
  fs.appendFileSync(file, 'UseAccountForInstance=true\nInstanceAccountId=069a79f444e94726a5befca90e38aaf5\nnotes="clave del server:\nhunter2"\n');
  fs.writeFileSync(`${file}.damaged-20261201-ab12`, 'notes=hunter2\n');
  try {
    // with this computer's settings or without them
    for (const personalSettings of ['drop', 'keep']) {
      const dest = path.join(tmp, 'account.zip');
      await modpacks.exportZip(ID, dest, { personalSettings });
      const text = (await zip.readEntry(dest, 'instance.cfg')).toString();
      assert.doesNotMatch(text, mine, personalSettings);
      assert.match(text, /^name=/m);
      assert.ok(!(await zip.listEntries(dest)).some((n) => /damaged/.test(n)), 'nor an old copy of the settings');
    }
    // a duplicate is of the same person: it has both
    const id = await modpacks.instances.clone(ID, { name: 'Copia', copyWorlds: false });
    const copy = await modpacks.instances.get(id);
    assert.equal(copy.notes, 'clave del server:\nhunter2');
    assert.match(fs.readFileSync(path.join(copy.root, 'instance.cfg'), 'utf8'), /^InstanceAccountId=069a79f444e94726a5befca90e38aaf5$/m);
    await modpacks.instances.remove(id);
  } finally {
    fs.writeFileSync(file, before);
    fs.rmSync(`${file}.damaged-20261201-ab12`, { force: true });
  }
});

test('share: a Technic pack has the game folder at its top and Fabric in bin/version.json', async () => {
  const dest = path.join(tmp, 'technic.zip');
  await modpacks.exportTechnicZip(ID, dest, { choice: { worlds: ['Creativo'] } });
  const names = await zip.listEntries(dest);
  const v = JSON.parse((await zip.readEntry(dest, 'bin/version.json')).toString('utf8'));
  assert.match(v.mainClass, /fabricmc/);
  assert.equal(v.inheritsFrom, '26.2');
  assert.ok(names.some((n) => n.startsWith('mods/fabric-api')), 'mods at the top, no overrides/');
  assert.ok(!names.some((n) => n.startsWith('overrides/')));
  assert.ok(!names.some((n) => n.endsWith('.pw.toml') || n.endsWith('.disabled')), 'no metadata, no mods turned off');
  assert.ok(names.some((n) => n.startsWith('saves/Creativo/')));
  assert.ok(names.includes('config/sodium-extra.json'));
});

test('share: Technic gets the Forge or NeoForge installer, the engine\'s own copy first', async () => {
  const fake = { getJson: async () => assert.fail('no profile for Forge'), getBuffer: async (url) => Buffer.from(url) };
  const forge = await share.technicBin({ mcVersion: '1.20.1', loader: { id: 'forge', version: '47.4.0' } }, { http: fake });
  assert.equal(forge[0].name, 'bin/modpack.jar');
  assert.equal(forge[0].buffer.toString(), 'https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.4.0/forge-1.20.1-47.4.0-installer.jar');
  const old = await share.technicBin({ mcVersion: '1.12.2', loader: { id: 'forge', version: '14.23.5.2860' } }, { http: fake });
  assert.match(old[0].buffer.toString(), /forge-1\.12\.2-14\.23\.5\.2860-universal\.jar$/);
  const neo = await share.technicBin({ mcVersion: '1.21.1', loader: { id: 'neoforge', version: '21.1.200' } }, { http: fake });
  assert.match(neo[0].buffer.toString(), /neoforged\/neoforge\/21\.1\.200\/neoforge-21\.1\.200-installer\.jar$/);
  const local = path.join(tmp, 'installer.jar');
  fs.writeFileSync(local, 'LOCAL');
  const mine = await share.technicBin({ mcVersion: '1.20.1', loader: { id: 'forge', version: '47.4.0' } }, { http: fake, local });
  assert.equal(mine[0].buffer.toString(), 'LOCAL');
  assert.deepEqual(await share.technicBin({ mcVersion: '1.21.8', loader: null }, { http: fake }), [], 'vanilla needs no bin');
  await assert.rejects(share.technicBin({ mcVersion: '1.12.2', loader: { id: 'liteloader', version: '1' } }, { http: fake }), (e) => e.code === 'TECHNIC_LOADER');
  assert.deepEqual(share.forgeUrls({ id: 'forge', version: '../x' }, '1.20.1'), [], 'no odd versions in a web address');
});

test('share: without the loader online, Technic says so plainly', async () => {
  const id = 'Survival 1.20.1';
  const orig = http.getBuffer;
  http.getBuffer = async () => {
    throw Object.assign(new Error('offline'), { code: 'NETWORK' });
  };
  try {
    await assert.rejects(modpacks.exportTechnicZip(id, path.join(tmp, 'off.zip'), {}), (e) => /No se pudo descargar lo que Technic necesita/.test(e.message));
  } finally {
    http.getBuffer = orig;
  }
});

test('share: the Minecraft .zip’s installer run again keeps what was played since', async () => {
  const { launcherFiles } = require('../src/main/platforms/plainpack');
  const dir = path.join(tmp, "it's here");
  const files = {
    'game/saves/Shared World/level.dat': 'day 1',
    'game/options.txt': 'fov:0',
    'game/config/a.json': 'pack',
    'game/mods/a.jar': 'a',
  };
  const put = (n, data) => {
    fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true });
    fs.writeFileSync(path.join(dir, n), data);
  };
  for (const [n, s] of Object.entries(files)) put(n, s);
  for (const f of launcherFiles({ name: 'Amigos', mcVersion: '1.21.1', loader: { id: 'vanilla' }, texts: { done: 'listo', already: 'ya' } }).files) put(f.name, f.buffer);
  // the launcher's folder: %APPDATA%\.minecraft, or ~/.minecraft (macOS keeps it in Library)
  const home = path.join(tmp, 'friend');
  const mc = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'minecraft') : path.join(home, '.minecraft');
  fs.mkdirSync(mc, { recursive: true });
  fs.writeFileSync(path.join(mc, 'launcher_profiles.json'), '{\n "profiles": {\n }\n}');
  const install = () =>
    process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'instalar.ps1')], { env: { ...process.env, APPDATA: home } })
      : execFileSync('sh', [path.join(dir, 'instalar.sh')], { env: { ...process.env, HOME: home } });
  const at = (n) => path.join(mc, 'modpacks', 'amigos', n);
  const got = (n) => fs.readFileSync(at(n), 'utf8');
  install();
  for (const [n, s] of Object.entries(files)) assert.equal(got(n.slice(5)), s, n);
  fs.writeFileSync(at('saves/Shared World/level.dat'), 'day 50');
  fs.writeFileSync(at('options.txt'), 'mine');
  fs.writeFileSync(at('config/a.json'), 'changed');
  // a newer .zip, with one more world
  put('game/saves/Second/level.dat', 'new');
  put('game/config/b.json', 'b');
  install();
  assert.equal(got('saves/Shared World/level.dat'), 'day 50');
  assert.equal(got('options.txt'), 'mine');
  assert.equal(got('saves/Second/level.dat'), 'new');
  assert.deepEqual([got('config/a.json'), got('config/b.json')], ['pack', 'b']);
  assert.ok(Object.keys(JSON.parse(fs.readFileSync(path.join(mc, 'launcher_profiles.json'), 'utf8')).profiles).some((k) => /amigos/.test(k)));
});
