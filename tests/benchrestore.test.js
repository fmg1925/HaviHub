// What one of Havi Hub's tests changes in a profile (its options, its mods,
// its Java settings) goes back, also when Havi Hub closed in the middle of it
// (src/main/app/bench.js recover)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'benchrestore-'));
const userData = path.join(tmp, 'user');
// Electron, as far as bench.js and what it loads need it
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : k === 'getPath' ? () => userData : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : k === 'getLocale' ? () => 'es' : k === Symbol.toPrimitive ? () => '' : stub),
  apply: () => stub,
  construct: () => stub,
});
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
// (the measuring agent is only copied: any file does, built or not)
const real = { existsSync: fs.existsSync, statSync: fs.statSync, readFile: fsp.readFile };
const isAgent = (p) => /[\\/]bench[\\/]havihub-bench\.jar$/.test(String(p));
fs.existsSync = (p) => isAgent(p) || real.existsSync(p);
fs.statSync = (p, ...a) => (isAgent(p) ? { size: 5 } : real.statSync(p, ...a));
fsp.readFile = (p, ...a) => (isAgent(p) ? Promise.resolve(Buffer.from('agent')) : real.readFile(p, ...a));

const state = require('../src/main/app/state');
const BENCH = require.resolve('../src/main/app/bench');
// a Havi Hub just opened: nothing in its memory
function freshBench() {
  delete require.cache[BENCH];
  return require(BENCH);
}
test.after(() => {
  Module._load = load;
  Object.assign(fs, { existsSync: real.existsSync, statSync: real.statSync });
  fsp.readFile = real.readFile;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const OPTIONS = 'maxFps:120\nfullscreen:false\n';
function profile(name) {
  const gameDir = path.join(tmp, 'instances', name, 'minecraft');
  fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });
  for (const m of ['a', 'b', 'c']) fs.writeFileSync(path.join(gameDir, 'mods', `${m}.jar`), m);
  fs.writeFileSync(path.join(gameDir, 'options.txt'), OPTIONS);
  const settings = { JavaPath: '/mine' };
  const open = { now: false };
  const deps = {
    launcher: { anyEngineRunning: () => false, isRunning: () => open.now, stop: () => true },
    instances: {
      get: async () => ({ id: name, name, gameDir, mcVersion: '1.12.2' }),
      getSettings: async () => ({ ...settings }),
      setSettings: async (id, p) => Object.assign(settings, p),
    },
    content: { list: async () => ({ items: [] }) },
    launch: async () => ({ pid: 1 }),
  };
  return { id: name, gameDir, settings, open, deps, mods: () => fs.readdirSync(path.join(gameDir, 'mods')).sort(), options: () => fs.readFileSync(path.join(gameDir, 'options.txt'), 'utf8') };
}
const VARIANT = { scenario: 'free', mode: 'menu', variant: { disable: ['a.jar', 'b.jar'], cfg: { JavaPath: '/tested' } } };
const ALL = ['a.jar', 'b.jar', 'c.jar'];

// a test of the profile that got to start its game, in a Havi Hub that then closes
async function midTest(p, bench = freshBench()) {
  state.ctx = { dataDir: tmp };
  await new Promise((resolve, reject) => {
    p.deps.launch = async () => (resolve(), { pid: 1 });
    bench.runOnce(p.id, VARIANT, p.deps).catch(reject);
  });
  assert.deepEqual(p.mods(), ['a.jar.disabled', 'b.jar.disabled', 'c.jar']);
  assert.equal(p.settings.JavaPath, '/tested');
  assert.notEqual(p.options(), OPTIONS);
}
const kept = () => fs.readdirSync(path.join(userData, 'benchmarks')).filter((f) => /^(run|cfg)-/.test(f));

test('Havi Hub closed in the middle of a test: the profile is itself again at the next start', async () => {
  const p = profile('P');
  await midTest(p);
  await freshBench().recover(p.deps);
  assert.deepEqual(p.mods(), ALL);
  assert.equal(p.options(), OPTIONS);
  assert.equal(p.settings.JavaPath, '/mine');
  assert.deepEqual(kept(), []);
});

test('with its game still open, when it closes', async () => {
  const p = profile('Q');
  await midTest(p);
  const bench = freshBench();
  p.open.now = true;
  await bench.recover(p.deps);
  assert.deepEqual(p.mods(), ['a.jar.disabled', 'b.jar.disabled', 'c.jar']);
  p.open.now = false;
  state.services = { instances: p.deps.instances };
  bench.onGameEnded({ id: 'Q', running: false });
  for (let i = 0; i < 100 && kept().length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(p.mods(), ALL);
  assert.equal(p.options(), OPTIONS);
  assert.equal(p.settings.JavaPath, '/mine');
});

test('a mod that could not go back is not forgotten, not even by the next test', async () => {
  const p = profile('R');
  await midTest(p);
  const rename = fsp.rename;
  fsp.rename = async (a, b) => {
    if (String(a).endsWith('b.jar.disabled')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return rename(a, b);
  };
  try {
    await freshBench().recover(p.deps);
    assert.deepEqual(p.mods(), ['a.jar', 'b.jar.disabled', 'c.jar']);
    assert.equal(kept().length, 1);
    await midTest(p);
  } finally {
    fsp.rename = rename;
  }
  await freshBench().recover(p.deps);
  assert.deepEqual(p.mods(), ALL);
  assert.equal(p.options(), OPTIONS);
  assert.deepEqual(kept(), []);
});

test('a test whose Java settings could not be written changes nothing', async () => {
  const p = profile('S');
  state.ctx = { dataDir: tmp };
  p.deps.instances.setSettings = async () => {
    throw new Error('no room');
  };
  await assert.rejects(freshBench().runOnce('S', VARIANT, p.deps), /no room/);
  assert.deepEqual(p.mods(), ALL);
  assert.equal(p.options(), OPTIONS);
});
