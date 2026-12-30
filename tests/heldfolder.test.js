// A mod of an open game changes one of its folders for a link while Havi Hub
// works in it (util/gamefs.js hold, openRead, copyTree): nothing outside the
// profile is deleted, written or read. On Windows a sandboxed game can't make
// such links to where it may not write.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const gamefs = require('../src/main/util/gamefs');
const { Content } = require('../src/main/prism/content');
const { Worlds } = require('../src/main/prism/worlds');
const { Screenshots } = require('../src/main/prism/logs');
const { Platforms } = require('../src/main/platforms/unified');
const { modrinth } = require('../src/main/platforms/modrinth');
const http = require('../src/main/util/http');
const store = require('../src/main/contentStore');
const nbt = require('../src/main/util/nbt');

const linux = { skip: process.platform !== 'linux' };

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hh-held-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const root = path.join(dir, 'instances', 'P');
  const game = path.join(root, 'minecraft');
  fs.mkdirSync(path.join(home, 'Documents'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Documents', 'tesis.txt'), 'years');
  fs.mkdirSync(path.join(game, 'mods', '.index'), { recursive: true });
  fs.writeFileSync(path.join(root, 'instance.cfg'), '[General]\nname=P\n');
  fs.writeFileSync(path.join(root, 'mmc-pack.json'), '{"components":[{"uid":"net.minecraft","version":"1.21"},{"uid":"net.fabricmc.fabric-loader","version":"0.16"}]}');
  const instances = { locate: async () => root, get: async () => ({ id: 'P', root, mcVersion: '1.21', loader: { id: 'fabric', name: 'Fabric' } }) };
  // what the mod does: its folder aside, a link to the person's own in its place
  const swap = (name) => {
    fs.renameSync(path.join(game, name), path.join(game, `${name}-aside`));
    fs.symlinkSync(home, path.join(game, name), 'junction');
  };
  const intact = () => {
    assert.deepEqual(fs.readdirSync(home), ['Documents']);
    assert.equal(fs.readFileSync(path.join(home, 'Documents', 'tesis.txt'), 'utf8'), 'years');
  };
  return { dir, home, root, game, instances, swap, intact };
}

test('a folder held open is the same one whatever takes its name', linux, async (t) => {
  const { game, home, swap, intact } = setup(t);
  await gamefs.holding(game, path.join(game, 'mods'), {}, async (h) => {
    swap('mods');
    await fsp.writeFile(path.join(h.path, 'a.jar'), 'x');
    await fsp.rm(path.join(h.path, 'Documents'), { recursive: true, force: true });
  });
  intact();
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods-aside')).sort(), ['.index', 'a.jar']);
  // and one that leads out already is refused, also a folder inside it
  await assert.rejects(gamefs.hold(game, path.join(game, 'mods')), { code: 'LINKED_FOLDER' });
  await assert.rejects(gamefs.hold(game, path.join(game, 'mods', 'Documents')), { code: 'LINKED_FOLDER' });
  await assert.rejects(gamefs.hold(game, path.join(game, 'mods', '.index'), { make: true }), { code: 'LINKED_FOLDER' });
  assert.ok(!fs.existsSync(path.join(home, '.index')));
  await assert.rejects(gamefs.hold(game, home), { code: 'LINKED_FOLDER' });
  await assert.rejects(gamefs.hold(game, path.join(game, 'none')), { code: 'ENOENT' });
});

test('a mod updated with the game open: its folder changed for a link during the download', linux, async (t) => {
  const { dir, game, instances, swap, intact } = setup(t);
  // (the metadata is the game's too: the old file is called "Documents")
  fs.writeFileSync(path.join(game, 'mods', 'Documents'), '');
  fs.writeFileSync(path.join(game, 'mods', '.index', 'sodium.pw.toml'), 'filename="Documents"\nname="Sodium"\n[download]\nhash="0"\nhash-format="sha1"\n[update.modrinth]\nmod-id="AANobbMI"\nversion="OLD"\n');
  const v = { id: 'NEW', projectId: 'AANobbMI', name: '2', versionNumber: '2', type: 'release', loaders: ['fabric'], gameVersions: ['1.21'], dependencies: [], files: [{ primary: true, filename: 'sodium-2.jar', url: 'https://cdn.modrinth.com/x/sodium-2.jar', hashes: {}, size: 1 }] };
  t.mock.method(modrinth, 'version', async () => v);
  t.mock.method(modrinth, 'projects', async () => [{ id: 'AANobbMI', title: 'Sodium', slug: 'sodium' }]);
  t.mock.method(modrinth, 'versionsByHash', async () => ({}));
  t.mock.method(store, 'download', async (url, dest) => {
    swap('mods');
    await fsp.writeFile(dest, 'new');
  });
  const content = new Content(instances, path.join(dir, 'cache'));
  const p = new Platforms({ instances, content, tasks: { run: (n, o, fn) => fn({ progress() {} }) }, appConfig: { get: () => ({ writePrismMetadata: true }) }, emit() {}, isRunning: () => true });
  const r = await p.install({ source: 'modrinth', projectId: 'AANobbMI', versionId: 'NEW', instanceId: 'P', title: 'Sodium' });
  assert.equal(r.installed.length, 1);
  intact();
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods-aside')).sort(), ['.index', 'sodium-2.jar']);
});

test('two downloads of one file at once, through folders held apart, never share a part', linux, async (t) => {
  const { game } = setup(t);
  const src = path.join(game, 'src.bin');
  fs.writeFileSync(src, Buffer.alloc(1 << 20, 7));
  const url = require('node:url').pathToFileURL(src).href;
  const one = () => gamefs.holding(game, path.join(game, 'mods'), {}, (h) => http.download(url, path.join(h.path, 'a.jar'), { allowFile: true, as: path.join(game, 'mods', 'a.jar') }));
  await Promise.all([one(), one(), one()]);
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods')).sort(), ['.index', 'a.jar']);
  assert.equal(fs.statSync(path.join(game, 'mods', 'a.jar')).size, 1 << 20);
});

test('a world copied while its folder becomes a link: nothing of outside goes in', async (t) => {
  const { game, home, instances } = setup(t);
  const w = path.join(game, 'saves', 'W');
  fs.mkdirSync(path.join(w, 'region'), { recursive: true });
  fs.writeFileSync(path.join(w, 'level.dat'), 'x');
  fs.writeFileSync(path.join(w, 'region', 'r.0.0.mca'), 'chunk');
  fs.symlinkSync(home, path.join(w, 'data'), 'junction');
  const name = await new Worlds(instances).duplicate('P', 'W');
  const copy = path.join(game, 'saves', name);
  assert.equal(fs.readFileSync(path.join(copy, 'region', 'r.0.0.mca'), 'utf8'), 'chunk');
  // (the link goes as a link: in the sandbox it still leads nowhere)
  assert.ok(fs.lstatSync(path.join(copy, 'data')).isSymbolicLink());
});

test('a capture is never deleted through a folder that is a link', async (t) => {
  const { game, home, instances, intact } = setup(t);
  fs.symlinkSync(path.join(home, 'Documents'), path.join(game, 'screenshots'), 'junction');
  await assert.rejects(new Screenshots(instances).remove('P', 'tesis.txt'), { code: 'LINKED_FOLDER' });
  intact();
});

test('a small file that would fill the memory is not read', () => {
  // a list of 60 million empty things, a byte each
  const n = 60 * 1000 * 1000;
  const head = Buffer.from([10, 0, 0, 9, 0, 1, 0x61, 10, 0, 0, 0, 0]);
  head.writeInt32BE(n, 8);
  const file = zlib.gzipSync(Buffer.concat([head, Buffer.alloc(n)]), { level: 1 });
  assert.throws(() => nbt.parse(file), /NBT: too big/);
});

test('what a world or a server list says is shown as text, whatever it is', async (t) => {
  const { game, instances } = setup(t);
  fs.mkdirSync(path.join(game, 'saves', 'W'), { recursive: true });
  const compound = nbt.tag.compound({ a: nbt.tag.string('b') });
  fs.writeFileSync(path.join(game, 'saves', 'W', 'level.dat'), nbt.serialize({ name: '', value: { Data: nbt.tag.compound({ LevelName: compound, Version: nbt.tag.compound({ Name: compound }) }) } }));
  const [w] = await new Worlds(instances).list('P');
  assert.deepEqual([w.levelName, w.version], ['W', '']);
});
