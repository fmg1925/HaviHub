// A person's worlds when something goes wrong: Havi Hub stopped at any moment,
// a full disk, a file that can't be read, two things at once, no trash. The
// world is always the one from before or the new one, whole.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { WorldPoints, KEEP_AUTO, keyOf } = require('../src/main/prism/worldpoints');
const { WorldStore } = require('../src/main/prism/worldstore');
const { Worlds } = require('../src/main/prism/worlds');
const zip = require('../src/main/util/zip');
const gamefs = require('../src/main/util/gamefs');

const WIN = process.platform === 'win32';
const root = (process.getuid && process.getuid() === 0) || false;

async function setup(t, name = 'Mundo', profile = 'Pack') {
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-wsafe-')));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const inst = path.join(dir, 'instances', profile);
  const saves = path.join(inst, 'minecraft', 'saves');
  const world = path.join(saves, name);
  await fsp.mkdir(path.join(world, 'region'), { recursive: true });
  await fsp.writeFile(path.join(world, 'level.dat'), 'v1');
  await fsp.writeFile(path.join(world, 'region', 'r.0.0.mca'), 'casa');
  const instances = { locate: async () => inst };
  const s = { dir, inst, saves, world, trashed: [], open: false };
  s.wp = new WorldPoints(instances, async () => path.join(dir, 'data'), { isRunning: () => s.open });
  s.worlds = new Worlds(instances, { isRunning: () => s.open });
  s.trash = async (p) => {
    const to = path.join(dir, 'trash', `${s.trashed.length}`, path.basename(p));
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rename(p, to);
    s.trashed.push(to);
  };
  s.noTrash = async () => {
    throw new Error('no trash here');
  };
  s.level = (n = name) => fs.readFileSync(path.join(saves, n, 'level.dat'), 'utf8');
  s.saved = () => fs.readdirSync(saves).sort();
  s.left = () => [...fs.readdirSync(inst), ...fs.readdirSync(saves)].filter((n) => n.startsWith('.havihub'));
  return s;
}
const fail = (code) => Object.assign(new Error(code), { code });
// fsp[method] rejects for the paths that match
function breaks(t, method, code, match) {
  const real = fsp[method];
  const m = t.mock.method(fsp, method, function (...a) {
    return match(...a.map(String)) ? Promise.reject(fail(code)) : real.apply(this, a);
  });
  return () => m.mock.restore();
}

test('a point is taken out next to the game folder, never inside it', async (t) => {
  const s = await setup(t);
  s.open = true; // (opening a point apart works with the game open)
  const p = await s.wp.save('Pack', 'Mundo', {});
  const made = [];
  for (const m of ['open', 'mkdir']) {
    const real = fsp[m];
    t.mock.method(fsp, m, (f, ...a) => {
      if (String(f).startsWith(s.saves + path.sep)) made.push(String(f));
      return real(f, ...a);
    });
  }
  const dest = await s.wp.openAsCopy('Pack', 'Mundo', p.id, 'x');
  assert.deepEqual(made, []);
  assert.equal(s.level(dest), 'v1');
  assert.deepEqual(s.left(), []);
});

test('going back that fails at the last step leaves the world as it was', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await fsp.writeFile(path.join(s.world, 'level.dat'), 'v2');
  const back = breaks(t, 'rename', 'EPERM', (from, to) => path.basename(from) === '0' && to === s.world);
  await assert.rejects(s.wp.restore('Pack', 'Mundo', p.id, s.trash), { code: 'EPERM' });
  back();
  assert.equal(s.level(), 'v2');
  assert.deepEqual([s.trashed.length, s.left()], [0, []]);
  assert.equal(s.wp.restoring('Pack'), false);
  // a full disk while it is taken out
  const full = breaks(t, 'open', 'ENOSPC', (f) => f.includes('.havihub-world-'));
  await assert.rejects(s.wp.restore('Pack', 'Mundo', p.id, s.trash), { code: 'ENOSPC' });
  full();
  assert.equal(s.level(), 'v2');
  assert.deepEqual(s.left(), []);
  // the game opened meanwhile
  const extract = s.wp.extract;
  s.wp.extract = async (...a) => {
    await extract.apply(s.wp, a);
    assert.equal(s.wp.restoring('Pack'), true);
    s.open = true;
  };
  await assert.rejects(s.wp.restore('Pack', 'Mundo', p.id, s.trash), /Cierra el juego/);
  assert.equal(s.level(), 'v2');
});

