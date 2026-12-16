// Restore points of a world (src/main/prism/worldpoints.js): kept outside the
// game folder, only when the world changed, a few automatic ones; going back
// keeps the current world as a point first and sends it to the trash.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { WorldPoints, KEEP_AUTO } = require('../src/main/prism/worldpoints');

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-wp-'));
  const data = path.join(dir, 'data');
  const inst = path.join(data, 'instances', 'Pack');
  const world = path.join(inst, 'minecraft', 'saves', 'Mi Mundo');
  await fsp.mkdir(path.join(world, 'region'), { recursive: true });
  await fsp.writeFile(path.join(world, 'level.dat'), 'v1');
  await fsp.writeFile(path.join(world, 'region', 'r.0.0.mca'), 'casa');
  await fsp.writeFile(path.join(world, 'session.lock'), 'lock');
  const instances = { locate: async (id) => (id === 'Pack' ? inst : Promise.reject(new Error('no'))) };
  const wp = new WorldPoints(instances, async () => data);
  const trashed = [];
  const trash = async (p) => {
    const dest = path.join(dir, 'trash', `${trashed.length}-${path.basename(p)}`);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.rename(p, dest);
    trashed.push(dest);
  };
  let clock = Date.now();
  const touch = async (text) => {
    await fsp.writeFile(path.join(world, 'level.dat'), text);
    clock += 2000;
    const t = new Date(clock);
    await fsp.utimes(path.join(world, 'level.dat'), t, t);
  };
  return { dir, data, world, wp, trash, trashed, touch };
}

test('world points: kept outside the game folder, the lock file left out', async () => {
  const { dir, data, world, wp } = await setup();
  try {
    const p = await wp.save('Pack', 'Mi Mundo', { name: 'Antes del dragón' });
    assert.equal(p.kind, 'mine');
    assert.equal(p.name, 'Antes del dragón');
    const zipFile = path.join(data, 'havihub-worlds', 'Pack', 'Mi%20Mundo', `${p.id}.zip`);
    assert.ok(fs.existsSync(zipFile));
    assert.ok(!fs.existsSync(path.join(world, '..', '..', 'backups')), 'nothing in the game folder');
    const names = await require('../src/main/util/zip').listEntries(zipFile);
    assert.ok(names.includes('world/level.dat') && names.includes('world/region/r.0.0.mca'));
    assert.ok(!names.some((n) => n.endsWith('session.lock')));
    assert.deepEqual(Object.keys(await wp.counts('Pack')), ['Mi Mundo']);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('world points: an automatic one only when the world changed, and only the last few', async () => {
  const { dir, wp, touch } = await setup();
  try {
    const first = await wp.save('Pack', 'Mi Mundo', { kind: 'auto' });
    assert.ok(first);
    assert.equal(await wp.save('Pack', 'Mi Mundo', { kind: 'auto' }), null, 'nothing new: no point');
    const mine = await wp.save('Pack', 'Mi Mundo', { kind: 'mine' });
    for (let i = 0; i < KEEP_AUTO + 2; i++) {
      await touch(`v${i + 2}`);
      assert.ok(await wp.save('Pack', 'Mi Mundo', { kind: 'auto' }));
    }
    const list = await wp.list('Pack', 'Mi Mundo');
    assert.equal(list.filter((p) => p.kind === 'auto').length, KEEP_AUTO);
    assert.ok(list.some((p) => p.id === mine.id), 'a point the person kept is never trimmed');
    assert.ok(!list.some((p) => p.id === first.id), 'the oldest automatic one went');
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].at >= list[i].at, 'newest first');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('world points: going back keeps the current world as a point and can be undone', async () => {
  const { dir, world, wp, trash, trashed, touch } = await setup();
  try {
    const before = await wp.save('Pack', 'Mi Mundo', { kind: 'mine' });
    await touch('v2-con-creeper');
    await fsp.writeFile(path.join(world, 'region', 'r.0.0.mca'), 'hoyo');
    const r = await wp.restore('Pack', 'Mi Mundo', before.id, trash);
    assert.equal(await fsp.readFile(path.join(world, 'level.dat'), 'utf8'), 'v1');
    assert.equal(await fsp.readFile(path.join(world, 'region', 'r.0.0.mca'), 'utf8'), 'casa');
    assert.equal(trashed.length, 1, 'the replaced world went to the trash');
    assert.ok(r.undo);
    const undo = (await wp.list('Pack', 'Mi Mundo')).find((p) => p.id === r.undo);
    assert.equal(undo.kind, 'undo');
    // and back again
    await wp.restore('Pack', 'Mi Mundo', r.undo, trash);
    assert.equal(await fsp.readFile(path.join(world, 'level.dat'), 'utf8'), 'v2-con-creeper');
    assert.equal(await fsp.readFile(path.join(world, 'region', 'r.0.0.mca'), 'utf8'), 'hoyo');
    const left = (await fsp.readdir(path.dirname(world))).filter((n) => n.startsWith('.havihub-restore'));
    assert.deepEqual(left, [], 'no temporary folder left');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('world points: open one as a world of its own, rename, remove', async () => {
  const { dir, world, wp, trash, trashed } = await setup();
  try {
    const p = await wp.save('Pack', 'Mi Mundo', {});
    const dest = await wp.openAsCopy('Pack', 'Mi Mundo', p.id, '16-12-2026 10-00');
    assert.equal(dest, 'Mi Mundo - 16-12-2026 10-00');
    assert.equal(await fsp.readFile(path.join(path.dirname(world), dest, 'level.dat'), 'utf8'), 'v1');
    assert.ok(fs.existsSync(path.join(world, 'level.dat')), 'the world itself is untouched');
    const renamed = await wp.rename('Pack', 'Mi Mundo', p.id, '  Base terminada ');
    assert.equal(renamed.name, 'Base terminada');
    await wp.remove('Pack', 'Mi Mundo', p.id, trash);
    assert.equal((await wp.list('Pack', 'Mi Mundo')).length, 0);
    assert.equal(trashed.length, 1, 'a removed point goes to the trash');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('world points: names and ids from the page cannot reach other folders', async () => {
  const { dir, wp } = await setup();
  try {
    for (const bad of ['../Pack', '..', '', '.hidden', 'a/b', 'a\\b']) await assert.rejects(() => wp.save('Pack', bad, {}), /no existe/, bad);
    const p = await wp.save('Pack', 'Mi Mundo', {});
    for (const bad of ['../../x', p.id + '/..', 'x']) await assert.rejects(() => wp.restore('Pack', 'Mi Mundo', bad), /ya no está/, bad);
    await assert.rejects(() => wp.save('Pack', 'Otro', {}), /no existe/);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('world points: after a game, a point of each world played in it', async () => {
  const { dir, world, wp, touch } = await setup();
  try {
    const other = path.join(path.dirname(world), 'Viejo');
    await fsp.mkdir(other);
    await fsp.writeFile(path.join(other, 'level.dat'), 'x');
    const old = new Date(Date.now() - 3600e3);
    await fsp.utimes(path.join(other, 'level.dat'), old, old);
    const started = Date.now() - 1000;
    await touch('jugado');
    assert.deepEqual(await wp.afterGame('Pack', started), ['Mi Mundo']);
    assert.deepEqual(await wp.afterGame('Pack', started), [], 'nothing new the second time');
    await wp.clear('Pack');
    assert.deepEqual(await wp.counts('Pack'), {});
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
