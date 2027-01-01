// The start of a profile that must be in the game sandbox (app/sandbox.js):
// its wrapper command has the sandbox whenever the engine would use it, also
// when something else writes the profile's settings meanwhile, and it doesn't
// start with what would go around it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-start-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const realLoad = Module._load;
const electron = { nativeTheme: {}, app: { on() {}, getPath: () => tmp, getVersion: () => '0.0.0', getName: () => 'x', getAppPath: () => tmp, isPackaged: false, commandLine: { hasSwitch: () => false } } };
Module._load = function load(req, parent, ...rest) {
  if (req === 'electron') return electron;
  return realLoad.call(this, req, parent, ...rest);
};
const state = require('../src/main/app/state');
const sandbox = require('../src/main/app/sandbox');
Module._load = realLoad;
const { IniFile } = require('../src/main/util/ini');
const { JavaInstaller } = require('../src/main/javainstall');
const { Launcher } = require('../src/main/prism/launch');
const { supported } = require('../src/main/sandbox');

const data = path.join(tmp, 'data');
const settings = { sandbox: { enabled: true, off: ['Fuera'] } };
state.ctx = { dataDir: data };
state.config = { get: () => settings };
const PREFIX = '"/x/havihub-sandbox.sh" --';
const profile = (id, ...lines) => {
  const root = path.join(data, 'instances', id);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'instance.cfg'), ['[General]', 'ConfigVersion=1.3', ...lines, ''].join('\n'));
  return root;
};
const general = (...lines) => fs.writeFileSync(path.join(data, 'prismlauncher.cfg'), ['[General]', 'ConfigVersion=1.3', ...lines, ''].join('\n'));
const wrapperOf = async (root) => (await IniFile.load(path.join(root, 'instance.cfg'))).get('WrapperCommand');
fs.mkdirSync(data, { recursive: true });
general(`WrapperCommand="${PREFIX.replace(/"/g, '\\"')}"`);

test('a profile with its own commands gets the sandbox, however its switch is written', async () => {
  for (const [i, on] of ['OverrideCommands=true', 'OverrideCommands=1', 'OverrideCommands=TRUE', 'OverrideCommands=@ByteArray(true)', 'OverrideLaunchCmd=true', 'OverrideCommands=false\nOverrideCommands=true'].entries()) {
    const root = profile(`on ${i}`, on, 'WrapperCommand=gamemoderun');
    await sandbox.applyToInstance(root, PREFIX);
    assert.equal(await wrapperOf(root), `${PREFIX} gamemoderun`, on);
    await sandbox.applyToInstance(root, PREFIX);
    assert.equal(await wrapperOf(root), `${PREFIX} gamemoderun`, 'once');
    // off: the person's own again
    await sandbox.applyToInstance(root, '');
    assert.equal(await wrapperOf(root), 'gamemoderun');
  }
  const old = profile('old name', 'OverrideLaunchCmd=true', 'WrapperCmd=mine');
  await sandbox.applyToInstance(old, PREFIX);
  assert.equal(await wrapperOf(old), `${PREFIX} mine`);
  // without commands of its own: not touched at all
  const plain = profile('plain', 'OverrideCommands=false', 'WrapperCommand=kept');
  const before = fs.statSync(path.join(plain, 'instance.cfg')).mtimeMs;
  await sandbox.applyToInstance(plain, PREFIX);
  assert.equal(await wrapperOf(plain), 'kept');
  assert.equal(fs.statSync(path.join(plain, 'instance.cfg')).mtimeMs, before);
});

test('a Java downloaded while the profile is prepared keeps the sandbox in its settings', async () => {
  const root = profile('java', 'OverrideCommands=true', 'OverrideJavaLocation=false');
  const file = path.join(root, 'instance.cfg');
  const installer = new JavaInstaller({ dir: path.join(tmp, 'java'), tasks: null });
  installer.installed = async () => null;
  installer.install = async () => {
    await new Promise((r) => setTimeout(r, 60));
    return '/jdk/bin/java';
  };
  const cfg = await IniFile.load(file);
  await Promise.all([sandbox.applyToInstance(root, PREFIX), installer.ensureFor(cfg, '1.21.4')]);
  const now = await IniFile.load(file);
  assert.deepEqual([now.get('WrapperCommand'), now.get('JavaPath'), now.get('OverrideJavaLocation')], [PREFIX, '/jdk/bin/java', 'true']);
});

test('the last look before the engine: no sandbox in the command it will use, no start', { skip: !supported() }, async () => {
  const root = profile('last', 'OverrideCommands=true', 'WrapperCommand=mine');
  await assert.rejects(sandbox.checkStart('last', root), (e) => e.code === 'SANDBOX_UNAVAILABLE');
  await sandbox.applyToInstance(root, PREFIX);
  await sandbox.checkStart('last', root);
  await sandbox.checkStart('plain', profile('plain'));
  await sandbox.checkStart('Fuera', profile('Fuera', 'OverrideCommands=true', 'WrapperCommand=mine'));
});

