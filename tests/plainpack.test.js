// "Compartir perfil" → "Otro launcher" → Minecraft: a .zip for the official
// Minecraft Launcher alone. Its Linux/macOS script is run here on a pretend
// .minecraft folder; the Windows one is checked for its quoting.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const http = require('../src/main/util/http');
const mock = require('../scripts/mock-net.cjs');
http.setFetch(mock.fetch);

const plain = require('../src/main/platforms/plainpack');
const { PrismContext } = require('../src/main/prism/paths');
const { AppConfig } = require('../src/main/appconfig');
const { Instances } = require('../src/main/prism/instances');
const { Modpacks } = require('../src/main/platforms/modpacks');
const { TaskManager } = require('../src/main/tasks');
const zip = require('../src/main/util/zip');

const TEXTS = {
  needLauncher: 'Open the launcher once.',
  needInstaller: 'Open {installer} first.',
  notFound: 'Could not add it.',
  done: 'Done: pick «{name}».',
  already: 'Already there.',
  readmeName: 'README.txt',
  readme: '{name}\n1. Steps\nFolder: .minecraft/{folder}',
};
const NAME = 'Juan\'s "pack" \\ & co';
const ID = '26.2 Vanilla';
let tmp, modpacks;

// the launcher's own file, as it writes it
const profiles = (list) =>
  JSON.stringify({ profiles: list, settings: { crashAssistance: true, enableAdvanced: false }, version: 3 }, null, 2).replace(/": /g, '" : ');

test.before(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-plain-'));
  const data = path.join(tmp, 'PrismLauncher');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'make-fixtures.mjs'), data]);
  const ctx = new PrismContext(data, null);
  const cfg = new AppConfig(path.join(tmp, 'ud'));
  await cfg.load();
  modpacks = new Modpacks({ ctxProvider: () => ctx, instances: new Instances(ctx, cfg), tasks: new TaskManager(() => {}), appConfig: cfg, emit: () => {} });
});
test.after(() => fsp.rm(tmp, { recursive: true, force: true }));

