// Methods of the API (src/main/app/api) that decide something themselves, with
// a stand-in for Electron
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-api-'));
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === 'getPath' ? () => userData : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : stub),
  apply: () => stub,
  construct: () => stub,
});
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
const state = require('../src/main/app/state');
const logs = require('../src/main/app/api/logs');
const appApi = require('../src/main/app/api/app');
const { isPicture, mayShow } = require('../src/main/app/protocol');
const { titleFor } = require('../src/main/app/social-windows');
const { encodePng } = require('../scripts/png.cjs');

test.after(() => {
  Module._load = load;
  fs.rmSync(userData, { recursive: true, force: true });
});

test('a log that is uploaded goes covered: accounts, keys and paths', async () => {
  const accounts = path.join(userData, 'accounts.json');
  fs.writeFileSync(accounts, JSON.stringify({ accounts: [{ profile: { id: '0'.repeat(32), name: 'Havikun' }, ygg: { token: 'y'.repeat(40) } }] }));
  let sent = '';
  state.config = { get: () => ({ curseforgeApiKey: 'the-persons-key' }) };
  state.prismModrinthToken = 'the-modrinth-token';
  state.ctx = { dataDir: userData, accountsFile: () => accounts };
  state.services = { logs: { upload: async (text) => ((sent = text), 'https://mclo.gs/x') } };
  assert.equal(await logs['logs.upload'](`Setting user: Havikun\n${'y'.repeat(40)} the-persons-key the-modrinth-token\n/home/juan/x password=hunter2\n`), 'https://mclo.gs/x');
  assert.equal(sent, 'Setting user: {MINECRAFT_USERNAME}\n{TOKEN} {CURSEFORGE_KEY} {TOKEN}\n/home/{COMPUTER_USERNAME}/x password={HIDDEN}\n');
});

test('the page changes its settings, and not the ones Havi Hub keeps for itself', async () => {
  const saved = [];
  state.config = { get: () => ({}), update: async (p) => saved.push(p), snapshot: () => ({ ok: true }) };
  for (const patch of [
    { sync: {} },
    { sharedInstances: { enabled: true } },
    { previousVersions: [] },
    { engineCfKeyMark: 'x' },
    { theme: 1, groupImages: {} },
    { sandbox: { folders: [{ path: '/x', write: true }] } },
    { sandbox: { netAllow: ['a'] } },
  ])
    await assert.rejects(appApi['app.updateConfig'](patch), /Ajuste no válido/, JSON.stringify(patch));
  assert.deepEqual(saved, []);
  await appApi['app.updateConfig']({ sandbox: { enabled: true }, librarySort: 'name', dataDir: '/elsewhere' });
  assert.deepEqual(saved, [{ sandbox: { enabled: true }, librarySort: 'name' }]);
});

test("of the person's folders the page is given pictures only", async () => {
  const file = (name, data) => (fs.writeFileSync(path.join(userData, name), data), path.join(userData, name));
  const png = encodePng(64, 64, Buffer.alloc(64 * 64 * 4, 9));
  assert.equal(await isPicture(file('icon.png', png)), true);
  assert.equal(await isPicture(file('icon', png)), true, 'an icon with no ending');
  assert.equal(await isPicture(file('some.json', '{"token":"x"}')), false);
  assert.equal(await isPicture(file('prismlauncher.cfg', '[General]\n')), false);
  assert.equal(await isPicture(path.join(userData, 'nothing')), false);
});

test("profiles kept right in the person's folder: their pictures show, the rest of it doesn't", async () => {
  const home = path.join(userData, 'home');
  fs.mkdirSync(path.join(home, 'Mi pack', 'minecraft'), { recursive: true });
  fs.mkdirSync(path.join(home, 'Documents'));
  fs.writeFileSync(path.join(home, 'Mi pack', 'instance.cfg'), '');
  const before = [state.allowedRoots, state.wideRoots];
  state.allowedRoots = [path.join(userData, 'data')];
  state.wideRoots = [home];
  try {
    assert.equal(await mayShow(path.join(home, 'Mi pack', 'minecraft', 'icon.png')), true);
    assert.equal(await mayShow(path.join(home, 'Documents', 'photo.png')), false);
    assert.equal(await mayShow(path.join(home, 'photo.png')), false);
    assert.equal(await mayShow(path.join(home, 'Mi pack', '..', 'Documents', 'photo.png')), false);
    assert.equal(await mayShow(path.join(userData, 'data', 'a.png')), true);
  } finally {
    [state.allowedRoots, state.wideRoots] = before;
  }
});

test('the window to sign in to a network says the site it is on', () => {
  assert.equal(titleFor('X', 'https://x.com/login'), 'Havi Hub · X — x.com');
  assert.equal(titleFor('X', 'https://х.com/login'), 'Havi Hub · X — xn--u1a.com', 'a look-alike shows');
  assert.equal(titleFor('X', ''), 'Havi Hub · X');
});

test('a group does not take another’s name, and worlds are not copied while they are played', async () => {
  const api = require('../src/main/app/api/instances');
  const root = path.join(userData, 'instances', 'P');
  fs.mkdirSync(path.join(root, 'minecraft', 'saves'), { recursive: true });
  const done = [];
  const other = async (id) => void done.push(id);
  state.config = { get: () => ({ extraGroups: [] }), replaceKey: async () => {} };
  state.ctx = { dirs: async () => ({ primaryInstanceDir: path.join(userData, 'instances') }), groupsFile: () => path.join(userData, 'instgroups.json') };
  state.services = {
    launcher: { isRunning: () => true },
    instances: { list: async () => ({ groups: ['One', 'Two'] }), locate: async () => root, get: async () => ({ id: 'P', name: 'P' }), clone: other, renameGroupImage: async (...a) => done.push(a) },
    modpacks: { exportMrpack: other },
  };
  await assert.rejects(api['instances.renameGroup']('One', 'Two'), /Ya existe un grupo/);
  assert.deepEqual(done, []);
  await api['instances.renameGroup']('One', 'one');
  assert.deepEqual(done.splice(0), [['One', 'one']]);
  // no worlds: it can be copied while it is played
  await api['instances.clone']('P', { name: 'Q' });
  fs.mkdirSync(path.join(root, 'minecraft', 'saves', 'W'));
  await assert.rejects(api['instances.clone']('P', { name: 'Q' }), /Cierra el juego/);
  await api['instances.clone']('P', { name: 'Q', copyWorlds: false });
  assert.equal(done.length, 2);
  for (const opts of [{ launcher: 'modrinth', choice: { worlds: ['W'] } }, { format: 'zip' }, { format: 'curseforge', includeWorlds: true }]) await assert.rejects(api['instances.export']('P', opts), /Cierra el juego/, JSON.stringify(opts));
});