test('going back brings a deleted world back too', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await fsp.rm(s.saves, { recursive: true });
  assert.equal((await s.wp.restore('Pack', 'Mundo', p.id, s.trash)).undo, null);
  assert.equal(s.level(), 'v1');
});

test('a world that lost its level.dat is still listed, with its points', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await fsp.rm(path.join(s.world, 'level.dat'));
  await fsp.mkdir(path.join(s.saves, 'notes'));
  let [w, ...rest] = await s.worlds.list('Pack');
  assert.deepEqual([w.folder, w.broken, w.levelName, rest.length], ['Mundo', true, 'Mundo', 0]);
  // named by the one the game keeps from before
  const nbt = require('../src/main/util/nbt');
  await fsp.writeFile(path.join(s.world, 'level.dat_old'), nbt.serialize({ name: '', value: { Data: { t: nbt.T.Compound, v: { LevelName: nbt.tag.string('Mi casa') } } } }));
  [w] = await s.worlds.list('Pack');
  assert.deepEqual([w.levelName, w.broken], ['Mi casa', true]);
  await s.wp.restore('Pack', 'Mundo', p.id, s.trash);
  assert.equal(s.level(), 'v1');
});

test('a world with something that cannot be read: no point or backup without it, but it can go back', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await fsp.writeFile(path.join(s.world, 'level.dat'), 'v2');
  const back = breaks(t, 'readdir', 'EIO', (f) => f === path.join(s.world, 'region'));
  await assert.rejects(s.wp.save('Pack', 'Mundo', {}), { code: 'UNREADABLE' });
  await assert.rejects(s.worlds.backup('Pack', 'Mundo'), { code: 'UNREADABLE' });
  await assert.rejects(s.worlds.backupAll('Pack'), { code: 'UNREADABLE' });
  assert.equal((await s.wp.list('Pack', 'Mundo')).length, 1);
  // no trash either: it stays next to the one that came back
  assert.equal((await s.wp.restore('Pack', 'Mundo', p.id, s.noTrash)).undo, null);
  back();
  assert.deepEqual(s.saved(), ['Mundo', 'Mundo (2)']);
  assert.deepEqual([s.level(), s.level('Mundo (2)')], ['v1', 'v2']);
  assert.equal(fs.readFileSync(path.join(s.saves, 'Mundo (2)', 'region', 'r.0.0.mca'), 'utf8'), 'casa');
});

test('what a sudden stop left half way is put right', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  let stage;
  const real = fsp.mkdir;
  const m = t.mock.method(fsp, 'mkdir', (f, ...a) => {
    if (/\.havihub-world-[0-9a-f-]+$/.test(String(f))) stage = String(f);
    return real(f, ...a);
  });
  await s.wp.openAsCopy('Pack', 'Mundo', p.id, 'x');
  m.mock.restore();
  await fsp.rm(path.join(s.saves, 'Mundo - x'), { recursive: true });
  // the world was out of saves/, and one that had no other copy
  for (const kind of ['old', 'only']) await fsp.mkdir(path.join(stage, kind), { recursive: true });
  await fsp.mkdir(path.join(stage, '0'));
  await fsp.cp(s.world, path.join(stage, 'only', 'Mundo'), { recursive: true });
  await fsp.rename(s.world, path.join(stage, 'old', 'Mundo'));
  const hour = new Date(Date.now() - 2 * 3600 * 1000);
  const before = path.join(s.saves, '.havihub-restore-0a1b2c3d');
  await fsp.mkdir(before);
  await fsp.utimes(before, hour, hour);
  await s.worlds.tidy('Pack');
  assert.deepEqual((await s.worlds.list('Pack')).map((w) => w.folder).sort(), ['Mundo', 'Mundo (2)']);
  assert.ok(!fs.existsSync(before));
  assert.ok(fs.existsSync(stage), 'another Havi Hub may be using it');
  await fsp.utimes(stage, hour, hour);
  await s.worlds.tidy('Pack');
  assert.ok(!fs.existsSync(stage));
});

