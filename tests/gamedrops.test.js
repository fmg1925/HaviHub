// A pack dropped on the game's window (app/gamedrops.js): the path in the
// game's log, what is offered, and that nothing is copied without the answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hh-drops-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const realLoad = Module._load;
Module._load = function load(req, parent, ...rest) {
  if (req === 'electron') return { nativeTheme: {}, Notification: { isSupported: () => false }, app: { on() {}, getPath: () => tmp, getVersion: () => '0.0.0', getName: () => 'x', isPackaged: false } };
  return realLoad.call(this, req, parent, ...rest);
};
const state = require('../src/main/app/state');
const drops = require('../src/main/app/gamedrops');
Module._load = realLoad;
const { writeZip } = require('../src/main/util/zip');

test('the path comes from the game’s own two lines, in Vanilla’s and Forge’s form', () => {
  const linux = (l) => drops.droppedPath(l, 'linux');
  assert.equal(linux('[12:00:00] [Render thread/WARN]: Path /home/ana/Descargas/mi pack.zip does not seem like pack'), '/home/ana/Descargas/mi pack.zip');
  assert.equal(linux('[27Dec2026 12:00:00.1] [Render thread/WARN] [net.minecraft.client.gui.screens.packs.PackSelectionScreen/]: Failed to check /a/b.zip for packs'), '/a/b.zip');
  assert.equal(linux('[12:00:00] [Render thread/INFO]: [CHAT] <x> Path /a/b.zip does not seem like pack'), '');
  assert.equal(linux('[12:00:00] [Render thread/INFO]: [CHAT] [a/WARN]: Path /a/b.zip does not seem like pack'), '');
  for (const p of ['b.zip', '/a/../b.zip', '/proc/1/root/a.zip', '/a/\u202epiz.b']) assert.equal(linux(`[1] [a/WARN]: Path ${p} does not seem like pack`), '', p);
});

test('on Windows only a path of this computer: another one would get the person’s sign-in', () => {
  const win = (p) => drops.droppedPath(`[1] [a/WARN]: Path ${p} does not seem like pack`, 'win32');
  assert.equal(win('C:\\Users\\Ana Ñ\\Downloads\\a.zip'), 'C:\\Users\\Ana Ñ\\Downloads\\a.zip');
  for (const p of ['\\\\server\\share\\a.zip', '//server/share/a.zip', '\\\\?\\C:\\a.zip', 'C:a.zip', 'C:\\a.zip:x', 'C:\\a\\..\\b.zip']) assert.equal(win(p), '', p);
});

test('a resource pack is offered once, and copied only when the person says so', async () => {
  const zipOf = async (name, files) => {
    const out = path.join(tmp, name);
    await writeZip(out, files.map((n) => ({ name: n, buffer: Buffer.from('{}') })));
    return out;
  };
  const pack = await zipOf('mi pack.zip', ['pack.mcmeta', 'assets/minecraft/lang/es_es.json']);
  const data = await zipOf('datos.zip', ['pack.mcmeta', 'data/a/b.json']);
  const other = await zipOf('fotos.zip', ['a.txt']);
  assert.equal(await drops.kindOf(pack), 'resourcepack');
  assert.equal(await drops.kindOf(data), 'datapack');
  assert.equal(await drops.kindOf(other), '');
  assert.equal(await drops.kindOf(path.join(tmp, 'no.zip')), '');
  const told = [];
  const copied = [];
  state.win = { isDestroyed: () => false, isFocused: () => true, webContents: { send: (e, ch, p) => ch === 'game:dropped' && told.push(p) } };
  state.services = { instances: { get: async (id) => ({ id, name: 'Perfil' }) }, content: { addFiles: async (id, kind, files) => (copied.push([id, kind, ...files]), { added: files.map((name) => ({ name, kind })), left: [], notes: [] }) } };
  // (the path as it comes, whatever system the test runs on)
  const say = (p) => drops.onLines('p', [`[12:00:00] [Render thread/WARN]: Path ${p} does not seem like pack`]);
  await say(other);
  assert.equal(told.length, 0);
  await say(pack);
  assert.equal(told.length, 1);
  assert.deepEqual([told[0].file, told[0].kind, told[0].name], [pack, 'resourcepack', 'Perfil']);
  await say(data);
  assert.equal(told.length, 1); // one at a time
  assert.equal(await drops.answer('0000000000000000', true), false);
  assert.equal(await drops.answer(told[0].req, true), true);
  assert.deepEqual(copied, [['p', 'resourcepacks', pack]]);
  await say(pack);
  assert.equal(told.length, 1); // not again so soon
  await say(data);
  assert.equal(told[1].kind, 'datapack');
  assert.equal(await drops.answer(told[1].req, true), false);
  assert.equal(copied.length, 1);
});
