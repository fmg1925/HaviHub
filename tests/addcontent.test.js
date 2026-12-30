// Adding files to a profile: whatever the person drops goes where the game
// looks for it, or the page is told what it is and why it isn't there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const zip = require('../src/main/util/zip');
const { sortOut } = require('../src/main/prism/whatis');
const { Content, writeMetadata } = require('../src/main/prism/content');
const { Security } = require('../src/main/security');

const LOADERS = { fabric: 'net.fabricmc.fabric-loader', forge: 'net.minecraftforge', neoforge: 'net.neoforged', quilt: 'org.quiltmc.quilt-loader' };
function setup(t, { loader = 'fabric', mc = '1.21.1', components = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-add-'));
  const inst = path.join(dir, 'instances', 'A');
  const game = path.join(inst, 'minecraft');
  const down = path.join(dir, 'Descargas');
  for (const d of [game, down]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(inst, 'instance.cfg'), '[General]\n');
  fs.writeFileSync(path.join(inst, 'mmc-pack.json'), JSON.stringify({ components: [{ uid: 'org.lwjgl3', version: '3' }, { uid: 'net.minecraft', version: mc }, ...(loader ? [{ uid: LOADERS[loader], version: '1' }] : []), ...components] }));
  const content = new Content({ locate: async () => inst }, path.join(dir, 'cache'));
  t.after(() => {
    clearTimeout(content.saveTimer);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const at = (...p) => path.join(game, ...p);
  const make = async (name, entries) => {
    const file = path.join(down, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await zip.writeZip(file, Object.entries(entries).map(([n, v]) => ({ name: n, buffer: Buffer.from(v) })));
    return file;
  };
  return { dir, inst, game, mods: at('mods'), at, down, make, content, ls: (...p) => (fs.existsSync(at(...p)) ? fs.readdirSync(at(...p)).filter((n) => !n.startsWith('.')).sort() : []) };
}
const fabric = (id, version = '1') => ({ 'fabric.mod.json': JSON.stringify({ id, name: id, version }) });
const forge = (id) => ({ 'META-INF/mods.toml': `modLoader="javafml"\n[[mods]]\nmodId="${id}"\nversion="1"\ndisplayName="${id}"\n` });
const PACK = { 'pack.mcmeta': '{"pack":{"pack_format":5,"description":"x"}}' };

test('what a file is, by the names it has inside', () => {
  const is = (name, names) => {
    const r = sortOut(name, names);
    return r.is === 'content' ? r.kinds.join('+') : r.is;
  };
  assert.equal(is('a.jar', ['fabric.mod.json']), 'mods');
  assert.equal(is('a.jar', ['x/A.class']), 'mods+datapacks');
  assert.equal(is('a.zip', ['mcmod.info', 'x/A.class']), 'mods');
  assert.equal(is('old.zip', ['mod_Thing.class']), 'mods');
  assert.equal(is('t.zip', ['pack.mcmeta', 'assets/minecraft/x.png']), 'resourcepacks');
  assert.equal(is('t.zip', ['pack.mcmeta', 'assets/minecraft/shaders/core/x.json']), 'resourcepacks');
  assert.equal(is('d.zip', ['pack.mcmeta', 'data/x/y.json']), 'datapacks');
  assert.equal(is('both.zip', ['pack.mcmeta', 'data/x/y.json', 'assets/x/y.png']), 'resourcepacks+datapacks');
  assert.equal(is('BSL.zip', ['shaders/final.fsh']), 'shaderpacks');
  assert.equal(is('BSL.zip', ['BSL_v8/shaders/final.fsh']), 'shaderpacks');
  assert.equal(is('p.mrpack', []), 'pack');
  assert.equal(is('p.zip', ['manifest.json', 'overrides/mods/a.jar']), 'pack');
  assert.equal(is('p.zip', ['Mi perfil/instance.cfg', 'Mi perfil/minecraft/mods/a.jar']), 'pack');
  assert.equal(is('w.zip', ['Mundo/level.dat', 'Mundo/region/r.0.0.mca']), 'world');
  assert.equal(is('n.zip', ['Texturas/pack.mcmeta']), 'nested');
  assert.equal(is('fotos.zip', ['a.png']), 'unknown');
  assert.deepEqual(sortOut('m.zip', ['leeme.txt', 'a.jar', '__MACOSX/._a.jar', 'otros/b.jar', 'x/y/lib.jar', '../fuera.jar']).jars, ['a.jar', 'otros/b.jar']);
  // a whole game folder: only the ones in its mods/
  assert.deepEqual(sortOut('m.zip', ['.minecraft/mods/a.jar', '.minecraft/versions/v/v.jar', 'bin/modpack.jar']).jars, ['.minecraft/mods/a.jar']);
});

test('each file goes where the game looks for it, whatever list it is dropped on', async (t) => {
  const s = setup(t);
  const files = [await s.make('mod.jar', fabric('mod')), await s.make('Texturas.zip', { ...PACK, 'assets/a/b.png': 'x' }), await s.make('BSL.zip', { 'shaders/a.fsh': 'x' }), await s.make('guardado.zip', fabric('guardado'))];
  for (const kind of ['mods', null]) {
    const r = await s.content.addFiles('A', kind, files);
    assert.deepEqual(r.added.map((a) => `${a.kind}/${a.name}`), ['mods/mod.jar', 'resourcepacks/Texturas.zip', 'shaderpacks/BSL.zip', 'mods/guardado.jar']);
    assert.deepEqual([r.left, r.notes], [[], []]);
  }
  assert.deepEqual([s.ls('mods'), s.ls('resourcepacks'), s.ls('shaderpacks')], [['guardado.jar', 'mod.jar'], ['Texturas.zip'], ['BSL.zip']]);
  // a data pack goes in a world: the one shown, or the page asks
  const dp = await s.make('dp.zip', { ...PACK, 'data/a/b.json': '{}' });
  assert.deepEqual((await s.content.addFiles('A', 'mods', [dp])).left.map((l) => l.code), ['datapack']);
  assert.deepEqual((await s.content.addFiles('A', 'datapacks', [dp], { world: 'Mundo' })).added, [{ name: 'dp.zip', kind: 'datapacks' }]);
  assert.deepEqual(s.ls('saves', 'Mundo', 'datapacks'), ['dp.zip']);
  // what can't be told goes in the list it was given to, and it is said; never in mods
  const odd = await s.make('raro.zip', { 'a.txt': 'x' });
  assert.deepEqual((await s.content.addFiles('A', 'resourcepacks', [odd])).notes, [{ code: 'unsure', name: 'raro.zip', kind: 'resourcepacks' }]);
  const r = await s.content.addFiles('A', 'mods', [odd]);
  assert.ok(!r.added.length && /no es un mod/.test(r.left[0].message));
});

test('a zip or a folder of mods, a modpack and a world are told apart, and the mods can be taken out', async (t) => {
  const s = setup(t);
  const inner = [fs.readFileSync(await s.make('uno.jar', fabric('uno'))), fs.readFileSync(await s.make('dos.jar', fabric('dos')))];
  const mods = await s.make('mis mods.zip', { 'uno.jar': inner[0], 'mas/dos.jar': inner[1], 'roto.jar': 'x', 'leeme.txt': 'x' });
  const dir = path.join(s.down, 'carpeta');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'tres.jar'), fs.readFileSync(await s.make('tres.jar', fabric('tres'))));
  const files = [mods, dir, await s.make('p.zip', { 'manifest.json': '{}' }), await s.make('w.zip', { 'W/level.dat': 'x' })];
  const r = await s.content.addFiles('A', 'mods', files);
  assert.deepEqual(r.left.map((l) => [l.code, l.count]), [['jars', 3], ['jars', 1], ['pack', undefined], ['world', undefined]]);
  assert.deepEqual([r.added, s.ls('mods')], [[], []]);
  const again = await s.content.addFiles('A', 'mods', [mods, dir], { inside: [mods, dir] });
  assert.deepEqual(s.ls('mods'), ['dos.jar', 'tres.jar', 'uno.jar']);
  assert.deepEqual(again.left.map((l) => l.name), ['roto.jar']);
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'cache')).filter((n) => /^incoming/.test(n)), []);
});