test('stopped twice, with a world half deleted left by the first time: the whole one takes its place', async (t) => {
  const s = await setup(t);
  const stages = require('../src/main/prism/worldstage');
  const game = path.join(s.inst, 'minecraft');
  // (in whichever order the folders are read)
  for (const [half, whole] of [['0', 'f'], ['f', '0']]) {
    const made = await stages.makeStage(game, s.saves);
    await stages.dropStage(made);
    const stage = (c) => path.join(path.dirname(made), path.basename(made).replace(/[0-9a-f]+$/, c.repeat(12)));
    // the first time, while the world that was replaced was being deleted
    await fsp.mkdir(path.join(stage(half), 'old', 'Mundo', 'region'), { recursive: true });
    // the second one, with the world out of its place
    await fsp.mkdir(path.join(stage(whole), 'old'), { recursive: true });
    await fsp.rename(s.world, path.join(stage(whole), 'old', 'Mundo'));
    await s.worlds.tidy('Pack');
    assert.equal(s.level(), 'v1');
    assert.equal(fs.readFileSync(path.join(s.world, 'region', 'r.0.0.mca'), 'utf8'), 'casa');
    assert.deepEqual(s.saved(), ['Mundo'], 'and no other one appears');
    for (const c of [half, whole]) await fsp.rm(stage(c), { recursive: true, force: true });
  }
});

test('Havi Hub stopped at any moment of going back: the world is whole, one or the other', { skip: WIN }, async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 40; i++) await fsp.writeFile(path.join(s.world, 'region', `r.${i}.1.mca`), 'v1'.repeat(5000));
  const a = await s.wp.save('Pack', 'Mundo', { name: 'a' });
  for (let i = 0; i < 40; i++) await fsp.writeFile(path.join(s.world, 'region', `r.${i}.1.mca`), 'v2'.repeat(5000));
  await fsp.writeFile(path.join(s.world, 'level.dat'), 'v2');
  const b = await s.wp.save('Pack', 'Mundo', { name: 'b' });
  const code = `
    const { WorldPoints } = require(${JSON.stringify(path.resolve(__dirname, '../src/main/prism/worldpoints.js'))});
    const wp = new WorldPoints({ locate: async () => ${JSON.stringify(s.inst)} }, async () => ${JSON.stringify(path.join(s.dir, 'data'))});
    (async () => { process.stdout.write('r'); for (;;) for (const id of ${JSON.stringify([a.id, b.id])}) await wp.restore('Pack', 'Mundo', id, null); })();`;
  for (let i = 0; i < 25; i++) {
    const p = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    const exit = new Promise((r) => p.on('exit', (c) => r(c)));
    await Promise.race([new Promise((r) => p.stdout.once('data', r)), exit]);
    await new Promise((r) => setTimeout(r, 20 + i * 5));
    p.kill('SIGKILL');
    assert.equal(await exit, null);
    await s.worlds.tidy('Pack');
    const v = s.level();
    for (let k = 0; k < 40; k++) assert.equal(fs.readFileSync(path.join(s.world, 'region', `r.${k}.1.mca`), 'utf8'), v.repeat(5000));
    const names = (await s.wp.list('Pack', 'Mundo')).map((x) => x.name);
    assert.ok(names.includes('a') && names.includes('b'));
  }
});

test('a point that cannot go to the trash stays, unless it is to go for good', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  const zips = async () => (await fsp.readdir(await s.wp.dir('Pack', 'Mundo'))).filter((n) => n.includes('.zip'));
  await assert.rejects(s.wp.remove('Pack', 'Mundo', p.id, s.noTrash), { code: 'NO_TRASH' });
  // no room for the zip
  const back = breaks(t, 'statfs', 'EIO', () => false);
  back();
  t.mock.method(fsp, 'statfs', async () => ({ blocks: 10, bavail: 0, bsize: 1 }));
  await assert.rejects(s.wp.remove('Pack', 'Mundo', p.id, s.trash), { code: 'NO_TRASH' });
  t.mock.restoreAll();
  assert.deepEqual(await zips(), []);
  await s.wp.openAsCopy('Pack', 'Mundo', p.id, 'x');
  await s.wp.remove('Pack', 'Mundo', p.id, s.noTrash, { forever: true });
  assert.deepEqual(await s.wp.list('Pack', 'Mundo'), []);
});

