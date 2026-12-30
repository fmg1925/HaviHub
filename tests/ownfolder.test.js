// A folder of the profile that is a link: the person's own, or one a mod left
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yazl = require('yazl');
const gamefs = require('../src/main/util/gamefs');
const { Content } = require('../src/main/prism/content');
const { Worlds } = require('../src/main/prism/worlds');
const { WorldPoints } = require('../src/main/prism/worldpoints');
const { History } = require('../src/main/history');
const folders = require('../src/main/prism/folders');
const deps = require('../src/main/prism/deps');
const shared = require('../src/main/prism/sharedpacks');
const KIND = process.platform === 'win32' ? 'junction' : 'dir';

function setup(t, { synced = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-own-'));
  const root = path.join(base, 'instances', 'P');
  const game = path.join(root, 'minecraft');
  const real = synced ? path.join(base, 'synced', 'P') : game;
  const outside = path.join(base, 'outside');
  for (const d of [root, real, outside]) fs.mkdirSync(d, { recursive: true });
  if (synced) fs.symlinkSync(real, game, KIND);
  fs.writeFileSync(path.join(root, 'instance.cfg'), '');
  const inst = { locate: async () => root };
  t.after(() => {
    gamefs.configure({ linkTargets: () => [] });
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { base, root, game, real, outside, inst, content: new Content(inst, path.join(base, 'cache')), worlds: new Worlds(inst), points: new WorldPoints(inst, async () => path.join(base, 'data')) };
}
const link = (to, at) => fs.symlinkSync(to, at, KIND);
const LINKED = { code: 'LINKED_FOLDER' };
const jar = (file) =>
  new Promise((ok, no) => {
    const z = new yazl.ZipFile();
    z.addBuffer(Buffer.from('{"id":"a"}'), 'fabric.mod.json');
    z.end();
    z.outputStream.pipe(fs.createWriteStream(file)).on('close', ok).on('error', no);
  });

test('a content folder that leads out of the profile: nothing out there changes', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.outside, 'v.jar'), 'THEIRS');
  link(s.outside, path.join(s.game, 'mods'));
  const mine = path.join(s.base, 'v.jar');
  await jar(mine);
  await assert.rejects(s.content.remove('P', 'mods', 'v.jar'), LINKED);
  await assert.rejects(s.content.setEnabled('P', 'mods', 'v.jar', false), LINKED);
  assert.equal((await s.content.addFiles('P', 'mods', [mine])).left[0].code, 'LINKED_FOLDER');
  await assert.rejects(s.content.setLocked('P', 'mods', 'v.jar', true), LINKED);
  assert.deepEqual(fs.readdirSync(s.outside), ['v.jar']);
  assert.equal(fs.readFileSync(path.join(s.outside, 'v.jar'), 'utf8'), 'THEIRS');
  // it is still listed
  assert.equal((await s.content.list('P', 'mods')).items.length, 1);
});

test('.index as a link, and a link that leads nowhere, are refused too', async (t) => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.game, 'mods'));
  link(s.outside, path.join(s.game, 'mods', '.index'));
  fs.writeFileSync(path.join(s.game, 'mods', 'a.jar'), 'x');
  await assert.rejects(s.content.setLocked('P', 'mods', 'a.jar', true), LINKED);
  assert.deepEqual(fs.readdirSync(s.outside), []);
  link(path.join(s.base, 'nowhere'), path.join(s.game, 'resourcepacks'));
  await assert.rejects(gamefs.ownDir(s.game, path.join(s.game, 'resourcepacks')), LINKED);
});

test('worlds in a saves/ that leads out: not removed, copied into, nor replaced', async (t) => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.outside, 'W'));
  fs.writeFileSync(path.join(s.outside, 'W', 'level.dat'), 'x');
  link(s.outside, path.join(s.game, 'saves'));
  await assert.rejects(s.worlds.remove('P', 'W'), LINKED);
  await assert.rejects(s.worlds.duplicate('P', 'W'), LINKED);
  s.points.read = async () => [{ id: 'p' }];
  await assert.rejects(s.points.restore('P', 'W', 'p'), LINKED);
  await assert.rejects(s.points.openAsCopy('P', 'W', 'p'), LINKED);
  assert.deepEqual(fs.readdirSync(s.outside), ['W']);
});