test('a profile without a loader does not take mods or shaders, and says so', async (t) => {
  const s = setup(t, { loader: null });
  const files = [await s.make('mod.jar', fabric('mod')), await s.make('BSL.zip', { 'shaders/a.fsh': 'x' }), await s.make('mods.zip', { 'a.jar': 'x' }), await s.make('T.zip', { ...PACK, 'assets/a': 'x' })];
  const r = await s.content.addFiles('A', 'resourcepacks', files);
  assert.deepEqual(r.left.map((l) => [l.code, l.kind]), [['vanilla', 'mods'], ['vanilla', 'shaderpacks'], ['vanilla', 'mods']]);
  assert.deepEqual([r.added.length, fs.existsSync(s.mods)], [1, false]);
  // one with something Havi Hub doesn't know, maybe a loader, is let be
  const b = setup(t, { loader: null, components: [{ uid: 'babric', version: '1' }] });
  assert.equal((await b.content.addFiles('A', 'mods', [await b.make('m.jar', fabric('m'))])).added.length, 1);
});

test('a mod that may not work is added, with a notice', async (t) => {
  const s = setup(t);
  const only = await s.make('solo-forge.jar', forge('soloforge'));
  assert.deepEqual((await s.content.addFiles('A', 'mods', [only])).notes, [{ code: 'loader', name: 'solo-forge.jar', loaders: ['forge'], mine: 'Fabric' }]);
  const both = await s.make('ambos.jar', { ...fabric('ambos'), ...forge('ambos') });
  const bare = await s.make('sin-datos.jar', { 'x/A.class': 'x' });
  assert.deepEqual((await s.content.addFiles('A', 'mods', [both, bare])).notes, []);
  // the same mod in two files stops the game
  await s.content.addFiles('A', 'mods', [await s.make('sodium-0.5.jar', fabric('sodium', '0.5'))]);
  const r = await s.content.addFiles('A', 'mods', [await s.make('sodium-0.6.jar', fabric('sodium', '0.6'))]);
  assert.deepEqual(r.notes, [{ code: 'twice', name: 'sodium', file: 'sodium-0.6.jar', other: 'sodium-0.5.jar' }]);

  // Fabric's mods run on NeoForge with Sinytra Connector; Forge's, on NeoForge before 1.20.5
  const n = setup(t, { loader: 'neoforge' });
  const fab = await n.make('f.jar', fabric('f'));
  assert.equal((await n.content.addFiles('A', 'mods', [fab])).notes[0].code, 'loader');
  await n.content.addFiles('A', 'mods', [await n.make('c.jar', { 'META-INF/neoforge.mods.toml': '[[mods]]\nmodId="connector"\n' })]);
  assert.deepEqual((await n.content.addFiles('A', 'mods', [fab])).notes, []);
  const old = setup(t, { loader: 'neoforge', mc: '1.20.4' });
  assert.deepEqual((await old.content.addFiles('A', 'mods', [await old.make('g.jar', forge('g'))])).notes, []);
});