test('the clock going back does not lose the point just made', async (t) => {
  const s = await setup(t);
  const touch = (n) => fsp.writeFile(path.join(s.world, 'level.dat'), `v${n}`).then(() => fsp.utimes(path.join(s.world, 'level.dat'), 1000 + n, 1000 + n));
  for (let n = 9; n > 9 - KEEP_AUTO; n--) {
    await touch(n);
    assert.ok(await s.wp.save('Pack', 'Mundo', { kind: 'auto' }));
  }
  t.mock.method(Date, 'now', () => 1.6e12);
  await touch(1);
  const p = await s.wp.save('Pack', 'Mundo', { kind: 'auto' });
  const list = await s.wp.list('Pack', 'Mundo');
  assert.equal(list[0].id, p.id);
  assert.equal(list.length, KEEP_AUTO);
  assert.equal(await s.wp.save('Pack', 'Mundo', { kind: 'auto' }), null, 'nothing new');
});

test('worlds and profiles with very long names have points like any other', async (t) => {
  const name = '世'.repeat(60);
  const s = await setup(t, name);
  assert.equal(keyOf('a'.repeat(250)), 'a'.repeat(250));
  assert.equal(keyOf('Mi Mundo.1'), 'Mi%20Mundo%2E1');
  assert.ok(keyOf(name).length < 255);
  assert.notEqual(keyOf(name), keyOf(`${name}a`));
  const p = await s.wp.save(name, name, {});
  assert.equal((await s.wp.list(name, name)).length, 1);
  assert.equal((await s.wp.counts(name))[name].n, 1);
  await s.wp.restore(name, name, p.id, s.trash);
  const dest = await s.wp.openAsCopy(name, name, p.id, '世'.repeat(30));
  assert.equal(s.level(dest), 'v1');
});

test('a name given while another point is being kept stays, also when the list is lost', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', { kind: 'auto' });
  const saving = s.wp.save('Pack', 'Mundo', {});
  await s.wp.rename('Pack', 'Mundo', p.id, 'La base');
  await saving;
  const named = async () => (await s.wp.list('Pack', 'Mundo')).find((x) => x.id === p.id);
  assert.deepEqual([(await named()).name, (await named()).kind], ['La base', 'mine']);
  const file = path.join(await s.wp.dir('Pack', 'Mundo'), 'points.json');
  await fsp.writeFile(file, '{"points": [');
  assert.deepEqual([(await named()).name, (await named()).kind], ['La base', 'mine']);
  const back = breaks(t, 'readFile', 'EACCES', (f) => f === file);
  await assert.rejects(s.wp.rename('Pack', 'Mundo', p.id, 'x'), { code: 'EACCES' });
  back();
});

test('a world comes back with every name its system takes, and nothing leaves its folder', { skip: WIN }, async (t) => {
  const s = await setup(t);
  const odd = ['a:b', 'a\\b.txt', 'con', 'dot.', 'aux.txt'];
  for (const n of odd) await fsp.writeFile(path.join(s.world, n), n);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await s.wp.restore('Pack', 'Mundo', p.id, s.trash);
  for (const n of odd) assert.equal(fs.readFileSync(path.join(s.world, n), 'utf8'), n);
  const store = new WorldStore(path.join(s.dir, 'store'));
  for (const n of ['../x', '/x', 'a/../../x', '', 'a//b', 'x\0']) await assert.rejects(store.extract({ files: [{ n, s: 0, p: [] }] }, path.join(s.dir, 'out', 'w')), { code: 'DAMAGED' });
  assert.ok(!fs.existsSync(path.join(s.dir, 'out')));
});

test('parts are only cleaned up when every list could be read', async (t) => {
  const s = await setup(t);
  await s.wp.save('Pack', 'Mundo', {});
  const store = await s.wp.store('Pack');
  const parts = () => fs.readdirSync(store.dir).sort();
  const was = parts();
  for (const nth of [1, 2]) {
    let n = 0;
    const back = breaks(t, 'open', 'EBUSY', (f) => f.endsWith('.pack') && ++n === nth);
    await store.clean().catch((e) => assert.equal(e.code, 'EBUSY'));
    back();
    assert.deepEqual(parts(), was);
  }
  // a disk that fills up at the end of a point: its parts don't stay
  const world = await s.wp.dir('Pack', 'Mundo');
  for (let i = 0; i < 3; i++) {
    await fsp.writeFile(path.join(s.world, 'new.dat'), `new ${i}`);
    const back = breaks(t, 'open', 'ENOSPC', (f) => f.endsWith('.world.part'));
    await assert.rejects(s.wp.save('Pack', 'Mundo', {}), { code: 'ENOSPC' });
    back();
    assert.deepEqual(parts(), was);
  }
  await fsp.writeFile(path.join(world, '20260101-000000-aaaaaa.world.part'), 'x');
  await fsp.mkdir(path.join(world, '.old-20260101-000000-aaaaaa'));
  await store.clean();
  assert.ok(!fs.readdirSync(world).some((n) => /part$|^\.old/.test(n)));
});

