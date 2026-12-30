// Going back to a point, deleting a world or a profile, and moving profiles
// out of Prism Launcher are refused while another launcher has them open.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
const hung = require('../src/main/prism/hunggames');
let looked = [];
hung.gameOpenIn = async (dirs) => (looked.push(...dirs), true);
const state = require('../src/main/app/state');
const worlds = require('../src/main/app/api/worlds');
const instances = require('../src/main/app/api/instances');
const data = require('../src/main/app/api/data');

test('a profile open in another launcher is not changed whole', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hh-open-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'instances', 'Vida');
  const store = path.join(dir, 'synced', 'Vida');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(store, { recursive: true });
  fs.symlinkSync(store, path.join(root, 'minecraft'), 'junction');
  const theirs = path.join(dir, 'curseforge', 'Vida');
  const done = [];
  const service = (name) => new Proxy({}, { get: (x, k) => async () => done.push(`${name}.${String(k)}`) });
  state.config = { get: () => ({ sync: { groups: [{ store, members: [{ dir: theirs }] }] } }), update: async () => {} };
  state.services = { launcher: { isRunning: () => false }, instances: { locate: async () => root, get: async () => ({ name: 'Vida' }) }, worlds: service('worlds'), worldpoints: service('worldpoints'), importer: { launchSettingsFrom: async () => [], run: async () => done.push('import'), runFrom: async () => done.push('import') } };
  await assert.rejects(worlds['worlds.remove']('Vida', 'Casa'), /Cierra el juego antes/);
  await assert.rejects(worlds['worlds.restorePoint']('Vida', 'Casa', 'x'), /Cierra el juego antes/);
  await assert.rejects(instances['instances.remove']('Vida'), /Cierra el juego antes de eliminar/);
  for (const d of [root, store, theirs]) assert.ok(looked.includes(d), d);
  looked = [];
  await assert.rejects(data['import.run']({ srcDir: path.join(dir, 'prism'), ids: ['Vida'], move: true }), /Cierra el juego antes/);
  await assert.rejects(data['import.runFrom']({ srcDir: path.join(dir, 'prism'), ids: ['Vida'], move: true, launchSettings: 'keep' }), /Cierra el juego antes/);
  assert.equal(looked[0], path.join(dir, 'prism', 'instances', 'Vida'));
  assert.deepEqual(done, []);
});