test('what was left out is said, and a failure half way does not hide what was added', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.down, 'x.jar.part'), 'abc');
  fs.mkdirSync(path.join(s.down, 'vacia'));
  const files = [await s.make('a.jar', fabric('a')), path.join(s.down, 'x.jar.part'), path.join(s.down, 'vacia'), await s.make('b.jar', fabric('b')), await s.make('c.jar', fabric('c'))];
  const real = fsp.copyFile;
  t.mock.method(fsp, 'copyFile', (from, ...a) => (path.basename(from) === 'b.jar' ? Promise.reject(Object.assign(new Error(`ENOSPC: no space left, copyfile '${from}'`), { code: 'ENOSPC' })) : real(from, ...a)));
  const r = await s.content.addFiles('A', 'mods', files);
  assert.deepEqual(r.added.map((a) => a.name), ['a.jar', 'c.jar']);
  assert.deepEqual(r.left.map((l) => l.name), ['x.jar.part', 'vacia', 'b.jar']);
  assert.match(r.left[2].message, /No queda espacio/);
  assert.deepEqual(s.ls('mods'), ['a.jar', 'c.jar']);
  assert.ok(!fs.readdirSync(s.mods).some((n) => /part$/.test(n)));
});

test('a file that cannot be read is not called damaged', async (t) => {
  const s = setup(t);
  const file = await s.make('priv.jar', fabric('priv'));
  t.mock.method(zip, 'openZip', async () => {
    throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
  });
  assert.match((await s.content.addFiles('A', 'mods', [file])).left[0].message, /No tienes permiso para leer priv\.jar/);
});