test('a synced profile (its whole game folder is a link) works as always', async (t) => {
  const s = setup(t, { synced: true });
  const mine = path.join(s.base, 'v.jar');
  await jar(mine);
  assert.deepEqual((await s.content.addFiles('P', 'mods', [mine])).added, [{ name: 'v.jar', kind: 'mods' }]);
  await s.content.setLocked('P', 'mods', 'v.jar', true);
  await s.content.setEnabled('P', 'mods', 'v.jar', false);
  await s.content.remove('P', 'mods', 'v.jar.disabled');
  fs.mkdirSync(path.join(s.real, 'saves', 'W'), { recursive: true });
  fs.writeFileSync(path.join(s.real, 'saves', 'W', 'level.dat'), 'x');
  assert.equal(await s.worlds.duplicate('P', 'W'), 'W - copia');
  await s.worlds.remove('P', 'W');
  assert.deepEqual(fs.readdirSync(path.join(s.real, 'saves')), ['W - copia']);
  await folders.create(s.game, 'mods', 'F');
  await deps.markAuto(s.game, 'modrinth:a', { name: 'a', forName: 'b' });
  assert.equal((await folders.read(s.game)).folders.length, 1);
  assert.deepEqual((await deps.readAuto(s.game)).mods['modrinth:a'].for, ['b']);
});

test("the person's own link: allowed where that profile's game may write", async (t) => {
  const s = setup(t);
  link(s.outside, path.join(s.game, 'mods'));
  const mine = path.join(s.base, 'v.jar');
  await jar(mine);
  gamefs.configure({ linkTargets: () => [path.join(s.base, 'other')] });
  assert.equal((await s.content.addFiles('P', 'mods', [mine])).left[0].code, 'LINKED_FOLDER');
  gamefs.configure({ linkTargets: (game) => (assert.equal(game, s.game), [s.outside]) });
  assert.deepEqual((await s.content.addFiles('P', 'mods', [mine])).added, [{ name: 'v.jar', kind: 'mods' }]);
  gamefs.configure({ linkTargets: () => null }); // not isolated
  await s.content.remove('P', 'mods', 'v.jar');
  assert.deepEqual(fs.readdirSync(s.outside).filter((f) => f !== '.index'), []);
});

test('packs in every profile: not placed in, nor taken out of, a linked folder', async (t) => {
  const s = setup(t);
  link(s.outside, path.join(s.game, 'resourcepacks'));
  const one = path.join(s.base, 'instances', 'One', 'minecraft');
  fs.mkdirSync(path.join(one, 'resourcepacks'), { recursive: true });
  fs.writeFileSync(path.join(one, 'resourcepacks', 'p.zip'), 'pack');
  const r = await shared.share(s.base, { kind: 'resourcepacks', from: 'One', gameDir: one, fileName: 'p.zip' }, [{ id: 'P', gameDir: s.game }]);
  assert.equal(r.placed, 0);
  assert.deepEqual(fs.readdirSync(s.outside), []);
});

test('.havihub/*.json: never written through a link', async (t) => {
  const s = setup(t);
  const victim = path.join(s.outside, 'bashrc');
  fs.writeFileSync(victim, 'mine');
  fs.mkdirSync(path.join(s.game, '.havihub'));
  for (const f of ['folders.json', 'autodeps.json']) fs.symlinkSync(victim, path.join(s.game, '.havihub', `${f}.tmp`));
  await folders.create(s.game, 'mods', 'F');
  await deps.markAuto(s.game, 'modrinth:a', { name: 'a' });
  assert.equal(fs.readFileSync(victim, 'utf8'), 'mine');
  fs.rmSync(path.join(s.game, '.havihub'), { recursive: true });
  link(s.outside, path.join(s.game, '.havihub'));
  await assert.rejects(folders.create(s.game, 'mods', 'G'));
  assert.deepEqual(fs.readdirSync(s.outside), ['bashrc']);
});

test('going back to a point keeps what could not be kept first', async (t) => {
  const s = setup(t);
  const h = new History({ dataDir: () => path.join(s.base, 'data'), locate: async () => ({ root: s.root, gameDir: s.game }) });
  const file = (n) => path.join(s.game, 'config', n);
  fs.mkdirSync(path.join(s.game, 'config'));
  fs.writeFileSync(file('a.txt'), '1');
  const { point } = await h.snapshot('P', { label: 'n' });
  fs.writeFileSync(file('a.txt'), '2');
  fs.writeFileSync(file('mine.json'), 'hours');
  const keep = h.keep.bind(h);
  h.keep = async (g, abs, sha) => (/mine|a\.txt/.test(abs) ? false : keep(g, abs, sha));
  const r = await h.restore('P', point.id);
  assert.equal(fs.readFileSync(file('mine.json'), 'utf8'), 'hours');
  assert.equal(fs.readFileSync(file('a.txt'), 'utf8'), '2');
  assert.deepEqual(r.kept.sort(), ['config/a.txt', 'config/mine.json']);
  h.keep = keep;
  await h.restore('P', point.id);
  assert.ok(!fs.existsSync(file('mine.json')));
  assert.equal(fs.readFileSync(file('a.txt'), 'utf8'), '1');
});