test("variables that tell the sandbox another profile, or change its programs: the profile isn't started", { skip: !supported() }, async () => {
  const withEnv = (env) => {
    const cfg = new IniFile();
    cfg.set('Env', JSON.stringify(env));
    return profile('env', 'OverrideEnv=1', cfg.toString().split('\n')[1]);
  };
  await assert.rejects(sandbox.checkStart('env', withEnv({ INST_ID: 'Fuera' })), (e) => e.code === 'SANDBOX_ENV' && /INST_ID/.test(e.message));
  await assert.rejects(sandbox.checkJavaAgents('env', withEnv({ JAVA_TOOL_OPTIONS: '-javaagent:x.jar' })), (e) => e.code === 'JAVA_AGENT');
  if (process.platform === 'linux') await assert.rejects(sandbox.checkJavaAgents('env', withEnv({ LD_PRELOAD: '/x.so' })), (e) => e.code === 'SANDBOX_ENV');
  await sandbox.checkStart('env', withEnv({ MANGOHUD: '1', LD_PRELOAD: 'libgamemodeauto.so.0' }));
});

test('a worlds folder that leads where the isolated game can’t go: told before the start', { skip: !supported() }, async (t) => {
  const root = profile('links');
  const outside = path.join(tmp, 'mundos');
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(path.join(root, 'minecraft', 'other'), { recursive: true });
  const saves = path.join(root, 'minecraft', 'saves');
  const link = (to) => {
    fs.rmSync(saves, { recursive: true, force: true });
    fs.symlinkSync(to, saves, 'junction');
  };
  link(outside);
  await assert.rejects(sandbox.checkStart('links', root), (e) => e.code === 'LINKED_FOLDER' && e.message.includes('mundos'));
  settings.sandbox.folders = [{ path: outside, write: false }];
  t.after(() => delete settings.sandbox.folders);
  await assert.rejects(sandbox.checkStart('links', root), (e) => e.code === 'LINKED_FOLDER');
  settings.sandbox.folders = [{ path: outside, write: true }];
  await sandbox.checkStart('links', root);
  delete settings.sandbox.folders;
  link(path.join(root, 'minecraft', 'other'));
  await sandbox.checkStart('links', root);
});

test('a start that the last look refuses opens no engine, says why and leaves the accounts as they were', async () => {
  const said = [];
  let idle = 0;
  const l = new Launcher(() => ({ dataDir: data }), (ch, x) => said.push([ch, x]), {
    engine: { ensure: async () => path.join(tmp, 'no-such-engine') },
    lastCheck: async () => {
      throw new Error('not in the sandbox');
    },
    engineIdle: () => idle++,
  });
  await assert.rejects(l.launch('x'), /not in the sandbox/);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([l.isRunning('x'), l.engineInUse(), idle], [false, false, 1]);
  assert.ok(said.some(([ch, x]) => ch === 'instance:running' && x.running === false && /not in the sandbox/.test(x.error)));
});

// A mod that may write in the folder where the AppImage or the portable .exe
// is could put another program in its place, and it would run outside
test("a folder with Havi Hub's own program is only given to read", () => {
  const downloads = path.join(tmp, 'Descargas');
  const other = path.join(tmp, 'Mapas');
  for (const d of [downloads, other]) fs.mkdirSync(d, { recursive: true });
  const { app } = electron;
  const [packaged, exe] = [app.isPackaged, process.env.PORTABLE_EXECUTABLE_FILE];
  app.isPackaged = true;
  process.env.PORTABLE_EXECUTABLE_FILE = path.join(downloads, 'HaviHub.exe');
  fs.writeFileSync(process.env.PORTABLE_EXECUTABLE_FILE, '');
  try {
    assert.throws(() => sandbox.checkFolder(downloads, { write: true }), { code: 'OWN_PROGRAM' });
    assert.equal(sandbox.checkFolder(downloads), downloads);
    assert.equal(sandbox.checkFolder(other, { write: true }), other);
    // through a link, and the folder of the program that is running
    fs.symlinkSync(downloads, path.join(tmp, 'enlace'), 'junction');
    assert.throws(() => sandbox.checkFolder(path.join(tmp, 'enlace'), { write: true }), { code: 'OWN_PROGRAM' });
    assert.throws(() => sandbox.checkFolder(path.dirname(process.execPath), { write: true }), { code: 'OWN_PROGRAM' });
    // one added before this rule: still there, to read
    assert.deepEqual(sandbox.givenFolders([{ path: downloads, write: true }, { path: other, write: true }, { path: tmp, write: true }]), [
      { path: downloads, write: false },
      { path: other, write: true },
    ]);
  } finally {
    app.isPackaged = packaged;
    if (exe === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE;
    else process.env.PORTABLE_EXECUTABLE_FILE = exe;
  }
});

test('bubblewrap installed after a start that missed it: the next start finds it', { skip: process.platform !== 'linux' }, async (t) => {
  const real = require('../src/main/sandbox');
  const was = real.checkLinux;
  t.after(() => (real.checkLinux = was));
  let here = false;
  let looked = 0;
  real.checkLinux = async () => (looked++, here ? { ok: true, bwrap: '/usr/bin/bwrap' } : { ok: false, reason: 'missing' });
  assert.equal((await sandbox.status({ fresh: true })).available, false);
  here = true; // sudo apt install bubblewrap, as the error says
  assert.equal((await sandbox.status()).available, true);
  looked = 0;
  await sandbox.status();
  assert.equal(looked, 0, 'looked for once more only while it is missing');
});