test('a mod replaced from Havi Hub is not reported as changed by something else', async (t) => {
  const s = setup(t);
  const first = await s.make('a.jar', fabric('a', '1'));
  await s.content.addFiles('A', 'mods', [first]);
  const index = path.join(s.mods, '.index');
  const { hashFile } = require('../src/main/util/hash');
  const meta = async () => writeMetadata(index, { filename: 'a.jar', name: 'A', slug: 'a', hash: await hashFile(path.join(s.mods, 'a.jar')), hashFormat: 'sha1', provider: 'modrinth', projectId: 'P', fileId: 'V1' });
  await meta();
  const { KnownFiles } = require('../src/main/knownfiles');
  const known = new KnownFiles();
  const security = new Security({ content: s.content, dir: path.join(s.dir, 'sec'), known });
  const changed = async () => (await security.check('A', { lookup: false })).changed.map((c) => c.file);
  await s.content.setLocked('A', 'mods', 'a.jar', true);
  // the very same file again: nothing to forget
  await s.content.addFiles('A', 'mods', [first]);
  assert.equal((await s.content.list('A', 'mods')).items[0].meta.fileId, 'V1');
  await s.content.addFiles('A', 'mods', [await s.make('2/a.jar', fabric('a', '2'))]);
  const it = (await s.content.list('A', 'mods')).items[0];
  assert.deepEqual([it.version, it.meta, it.locked], ['2', null, true]);
  assert.deepEqual(await changed(), []);
  // changed by something else: still said
  await meta();
  await known.add(await hashFile(path.join(s.mods, 'a.jar')), { source: 'modrinth', projectId: 'P' });
  assert.deepEqual(await changed(), []);
  fs.copyFileSync(await s.make('3/a.jar', fabric('a', '3')), path.join(s.mods, 'a.jar'));
  assert.deepEqual(await changed(), ['a.jar']);
});

test('a mod that was there turned off is not left twice, and what is known about it stays', async (t) => {
  const s = setup(t);
  const file = await s.make('b.jar', fabric('b'));
  await s.content.addFiles('A', 'mods', [file]);
  await s.content.setEnabled('A', 'mods', 'b.jar', false);
  const gone = [];
  const trash = async (f) => (gone.push(path.basename(f)), fsp.rm(f));
  await s.content.addFiles('A', 'mods', [file], {}, trash);
  assert.deepEqual([s.ls('mods'), gone], [['b.jar'], []]);
  // another file by that name: the one turned off goes to the trash
  await s.content.setEnabled('A', 'mods', 'b.jar', false);
  await s.content.addFiles('A', 'mods', [await s.make('2/b.jar', fabric('b', '2'))], {}, trash);
  assert.deepEqual([s.ls('mods'), gone], [['b.jar'], ['b.jar.disabled']]);

  // both there already: removing one keeps what is known about the other
  await writeMetadata(path.join(s.mods, '.index'), { filename: 'b.jar', name: 'B', slug: 'b', hash: '0', hashFormat: 'sha1', provider: 'modrinth', projectId: 'P', fileId: 'V' });
  await s.content.setLocked('A', 'mods', 'b.jar', true);
  fs.copyFileSync(file, path.join(s.mods, 'b.jar.disabled'));
  await s.content.remove('A', 'mods', 'b.jar.disabled', {}, trash);
  assert.deepEqual((await s.content.list('A', 'mods')).items.map((i) => [i.fileName, Boolean(i.meta), i.locked]), [['b.jar', true, true]]);
  await s.content.remove('A', 'mods', 'b.jar', {}, trash);
  assert.deepEqual(fs.readdirSync(path.join(s.mods, '.index')), []);
});