test('a file that changes while it is kept: one version of it, or none', async (t) => {
  const s = await setup(t);
  const store = await s.wp.store('Pack');
  const file = path.join(s.world, 'region', 'r.0.0.mca');
  await fsp.writeFile(file, 'a'.repeat(9 * 1024 * 1024));
  const addFile = store.addFile;
  let times = 1;
  store.addFile = async function (fh, name, ...a) {
    const r = await addFile.call(this, fh, name, ...a);
    if (name.endsWith('.mca') && times-- > 0) await fsp.writeFile(file, 'b'.repeat(9 * 1024 * 1024));
    return r;
  };
  s.wp.store = async () => store;
  const p = await s.wp.save('Pack', 'Mundo', {});
  const dest = await s.wp.openAsCopy('Pack', 'Mundo', p.id, 'x');
  assert.match(fs.readFileSync(path.join(s.saves, dest, 'region', 'r.0.0.mca'), 'utf8'), /^b+$/);
  times = 99;
  await fsp.writeFile(file, 'c'.repeat(9 * 1024 * 1024));
  await assert.rejects(s.wp.save('Pack', 'Mundo', {}), /cambió mientras/);
});

test('importing: every world of the zip, with its name, whole or not at all', async (t) => {
  const s = await setup(t);
  const file = path.join(s.dir, 'worlds.zip');
  const text = (x) => ({ buffer: Buffer.from(x) });
  await zip.writeZip(file, [
    { name: 'b/One/level.dat', ...text('one') },
    { name: 'b/One/backup/level.dat', ...text('inside') },
    { name: 'Two/level.dat', ...text('two') },
  ]);
  assert.equal(await s.worlds.importZip('Pack', file), 'One');
  assert.deepEqual(s.saved(), ['Mundo', 'One', 'Two']);
  assert.equal(fs.readFileSync(path.join(s.saves, 'One', 'backup', 'level.dat'), 'utf8'), 'inside');
  await zip.writeZip(file, [{ name: 'level.dat', ...text('root') }]);
  assert.equal(await s.worlds.importZip('Pack', file, '../../My Map'), '.._.._My Map');
  const back = breaks(t, 'rename', 'EPERM', (_, to) => path.dirname(to) === s.saves);
  await assert.rejects(s.worlds.importZip('Pack', file));
  back();
  assert.deepEqual(s.left(), []);
  assert.deepEqual(new Set(await Promise.all([s.worlds.duplicate('Pack', 'One'), s.worlds.duplicate('Pack', 'One')])), new Set(['One - copia', 'One - copia (2)']));
});

test('backups: two at once are two whole zips, a half one is cleaned up, and the new one is never the one removed', async (t) => {
  const s = await setup(t);
  const dir = path.join(s.inst, 'minecraft', 'backups');
  await fsp.mkdir(dir);
  await fsp.writeFile(path.join(dir, 'Mundo_2026-01-01-00-00-00.zip.part'), 'half');
  const made = await Promise.all([s.worlds.backup('Pack', 'Mundo'), s.worlds.backup('Pack', 'Mundo')]);
  assert.equal(new Set(made).size, 2);
  for (const f of made) assert.deepEqual((await zip.listEntries(f)).sort(), ['Mundo/level.dat', 'Mundo/region/r.0.0.mca']);
  for (const y of ['2098', '2099']) await fsp.writeFile(path.join(dir, `havihub-saves_${y}-01-01-00-00-00.zip`), '');
  const all = await s.worlds.backupAll('Pack', { keep: 2 });
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('havihub-')).sort(), [path.basename(all), 'havihub-saves_2099-01-01-00-00-00.zip']);
  assert.ok(!fs.readdirSync(dir).some((n) => n.endsWith('.part')));
  await assert.rejects(s.worlds.backup('Pack', 'No'), /no existe/);
});

