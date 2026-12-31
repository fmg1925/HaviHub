// The folders Havi Hub settles on when it starts (src/main/app/env.js), as
// main.js calls it: an old "havi-hub" becomes "havihub", on Linux its profiles
// go on to ~/.local/share, and the synced profiles still work. Electron is a
// stand-in; everything in a home folder of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-start-'));
const root = path.join(__dirname, '..');
const LINUX = process.platform === 'linux';
const link = process.platform === 'win32' ? 'junction' : 'dir';

// a start of the app in these folders: what main.js does before anything reads them
function start(config, share) {
  const paths = { appData: config, userData: path.join(config, 'Havi Hub') };
  const deep = new Proxy(function () {}, { get: () => deep, apply: () => deep });
  const app = { isPackaged: false, getVersion: () => '0.0.0', getPath: (k) => paths[k], setPath: (k, v) => void (paths[k] = v), setAppUserModelId() {}, commandLine: { appendSwitch() {} } };
  const vars = { XDG_DATA_HOME: share, XDG_CACHE_HOME: path.join(share, 'cache'), LOCALAPPDATA: path.join(share, 'local') };
  const before = { ...process.env };
  const load = Module._load;
  Module._load = function (req, ...rest) {
    return req === 'electron' ? { app, protocol: deep } : load.call(this, req, ...rest);
  };
  const file = require.resolve('../src/main/app/env');
  delete require.cache[file];
  Object.assign(process.env, vars);
  delete process.env.HAVIHUB_USER_DATA;
  delete process.env.HAVIHUB_MOCK_NET;
  try {
    const env = require(file);
    env.start();
    env.settleFolders();
    return { userData: paths.userData, launcher: env.dirs.launcher || path.join(paths.userData, 'launcher') };
  } finally {
    Module._load = load;
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  }
}

test.after(() => fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

test('"havi-hub" with a synced profile: renamed, its links and paths follow, its mods are read, and the next start moves nothing', async () => {
  const config = path.join(work, 'config');
  const share = path.join(work, 'share');
  const oldUser = path.join(config, 'havi-hub');
  const newUser = path.join(config, 'havihub');
  const newData = LINUX ? path.join(share, 'havihub', 'launcher') : path.join(newUser, 'launcher');
  const data = path.join(oldUser, 'launcher');
  execFileSync(process.execPath, [path.join(root, 'scripts', 'make-fixtures.mjs'), data]);
  const profiles = fs.readdirSync(path.join(data, 'instances')).sort();
  // both game folders are links to one shared folder
  const store = path.join(data, 'synced', 'Compartido');
  const game = path.join(data, 'instances', '26.2 Vanilla', 'minecraft');
  const other = path.join(work, 'otro-launcher', 'Vanilla');
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.renameSync(game, store);
  fs.symlinkSync(store, game, link);
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.symlinkSync(store, other, link);
  fs.writeFileSync(path.join(oldUser, 'config.json'), JSON.stringify({ layout: 'curseforge', sync: { groups: [{ id: 'g1', name: 'Vanilla', store, members: [{ launcher: 'havi', dir: game, instanceId: '26.2 Vanilla' }, { launcher: 'curseforge', dir: other }] }] } }));

  const first = start(config, share);
  assert.deepEqual(first, { userData: newUser, launcher: newData });
  assert.deepEqual(fs.readdirSync(config), ['havihub']); // renamed, not copied
  assert.deepEqual(fs.readdirSync(path.join(newData, 'instances')).sort(), profiles);
  if (LINUX) assert.equal(fs.existsSync(path.join(newUser, 'launcher')), false);
  const newStore = path.join(newData, 'synced', 'Compartido');
  const cfg = JSON.parse(fs.readFileSync(path.join(newUser, 'config.json'), 'utf8'));
  assert.equal(cfg.layout, 'curseforge');
  assert.equal(cfg.sync.groups[0].store, newStore);
  for (const dir of [path.join(newData, 'instances', '26.2 Vanilla', 'minecraft'), other]) assert.equal(fs.realpathSync(dir), fs.realpathSync(newStore));

  // the profiles and the mods behind the link, as the page asks for them
  const { PrismContext } = require('../src/main/prism/paths');
  const { AppConfig } = require('../src/main/appconfig');
  const { Instances } = require('../src/main/prism/instances');
  const { Content } = require('../src/main/prism/content');
  const config2 = new AppConfig(newUser);
  await config2.load();
  const instances = new Instances(new PrismContext(newData, null), config2);
  const content = new Content(instances, path.join(work, 'cache'));
  const names = (await instances.list()).instances.map((i) => i.name);
  assert.ok(names.length >= 5 && names.includes('[26.2] Vanilla'), names.join(', '));
  assert.ok((await content.list('26.2 Vanilla', 'mods')).items.length >= 8);
  clearTimeout(content.saveTimer);

  const saved = fs.readFileSync(path.join(newUser, 'config.json'), 'utf8');
  assert.deepEqual(start(config, share), first);
  assert.deepEqual(fs.readdirSync(config), ['havihub']);
  assert.equal(fs.readFileSync(path.join(newUser, 'config.json'), 'utf8'), saved);
});

test('a first installation: "havihub", and no folder with an older name', () => {
  const config = path.join(work, 'fresh');
  fs.mkdirSync(config);
  const r = start(config, path.join(work, 'fresh-share'));
  assert.equal(r.userData, path.join(config, 'havihub'));
  assert.deepEqual(fs.readdirSync(config).filter((n) => n !== 'havihub'), []);
});