test('a file in use on Windows: what to do, not the system\'s words', async (t) => {
  const s = setup(t);
  const file = await s.make('a.jar', fabric('a'));
  await s.content.addFiles('A', 'mods', [file]);
  const newer = await s.make('2/a.jar', fabric('a', '2'));
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  const busy = t.mock.method(fsp, 'rename', async (a, b) => {
    throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${a}' -> '${b}'`), { code: 'EBUSY' });
  });
  const asked = (e) => e.code === 'IN_USE' && e.message === 'a.jar está en uso: cierra el juego y prueba otra vez.';
  await assert.rejects(s.content.setEnabled('A', 'mods', 'a.jar', false), asked);
  // (not "¿Borrar para siempre?", which would fail the same way)
  await assert.rejects(s.content.remove('A', 'mods', 'a.jar', {}, async () => {
    throw new Error('Failed to move to trash');
  }), asked);
  assert.ok(asked((await s.content.addFiles('A', 'mods', [newer])).left[0]));
  busy.mock.restore();
  assert.deepEqual(s.ls('mods'), ['a.jar']);
  // a trash that fails for another reason still asks
  await assert.rejects(s.content.remove('A', 'mods', 'a.jar', {}, async () => {
    throw new Error('no trash here');
  }), { code: 'NO_TRASH' });
});

const { find, move } = require('../src/main/prism/misplaced');
const { openWith } = require('../src/main/util/openpath');

test('opening a new profile shows where mods and packs go', async (t) => {
  const s = setup(t);
  await s.content.makeFolders('A');
  assert.deepEqual(s.ls(), ['mods', 'resourcepacks', 'saves', 'shaderpacks']);
  const v = setup(t, { loader: null });
  await v.content.makeFolders('A');
  assert.deepEqual(v.ls(), ['resourcepacks', 'saves']);
});