test('a saves folder that is a link: said, never a copy without the worlds', { skip: WIN }, async (t) => {
  const s = await setup(t);
  await fsp.rename(s.saves, path.join(s.dir, 'elsewhere'));
  assert.equal(await s.worlds.backupAll('Pack'), null);
  await fsp.symlink(path.join(s.dir, 'elsewhere'), s.saves);
  for (const f of [() => s.worlds.backupAll('Pack'), () => s.worlds.backup('Pack', 'Mundo'), () => s.wp.save('Pack', 'Mundo', {})]) await assert.rejects(f, /es un enlace/);
});

test("the person's own saves/ on another disk: backups, points and going back work", async (t) => {
  const s = await setup(t);
  const real = path.join(s.dir, 'other-disk');
  await fsp.rename(s.saves, real);
  await fsp.symlink(real, s.saves, 'junction');
  gamefs.configure({ linkTargets: () => null }); // (its game is not isolated)
  t.after(() => gamefs.configure({ linkTargets: () => [] }));
  for (const f of [await s.worlds.backupAll('Pack'), await s.worlds.backup('Pack', 'Mundo')]) assert.equal((await zip.listEntries(f)).filter((n) => n.endsWith('level.dat')).length, 1);
  assert.deepEqual(await s.wp.afterGame('Pack', 0), []);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await fsp.writeFile(path.join(s.world, 'level.dat'), 'v2');
  await s.wp.restore('Pack', 'Mundo', p.id, s.trash);
  assert.equal(s.level(), 'v1');
  assert.ok(fs.lstatSync(s.saves).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(real), ['Mundo']);
});

test('a world taken back out of the trash is never deleted', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await fsp.writeFile(path.join(s.world, 'level.dat'), 'v2');
  let from;
  await s.wp.restore('Pack', 'Mundo', p.id, (f) => ((from = f), s.trash(f)));
  // (the trash puts it back where it was taken from)
  await fsp.mkdir(path.dirname(from), { recursive: true });
  await fsp.rename(s.trashed[0], from);
  await s.worlds.tidy('Pack');
  assert.deepEqual([s.level(), s.level('Mundo (2)')], ['v1', 'v2']);
});

test('a world that cannot go to the trash is not deleted', async (t) => {
  const s = await setup(t);
  await assert.rejects(s.worlds.remove('Pack', 'Mundo', s.noTrash), { code: 'NO_TRASH' });
  assert.equal(s.level(), 'v1');
  await s.worlds.remove('Pack', 'Mundo', s.noTrash, { forever: true });
  assert.deepEqual(s.saved(), []);
});

test('a world of another profile with the same name is not the one deleted', async (t) => {
  const s = await setup(t);
  const [seen] = await s.worlds.list('Pack');
  await assert.rejects(s.worlds.remove('Pack', 'Mundo', null, { path: path.join(path.dirname(s.world), '..', '..', 'Otro', 'saves', 'Mundo') }), /cambió/);
  assert.equal(s.level(), 'v1');
  await s.worlds.remove('Pack', 'Mundo', null, { path: seen.path });
  assert.deepEqual(s.saved(), []);
});

test('files that cannot be opened are noticed when a world is kept', { skip: WIN || root }, async (t) => {
  const s = await setup(t);
  fs.chmodSync(path.join(s.world, 'region', 'r.0.0.mca'), 0);
  await assert.rejects(s.worlds.backup('Pack', 'Mundo'), { code: 'UNREADABLE' });
});

test('importing: a zip made of thousands of worlds is refused at once', async (t) => {
  const s = await setup(t);
  const file = path.join(s.dir, 'worlds.zip');
  await zip.writeZip(file, Array.from({ length: 20000 }, (_, i) => ({ name: `w${i}/level.dat`, buffer: Buffer.from('x') })));
  let longest = 0;
  let last = Date.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, Date.now() - last);
    last = Date.now();
  }, 10);
  await assert.rejects(s.worlds.importZip('Pack', file), /demasiados mundos \(20000\)/);
  clearInterval(beat);
  longest = Math.max(longest, Date.now() - last);
  assert.ok(longest < 1500, `stopped for ${longest} ms`);
  assert.deepEqual(s.saved(), ['Mundo']);
});
