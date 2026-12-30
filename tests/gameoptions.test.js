// Opciones del perfil → Opciones del juego: a profile's options.txt, read and
// changed line by line, key bindings by name in every version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Instances } = require('../src/main/prism/instances');
const { keyFromOptions, keyForOptions } = require('../src/shared/mckeys-legacy');

function profile(mcVersion, text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-opts-'));
  fs.mkdirSync(path.join(root, 'minecraft'));
  if (text !== undefined) fs.writeFileSync(path.join(root, 'minecraft', 'options.txt'), text);
  const inst = new Instances(null, { get: () => ({}) });
  inst.get = async () => ({ root, mcVersion });
  return { inst, file: path.join(root, 'minecraft', 'options.txt') };
}

test('old key numbers read as names, and back', () => {
  assert.equal(keyFromOptions('42'), 'key.keyboard.left.shift');
  assert.equal(keyFromOptions('-100'), 'key.mouse.left');
  assert.equal(keyFromOptions('-99'), 'key.mouse.right');
  assert.equal(keyFromOptions('0'), 'key.keyboard.unknown');
  assert.equal(keyFromOptions('key.keyboard.g'), 'key.keyboard.g');
  for (const k of ['key.keyboard.left.shift', 'key.mouse.middle', 'key.keyboard.f5']) assert.equal(keyFromOptions(keyForOptions(k, '1.12.2')), k);
});

test('every line comes back in its order; a change touches only its line', async () => {
  const { inst, file } = profile('1.21.1', 'version:3955\nrenderDistance:12\nresourcePacks:["vanilla","file/x.zip"]\nkey_key.jei.showRecipe:key.keyboard.r:SHIFT\nsoundCategory_music:0.5\n');
  const o = await inst.gameOptions('x');
  assert.equal(o.exists, true);
  assert.deepEqual(o.options.map(([k]) => k), ['version', 'renderDistance', 'resourcePacks', 'key_key.jei.showRecipe', 'soundCategory_music']);
  assert.equal(o.options[2][1], '["vanilla","file/x.zip"]');
  await inst.setGameOptions('x', { renderDistance: '20', soundCategory_music: null, 'key_key.jei.showRecipe': 'key.keyboard.u:SHIFT', mouseSensitivity: '0.5', 'bad:key': '1', version: '1' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'version:3955\nrenderDistance:20\nresourcePacks:["vanilla","file/x.zip"]\nkey_key.jei.showRecipe:key.keyboard.u:SHIFT\nmouseSensitivity:0.5\n');
});

test('1.12: keys shown by name, written as the numbers it reads', async () => {
  const { inst, file } = profile('1.12.2', 'key_key.sneak:42:NONE\nkey_key.attack:-100\n');
  const o = await inst.gameOptions('x');
  assert.deepEqual(Object.fromEntries(o.options), { 'key_key.sneak': 'key.keyboard.left.shift:NONE', 'key_key.attack': 'key.mouse.left' });
  await inst.setGameOptions('x', { 'key_key.sneak': 'key.keyboard.c:NONE', 'key_key.attack': 'key.mouse.right' });
  assert.match(fs.readFileSync(file, 'utf8'), /key_key\.sneak:46:NONE\nkey_key\.attack:-99\n/);
});

test('a profile never started: no file, and one made with only what was changed', async () => {
  const { inst, file } = profile('1.20.1');
  assert.equal((await inst.gameOptions('x')).exists, false);
  await inst.setGameOptions('x', { fov: '0.25' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'version:999999\nfov:0.25\n');
  // nothing to change: the file is not written
  const before = fs.statSync(file).mtimeMs;
  assert.deepEqual(await inst.setGameOptions('x', {}), { changed: 0 });
  assert.equal(fs.statSync(file).mtimeMs, before);
});

// (a file can be opened through its folder, held open: util/gamefs.js)
const whereIs = (p) => {
  try {
    return path.join(fs.realpathSync(path.dirname(String(p))), path.basename(String(p)));
  } catch {
    return String(p);
  }
};
// options.txt can't be opened, `times` times (an antivirus, a backup)
function refused(t, file, times) {
  const open = fsp.open;
  const m = t.mock.method(fsp, 'open', (p, ...a) => (whereIs(p) === whereIs(file) && times-- > 0 ? Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' })) : open(p, ...a)));
  t.after(() => m.mock.restore());
}

test("an options.txt that can't be read for a moment loses nothing", async (t) => {
  const text = 'version:3955\nfov:0.5\nresourcePacks:["vanilla","file/x.zip"]\nkey_key.jump:key.keyboard.j\n';
  const { inst, file } = profile('1.21.1', text);
  refused(t, file, 2);
  await inst.setGameOptions('x', { fov: '0.1' });
  assert.equal(fs.readFileSync(file, 'utf8'), text.replace('0.5', '0.1'));
});

test("nor one that can't be read at all: it is said, and the file stays", async (t) => {
  const text = 'version:3955\nfov:0.5\nresourcePacks:["vanilla","file/x.zip"]\n';
  const { inst, file } = profile('1.21.1', text);
  inst.appConfig.get = () => ({ inGameDefaults: { enabled: true, fov: 90, keys: { 'key.jump': 'key.keyboard.j' } } });
  refused(t, file, Infinity);
  await assert.rejects(inst.setGameOptions('x', { fov: '0.1' }), /No se pudo leer/);
  await assert.rejects(inst.applyKeysTo('x'), /No se pudo leer/);
  await assert.rejects(inst.syncGameSettings('x'), /No se pudo leer/);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
});