test('mods in the wrong folder of the profile are found, and moved only over nothing', async (t) => {
  const s = setup(t);
  const jar = (id) => s.make(`${id}.jar`, fabric(id));
  const put = async (id, ...to) => {
    const file = path.join(s.inst, ...to);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(await jar(id), file);
  };
  await put('ok', 'minecraft', 'mods', 'ok.jar');
  await put('raiz', 'raiz.jar');
  await put('enraiz', 'mods', 'enraiz.jar');
  await put('juego', 'minecraft', 'juego.jar');
  await put('sub', 'minecraft', 'mods', '1.21', 'sub.jar');
  await put('packs', 'minecraft', 'resourcepacks', 'packs.jar');
  await put('punto', '.minecraft', 'mods', 'punto.jar');
  // on purpose there, or not a mod
  await put('apagado', 'minecraft', 'mods', 'desactivados', 'apagado.jar');
  await put('suyo', 'minecraft', 'mods', '.connector', 'suyo.jar');
  fs.copyFileSync(await s.make('server.jar', { 'x/A.class': 'x' }), path.join(s.game, 'server.jar'));
  const r = await find(s.inst);
  const M = (...p) => path.join('minecraft', ...p);
  assert.deepEqual(r.files.map((f) => [f.name, f.where]).sort(), [['enraiz.jar', path.join('A', 'mods')], ['juego.jar', M()], ['packs.jar', M('resourcepacks')], ['punto.jar', path.join('A', '.minecraft', 'mods')], ['raiz.jar', 'A'], ['sub.jar', M('mods', '1.21')]]);
  assert.equal(r.folders, null);

  // one there already by that name stays as it is, and so does the other
  fs.copyFileSync(await s.make('otro/juego.jar', fabric('juego', '2')), path.join(s.mods, 'juego.jar'));
  fs.copyFileSync(path.join(s.inst, 'raiz.jar'), path.join(s.mods, 'raiz.jar.disabled'));
  const before = fs.readFileSync(path.join(s.mods, 'juego.jar'));
  const gone = [];
  const done = await move(s.content, 'A', async (f) => (gone.push(f), fsp.rm(f)));
  assert.deepEqual(done.moved.sort(), ['enraiz.jar', 'packs.jar', 'punto.jar', 'raiz.jar', 'sub.jar']);
  assert.deepEqual(done.left.map((l) => l.message), ['Ya hay otro archivo con ese nombre: juego.jar']);
  assert.deepEqual(gone, [path.join(s.inst, 'raiz.jar')]); // the very same mod twice
  assert.deepEqual(fs.readFileSync(path.join(s.mods, 'juego.jar')), before);
  assert.ok(fs.existsSync(s.at('juego.jar')) && fs.existsSync(path.join(s.mods, 'desactivados', 'apagado.jar')));
  assert.deepEqual(s.ls('mods').filter((n) => n.endsWith('.jar')), ['enraiz.jar', 'juego.jar', 'ok.jar', 'packs.jar', 'punto.jar', 'sub.jar']);
});

test('a "Mods" folder made by hand counts where names have case, and old Forge keeps its mods/<version>', { skip: process.platform !== 'linux' }, async (t) => {
  const s = setup(t, { loader: 'forge', mc: '1.7.10' });
  const m = await s.make('m.jar', forge('m'));
  for (const d of [s.at('Mods'), s.at('mods', '1.7.10'), s.at('mods', 'nueva folder')]) {
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(m, path.join(d, 'm.jar'));
  }
  // links are never followed
  fs.symlinkSync(m, s.at('enlace.jar'));
  fs.symlinkSync(s.down, s.at('mods', 'fuera'));
  assert.deepEqual((await find(s.inst)).files.map((f) => f.where).sort(), [path.join('minecraft', 'Mods'), path.join('minecraft', 'mods', 'nueva folder')]);
});

test('a second game folder that hides the one with the worlds is said', async (t) => {
  const s = setup(t);
  assert.equal((await find(s.inst)).folders, null);
  fs.mkdirSync(path.join(s.inst, '.minecraft', 'saves', 'Mundo'), { recursive: true });
  assert.deepEqual((await find(s.inst)).folders, { used: 'minecraft', other: '.minecraft' });
});

test('a folder that can not be opened is said, with where it is', async () => {
  await assert.rejects(openWith({ openPath: async () => 'No application is registered' }, '/x/mods', { platform: 'win32' }), /No se pudo abrir\. Está en \/x\/mods/);
  await assert.rejects(openWith({ openPath: async () => '' }, '/x/mods', { platform: 'linux', env: { PATH: '/no-hay:' } }), /xdg-open.*\/x\/mods/);
  assert.equal(await openWith({ openPath: async () => '' }, '/x', { platform: 'win32' }), '');
});

