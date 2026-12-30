// Havi Hub's data folder: the one in the settings when it is opened, and one
// the person picks (datadir.js, app/api/app.js).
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
const { openDataDir, prepareNew } = require('../src/main/datadir');
const state = require('../src/main/app/state');
const appApi = require('../src/main/app/api/app');
const dataApi = require('../src/main/app/api/data');

async function folder(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-datadir-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("a chosen data folder that isn't there is an error, and is not made", async (t) => {
  const dir = path.join(await folder(t), 'disk', 'HaviHub');
  await assert.rejects(openDataDir(dir, true), (e) => e.why === 'missing');
  assert.equal(fs.existsSync(path.dirname(dir)), false);
  // the empty mount point of a disk that isn't connected
  fs.mkdirSync(dir, { recursive: true });
  await assert.rejects(openDataDir(dir, true), (e) => e.why === 'missing');
  assert.deepEqual(fs.readdirSync(dir), []);
  // there again
  fs.mkdirSync(path.join(dir, 'instances'));
  await openDataDir(dir, true);
});

test("Havi Hub's own data folder is made the first time", async (t) => {
  const dir = path.join(await folder(t), 'launcher');
  await openDataDir(dir, false);
  assert.ok(fs.existsSync(path.join(dir, 'instances')));
});

test('no permission is said as such', async (t) => {
  const dir = await folder(t);
  t.mock.method(fsp, 'readdir', async () => {
    throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
  });
  await assert.rejects(openDataDir(dir, true), (e) => e.why === 'denied');
});

test("a folder that can't be written to is refused before anything is saved", async (t) => {
  const dir = await folder(t);
  const real = fsp.writeFile;
  const m = t.mock.method(fsp, 'writeFile', (p, ...a) => (String(p).startsWith(dir) ? Promise.reject(Object.assign(new Error('EROFS'), { code: 'EROFS' })) : real(p, ...a)));
  await assert.rejects(prepareNew(dir), /No se puede escribir en esa carpeta/);
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing left in it');
  m.mock.restore();
  await prepareNew(dir);
  assert.deepEqual(fs.readdirSync(dir), ['instances']);
});

test("Prism Launcher's own folder isn't taken as Havi Hub's", async (t) => {
  const dir = await folder(t);
  const cfg = path.join(dir, 'prismlauncher.cfg');
  fs.writeFileSync(cfg, '[General]\nApplicationTheme=dark\nInstanceDir=D:/Juegos\n');
  const before = fs.readFileSync(cfg, 'utf8');
  await assert.rejects(prepareNew(dir), /es de otro launcher/);
  assert.equal(fs.readFileSync(cfg, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(dir), ['prismlauncher.cfg']);
  // one of its usual places, also without settings yet
  process.env.PRISMLAUNCHER_DATA_DIR = path.join(dir, 'prism');
  t.after(() => delete process.env.PRISMLAUNCHER_DATA_DIR);
  await assert.rejects(prepareNew(path.join(dir, 'prism')), /es de otro launcher/);
  // one Havi Hub used before is its own
  fs.writeFileSync(cfg, '[General]\nApplicationTheme=havihub\n');
  await prepareNew(dir);
});

test('the profiles are not changed for others with a game open or a task going on', async () => {
  const saved = [];
  state.config = { get: () => ({}), update: async (p) => saved.push(p) };
  let running = ['Pack'];
  let tasks = [];
  state.services = { launcher: { anyEngineRunning: () => false, runningIds: () => running }, tasks: { running: () => tasks } };
  state.sharing = { enable: async () => saved.push('enable'), disable: async () => saved.push('disable') };
  for (const change of [() => appApi['app.setDataDir'](''), () => dataApi['share.enable']({}), () => dataApi['share.disable']()]) {
    running = ['Pack'];
    tasks = [];
    await assert.rejects(change(), /Cierra el juego antes/);
    running = [];
    tasks = [{ kind: 'modpack' }];
    await assert.rejects(change(), /Espera a que terminen/);
  }
  assert.deepEqual(saved, []);
});