async function unpack(file, dir) {
  await fsp.mkdir(dir, { recursive: true });
  await zip.extractPrefix(file, '', dir);
  return dir;
}
function runSh(dir, home) {
  return spawnSync('sh', [path.join(dir, 'instalar.sh')], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
}

test('plain: a Fabric profile gets its version file, the game folder and the scripts', async () => {
  const dest = path.join(tmp, 'fabric.zip');
  await modpacks.exportPlainZip(ID, dest, { name: NAME, memoryMb: 4096, texts: TEXTS, choice: { worlds: ['Creativo'] } });
  const names = await zip.listEntries(dest);
  const vfile = names.find((n) => /^versions\/fabric-loader-[^/]+-26\.2\/fabric-loader-[^/]+-26\.2\.json$/.test(n));
  assert.ok(vfile, 'Fabric as its installer leaves it');
  const v = JSON.parse((await zip.readEntry(dest, vfile)).toString('utf8'));
  assert.equal(v.inheritsFrom, '26.2');
  for (const f of ['instalar-windows.bat', 'instalar.ps1', 'instalar.sh', 'README.txt']) assert.ok(names.includes(f), f);
  assert.ok(names.some((n) => n.startsWith('game/mods/fabric-api')));
  assert.ok(names.some((n) => n.startsWith('game/saves/Creativo/')));
  assert.ok(!names.some((n) => n.endsWith('.pw.toml') || n.endsWith('.disabled')));
  const readme = (await zip.readEntry(dest, 'README.txt')).toString('utf8');
  assert.match(readme, /Juan's "pack"/);
  assert.match(readme, /\.minecraft\/modpacks\/juan-s-pack-co/);

  // Linux: a launcher with one profile already
  const dir = await unpack(dest, path.join(tmp, 'fabric'));
  const home = path.join(tmp, 'home1');
  const mc = path.join(home, '.minecraft');
  await fsp.mkdir(mc, { recursive: true });
  const before = profiles({ abc123: { created: '2025-01-01T00:00:00.000Z', icon: 'Grass', lastVersionId: 'latest-release', name: '', type: 'latest-release' } });
  await fsp.writeFile(path.join(mc, 'launcher_profiles.json'), before);
  let r = runSh(dir, home);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Done: pick «Juan's "pack"/);
  const after = JSON.parse(await fsp.readFile(path.join(mc, 'launcher_profiles.json'), 'utf8'));
  const p = after.profiles['havihub-juan-s-pack-co'];
  assert.equal(p.name, NAME, 'quotes and backslashes survive');
  assert.equal(p.type, 'custom');
  assert.equal(p.lastVersionId, v.id);
  // the folder as the script's shell writes it (on Windows, Git Bash's /c/… or /tmp/… form)
  const gameDir = path.join(mc, 'modpacks', 'juan-s-pack-co');
  const shHome = spawnSync('sh', ['-c', 'printf %s "$HOME"'], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' }).stdout;
  assert.equal(p.gameDir, process.platform === 'win32' ? `${shHome}/.minecraft/modpacks/juan-s-pack-co` : gameDir);
  assert.match(p.javaArgs, /^-Xmx4096M /);
  assert.ok(after.profiles.abc123, 'the others stay');
  assert.equal(after.version, 3);
  assert.equal(await fsp.readFile(path.join(mc, 'launcher_profiles.json.bak'), 'utf8'), before, 'a copy of how it was');
  assert.ok(fs.existsSync(path.join(mc, 'versions', v.id, `${v.id}.json`)));
  assert.ok(fs.readdirSync(path.join(gameDir, 'mods')).some((f) => f.startsWith('fabric-api')));
  // once more (a new version of the pack): no second entry, the old mods kept aside
  r = runSh(dir, home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Already there/);
  const again = await fsp.readFile(path.join(mc, 'launcher_profiles.json'), 'utf8');
  assert.equal(again.split('havihub-juan-s-pack-co').length, 2);
  assert.ok(fs.existsSync(path.join(gameDir, 'mods-anterior')));

  // a launcher with no profiles yet, and one never opened
  const home2 = path.join(tmp, 'home2');
  await fsp.mkdir(path.join(home2, '.minecraft'), { recursive: true });
  await fsp.writeFile(path.join(home2, '.minecraft', 'launcher_profiles.json'), profiles({}));
  r = runSh(dir, home2);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(await fsp.readFile(path.join(home2, '.minecraft', 'launcher_profiles.json'), 'utf8')).profiles['havihub-juan-s-pack-co']);
  r = runSh(dir, path.join(tmp, 'home3'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Open the launcher once/);
});

test('plain: the Windows script quotes what it is given', () => {
  const { ps1, bat } = plain.windowsScripts({ slug: 'x', name: "it's ‘odd’ $(rm -rf /)", versionId: '1.20.1', loaderVersion: '', installer: false, javaArgs: '', texts: { done: "Done 'now'\nrm", needLauncher: 'a', needInstaller: 'b' } });
  const s = ps1.toString('utf8');
  assert.equal(ps1[0], 0xef, 'with a BOM for PowerShell 5');
  assert.match(s, /\$name = 'it''s ‘‘odd’’ \$\(rm -rf \/\)'/);
  assert.match(s, /Write-Host 'Done ''now'' rm'/);
  assert.match(bat.toString(), /instalar\.ps1/);
});

test('plain: Forge and NeoForge go through their installer', async () => {
  assert.equal(plain.versionIdOf({ mcVersion: '1.20.1', loader: { id: 'forge', version: '47.4.0' } }), '1.20.1-forge-47.4.0');
  assert.equal(plain.versionIdOf({ mcVersion: '1.21.1', loader: { id: 'neoforge', version: '21.1.200' } }), 'neoforge-21.1.200');
  assert.equal(plain.versionIdOf({ mcVersion: '26.2', loader: { id: 'vanilla' } }), '26.2');
  assert.deepEqual(plain.installerUrls({ id: 'forge', version: '14.23.5.2860' }, '1.12.2')[0], 'https://maven.minecraftforge.net/net/minecraftforge/forge/1.12.2-14.23.5.2860/forge-1.12.2-14.23.5.2860-installer.jar');
  assert.deepEqual(plain.installerUrls({ id: 'forge', version: '1; rm' }, '1.20.1'), []);
  const own = plain.launcherFiles({ name: 'Forge pack', mcVersion: '1.20.1', loader: { id: 'forge', version: '47.4.0' }, installer: Buffer.from('jar'), texts: TEXTS });
  const names = own.files.map((f) => f.name);
  assert.ok(names.includes('forge-installer.jar'));
  assert.ok(!names.some((n) => n.startsWith('versions/')));
  const sh = own.files.find((f) => f.name === 'instalar.sh').buffer.toString();
  assert.match(sh, /loaderversion='47\.4\.0'/);
  assert.match(sh, /Open forge-installer\.jar first\./);
  // the installer not run yet: the script says so and changes nothing
  const dir = path.join(tmp, 'forge');
  await fsp.mkdir(dir, { recursive: true });
  for (const f of own.files) await fsp.writeFile(path.join(dir, f.name), f.buffer);
  const home = path.join(tmp, 'home4');
  await fsp.mkdir(path.join(home, '.minecraft'), { recursive: true });
  await fsp.writeFile(path.join(home, '.minecraft', 'launcher_profiles.json'), profiles({}));
  let r = runSh(dir, home);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Open forge-installer\.jar first/);
  // after it ran: found by the loader's version
  await fsp.mkdir(path.join(home, '.minecraft', 'versions', '1.20.1-forge-47.4.0'), { recursive: true });
  r = runSh(dir, home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(await fsp.readFile(path.join(home, '.minecraft', 'launcher_profiles.json'), 'utf8')).profiles['havihub-forge-pack'].lastVersionId, '1.20.1-forge-47.4.0');
});
