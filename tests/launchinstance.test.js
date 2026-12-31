// "Jugar" on a profile that is open already (src/main/app/api/instances.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const Module = require('node:module');

// Electron, as far as what is loaded here needs it
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === 'getPath' ? () => os.tmpdir() : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : stub),
  apply: () => stub,
  construct: () => stub,
});
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
const state = require('../src/main/app/state');
const { launchInstance } = require('../src/main/app/api/instances');
test.after(() => (Module._load = load));

test('a game that is open keeps its own record when "Jugar" is pressed again', async () => {
  const done = [];
  state.config = { get: () => ({}) };
  state.services = {
    instances: { get: async () => null, getSettings: async () => ({}) },
    accounts: { list: async () => [{ name: 'Ana', active: true }] },
    launcher: { ready: async () => false, launch: async () => (done.push('launch'), { already: true }) },
    activity: { prepare: async () => (done.push('prepare'), {}), cancel: async () => done.push('cancel') },
  };
  assert.deepEqual(await launchInstance('p'), { already: true });
  assert.deepEqual(done, []);
});

test('a shortcut that opens Havi Hub with its game open already: the game is found first', async () => {
  const done = [];
  let open = false;
  state.openGames = new Promise((r) => setTimeout(r, 50)).then(() => (open = true));
  state.services = {
    instances: { get: async () => null, getSettings: async () => ({}) },
    accounts: { list: async () => [{ name: 'Ana', active: true }] },
    launcher: { isRunning: () => open, ready: async () => !open, launch: async () => (done.push('launch'), {}) },
  };
  assert.deepEqual(await launchInstance('p'), { already: true });
  assert.deepEqual(done, []);
  state.openGames = null;
});