const gamefs = require('../src/main/util/gamefs');
test('a mod that is a link: said, turned off, removed, or changed for the real file', { skip: process.platform === 'win32' && 'links need a permission there' }, async (t) => {
  const s = setup(t);
  t.after(() => gamefs.configure({ readTargets: () => [] }));
  const file = await s.make('a.jar', fabric('a'));
  fs.mkdirSync(s.mods);
  const at = path.join(s.mods, 'a.jar');
  fs.symlinkSync(file, at);
  fs.symlinkSync(path.join(s.down, 'no-esta.jar'), path.join(s.mods, 'gone.jar'));
  const list = async () => (await s.content.list('A', 'mods')).items.map((i) => [i.fileName, i.enabled, i.problem, i.to]);
  assert.deepEqual(await list(), [['a.jar', true, 'link', fs.realpathSync(file)], ['gone.jar', true, 'gone', undefined]]);
  // where the game may read, it is a mod like any other
  gamefs.configure({ readTargets: () => [s.down] });
  assert.deepEqual((await list())[0], ['a.jar', true, undefined, undefined]);
  gamefs.configure({ readTargets: () => null }); // not isolated
  fs.symlinkSync(s.down, path.join(s.mods, 'carpeta.jar')); // (a link to something that is no file)
  assert.deepEqual((await list()).map((i) => i[0]), ['a.jar', 'gone.jar']);
  fs.rmSync(path.join(s.mods, 'carpeta.jar'));
  assert.equal((await list())[0][2], undefined);
  gamefs.configure({ readTargets: () => [] });

  await s.content.setEnabled('A', 'mods', 'a.jar', false);
  assert.ok(fs.lstatSync(`${at}.disabled`).isSymbolicLink());
  await s.content.setEnabled('A', 'mods', 'a.jar.disabled', true);
  await s.content.setLocked('A', 'mods', 'a.jar', true);
  await s.content.remove('A', 'mods', 'gone.jar');
  const trash = async () => assert.fail('nothing of the person goes to the trash');
  await s.content.remove('A', 'mods', 'a.jar', {}, trash);
  assert.deepEqual([s.ls('mods'), fs.existsSync(file)], [[], true]);

  // the real file over it, dropped or copied in from the list
  for (const put of [() => s.content.addFiles('A', 'mods', [file]), async () => s.content.copyLinked('A', 'mods', 'a.jar', fs.realpathSync(file))]) {
    fs.rmSync(at, { force: true });
    fs.symlinkSync(file, at);
    await put();
    assert.ok(fs.lstatSync(at).isFile() && fs.existsSync(file));
    assert.equal((await list())[0][2], undefined);
  }

  // a link a mod left to something private: never copied in, whatever its name
  const secret = await s.make('claves.zip', { 'claves.txt': 'x' });
  for (const [to, asked] of [[secret, fs.realpathSync(secret)], [path.join(s.dir, 'cache'), path.join(s.dir, 'cache')], [secret, fs.realpathSync(file)]]) {
    fs.mkdirSync(path.join(s.dir, 'cache'), { recursive: true });
    fs.rmSync(at, { force: true });
    fs.symlinkSync(to, at);
    await assert.rejects(s.content.copyLinked('A', 'mods', 'a.jar', asked));
    assert.ok(fs.lstatSync(at).isSymbolicLink());
  }
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'cache')).filter((n) => /^incoming/.test(n)), []);
});

test('a mod stays in its folder when Havi Hub recognizes it, and can leave it after', async (t) => {
  const folders = require('../src/main/prism/folders');
  const deps = require('../src/main/prism/deps');
  const s = setup(t);
  await s.content.addFiles('A', 'mods', [await s.make('sodium.jar', fabric('sodium'))]);
  const it = async () => (await s.content.list('A', 'mods')).items[0];
  const f = await folders.create(s.game, 'mods', 'Rendimiento');
  await folders.move(s.game, 'mods', [(await it()).key], f.id);
  await writeMetadata(path.join(s.mods, '.index'), { filename: 'sodium.jar', name: 'Sodium', slug: 'sodium', hash: '0', hashFormat: 'sha1', provider: 'modrinth', projectId: 'AANobbMI', fileId: 'V' });
  const now = await it();
  assert.deepEqual([now.key, now.folder], ['modrinth:AANobbMI', f.id]);
  await folders.move(s.game, 'mods', [now.key], null, [deps.fileKey(now)]);
  assert.equal((await it()).folder, null);
});
