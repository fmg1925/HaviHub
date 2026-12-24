// The space restore points take: what did not change since another point is
// kept once (src/main/prism/worldstore.js), whatever is removed later, and
// every point still gives back its world byte for byte (run with: npm test)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { WorldPoints, KEEP_AUTO } = require('../src/main/prism/worldpoints');
const zip = require('../src/main/util/zip');
const { dirSize } = require('../src/main/util/fsx');

const SECTOR = 4096;
const CHUNKS = 300;
// a region file as the game writes it: where each chunk is, when it was saved, and the chunks (two sectors each)
function region(seed = 'a') {
  const buf = Buffer.alloc(SECTOR * (2 + CHUNKS * 2));
  for (let i = 0; i < CHUNKS; i++) {
    buf.writeUInt32BE(((2 + i * 2) << 8) | 2, i * 4);
    chunk(buf, i, `${seed}${i}`);
  }
  return buf;
}
function chunk(buf, i, seed) {
  const at = SECTOR * (2 + i * 2);
  buf.writeUInt32BE(crypto.createHash('md5').update(String(seed)).digest().readUInt32BE(0), SECTOR + i * 4);
  const data = Buffer.concat(Array.from({ length: 200 }, (_, n) => crypto.createHash('sha256').update(`${seed}/${n}`).digest()));
  data.copy(buf, at);
}

async function setup(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-ws-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const data = path.join(dir, 'data');
  const inst = path.join(data, 'instances', 'Pack');
  const world = path.join(inst, 'minecraft', 'saves', 'Mundo');
  await fsp.mkdir(path.join(world, 'region'), { recursive: true });
  const mca = path.join(world, 'region', 'r.0.0.mca');
  const s = { dir, data, world, mca, store: path.join(data, 'havihub-worlds'), regionData: region(), n: 0 };
  s.wp = new WorldPoints({ locate: async () => inst }, async () => data);
  // the game saves: one chunk and level.dat change
  s.play = async () => {
    s.n++;
    chunk(s.regionData, (s.n * 7) % CHUNKS, `play${s.n}`);
    await fsp.writeFile(mca, s.regionData);
    await fsp.writeFile(path.join(world, 'level.dat'), `level ${s.n}`);
    const at = new Date(Date.now() + s.n * 2000);
    await fsp.utimes(path.join(world, 'level.dat'), at, at);
  };
  s.trash = async (p) => {
    await fsp.mkdir(path.join(dir, 'trash'), { recursive: true });
    await fsp.rename(p, path.join(dir, 'trash', `${Date.now()}-${path.basename(p)}`));
  };
  s.size = () => dirSize(s.store);
  await fsp.writeFile(path.join(world, 'icon.png'), crypto.randomBytes(3000));
  await s.play();
  return s;
}

const back = async (s, id) => {
  await s.wp.restore('Pack', 'Mundo', id, null);
  return { mca: await fsp.readFile(s.mca), level: await fsp.readFile(path.join(s.world, 'level.dat'), 'utf8') };
};

test('a point only takes up what changed since the others', async (t) => {
  const s = await setup(t);
  await s.wp.save('Pack', 'Mundo', { name: 'uno' });
  const one = await s.size();
  assert.ok(one < s.regionData.length * 1.05, 'the first is the world, once');
  await s.wp.save('Pack', 'Mundo', { name: 'igual' });
  const same = await s.size();
  assert.ok(same - one < 20000, `nothing changed: ${same - one} bytes more`);
  await s.play();
  const p = await s.wp.save('Pack', 'Mundo', { name: 'dos' });
  const two = await s.size();
  assert.ok(two - same < 60000, `one chunk changed: ${two - same} bytes more`);
  assert.ok(p.size < 40000, 'and its size says so');
});

test('every point gives back its world byte for byte, whatever was removed before', async (t) => {
  const s = await setup(t);
  const kept = new Map();
  for (let i = 0; i < KEEP_AUTO + 4; i++) {
    await s.play();
    const p = await s.wp.save('Pack', 'Mundo', { kind: i === 2 ? 'mine' : 'auto' });
    kept.set(p.id, { mca: Buffer.from(s.regionData), level: `level ${s.n}` });
  }
  const list = await s.wp.list('Pack', 'Mundo');
  assert.equal(list.length, KEEP_AUTO + 1);
  assert.ok((await s.size()) < s.regionData.length * 1.4, `${list.length} points: ${await s.size()} bytes`);
  for (const p of list) {
    const dest = await s.wp.openAsCopy('Pack', 'Mundo', p.id, p.id);
    const at = path.join(path.dirname(s.world), dest);
    assert.ok((await fsp.readFile(path.join(at, 'region', 'r.0.0.mca'))).equals(kept.get(p.id).mca), p.id);
    assert.equal(await fsp.readFile(path.join(at, 'level.dat'), 'utf8'), kept.get(p.id).level);
  }
});

test('space comes back when points are removed', async (t) => {
  const s = await setup(t);
  await s.wp.save('Pack', 'Mundo', {});
  const small = await s.size();
  s.regionData = region('otro');
  await s.play();
  const other = await s.wp.save('Pack', 'Mundo', {});
  assert.ok((await s.size()) > small * 1.8);
  await s.wp.remove('Pack', 'Mundo', other.id, null);
  assert.ok((await s.size()) < small * 1.1);
  const [left] = await s.wp.list('Pack', 'Mundo');
  assert.ok((await back(s, left.id)).mca.length);
});

test('a removed point goes to the trash whole: a zip with its world', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  await s.wp.remove('Pack', 'Mundo', p.id, s.trash);
  const [file] = await fsp.readdir(path.join(s.dir, 'trash'));
  assert.match(file, /\.zip$/);
  const inside = await zip.readEntry(path.join(s.dir, 'trash', file), 'world/region/r.0.0.mca');
  assert.ok(inside.equals(s.regionData));
});

test('going back to the oldest automatic point, with all of them kept', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < KEEP_AUTO; i++) {
    await s.play();
    await s.wp.save('Pack', 'Mundo', { kind: 'auto' });
  }
  const oldest = (await s.wp.list('Pack', 'Mundo')).at(-1);
  await s.play();
  assert.equal((await back(s, oldest.id)).level, 'level 2');
  assert.ok((await s.wp.list('Pack', 'Mundo')).some((p) => p.id === oldest.id), 'and it is still there');
});

test('points from before (whole zips) still work, and stop taking up a world each', async (t) => {
  const s = await setup(t);
  const dir = path.join(s.store, 'Pack', 'Mundo');
  await fsp.mkdir(dir, { recursive: true });
  const points = [];
  const was = {};
  for (let i = 0; i < 3; i++) {
    await s.play();
    const id = `2026120${i + 1}-101010-00000${i}`;
    await zip.writeZip(path.join(dir, `${id}.zip`), await zip.collectFiles(s.world, 'world/'));
    points.push({ id, at: Date.UTC(2026, 11, i + 1), kind: 'mine', name: `viejo ${i}`, size: 1, levelAt: 1 });
    was[id] = { mca: Buffer.from(s.regionData), level: `level ${s.n}` };
  }
  await fsp.writeFile(path.join(dir, 'points.json'), JSON.stringify({ points }));
  const before = await s.size();
  assert.equal((await back(s, points[0].id)).level, 'level 2', 'one opens as it is');
  await s.play();
  await s.wp.save('Pack', 'Mundo', {});
  assert.deepEqual((await fsp.readdir(dir)).filter((n) => n.endsWith('.zip')), []);
  assert.ok((await s.size()) < before * 0.6, `${before} -> ${await s.size()}`);
  const list = await s.wp.list('Pack', 'Mundo');
  for (const p of points) {
    assert.equal(list.find((x) => x.id === p.id).name, p.name);
    const now = await back(s, p.id);
    assert.ok(now.mca.equals(was[p.id].mca) && now.level === was[p.id].level, p.name);
  }
});

test('an old zip that is damaged is left as it is', async (t) => {
  const s = await setup(t);
  const dir = path.join(s.store, 'Pack', 'Mundo');
  await fsp.mkdir(dir, { recursive: true });
  const id = '20261201-101010-000000';
  await fsp.writeFile(path.join(dir, `${id}.zip`), 'no es un zip');
  await fsp.writeFile(path.join(dir, 'points.json'), JSON.stringify({ points: [{ id, at: 1, kind: 'mine', name: 'roto' }] }));
  assert.ok(await s.wp.save('Pack', 'Mundo', {}));
  assert.ok(fs.existsSync(path.join(dir, `${id}.zip`)));
  assert.equal((await s.wp.list('Pack', 'Mundo')).length, 2);
});

test('a damaged store is noticed, never written over the world', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', {});
  const packs = [];
  for (const f of await fsp.readdir(s.store, { recursive: true })) if (f.endsWith('.pack')) packs.push(path.join(s.store, f));
  assert.ok(packs.length);
  for (const f of packs) {
    const b = await fsp.readFile(f);
    b.fill(0, 5000, 9000);
    await fsp.writeFile(f, b);
  }
  await s.play();
  const now = await fsp.readFile(s.mca);
  await assert.rejects(s.wp.restore('Pack', 'Mundo', p.id, null), /dañado/);
  assert.ok((await fsp.readFile(s.mca)).equals(now));
  assert.deepEqual((await fsp.readdir(path.dirname(s.world))).filter((n) => n.startsWith('.')), []);
});

test('a damaged point can be removed, and gets well when its parts are kept again', async (t) => {
  const s = await setup(t);
  const [a, b] = [await s.wp.save('Pack', 'Mundo', {}), await s.wp.save('Pack', 'Mundo', {})];
  const pack = (await fsp.readdir(s.store, { recursive: true })).find((f) => f.endsWith('.pack'));
  const bytes = await fsp.readFile(path.join(s.store, pack));
  bytes.fill(0, 5000, 9000);
  await fsp.writeFile(path.join(s.store, pack), bytes);
  await s.wp.remove('Pack', 'Mundo', a.id, s.trash);
  assert.deepEqual((await s.wp.list('Pack', 'Mundo')).map((p) => p.id), [b.id]);
  const now = new Date();
  await fsp.utimes(s.mca, now, now);
  await s.wp.save('Pack', 'Mundo', {});
  assert.ok((await back(s, b.id)).mca.equals(s.regionData));
});

test('the list of points lost or damaged: they are found again', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', { name: 'Castillo' });
  await fsp.writeFile(path.join(s.store, 'Pack', 'Mundo', 'points.json'), '{"poi');
  await s.play();
  await s.wp.save('Pack', 'Mundo', { kind: 'auto' });
  const found = (await s.wp.list('Pack', 'Mundo')).find((x) => x.id === p.id);
  assert.equal(found && found.name, 'Castillo');
  assert.equal((await back(s, p.id)).level, 'level 1');
});

test('what a sudden stop left half written is cleaned up', async (t) => {
  const s = await setup(t);
  await s.wp.save('Pack', 'Mundo', {});
  const before = await s.size();
  const dir = path.dirname((await fsp.readdir(s.store, { recursive: true })).filter((f) => f.endsWith('.pack')).map((f) => path.join(s.store, f))[0]);
  await fsp.writeFile(path.join(dir, 'x.pack.part'), Buffer.alloc(500000));
  await s.wp.save('Pack', 'Mundo', {});
  assert.ok((await s.size()) < before + 20000);
});

test('a change right after a point, with the same size, is not missed', async (t) => {
  const s = await setup(t);
  await s.wp.save('Pack', 'Mundo', {});
  const st = await fsp.stat(s.mca);
  chunk(s.regionData, 5, 'recién');
  await fsp.writeFile(s.mca, s.regionData);
  await fsp.utimes(s.mca, st.atime, st.mtime);
  const p = await s.wp.save('Pack', 'Mundo', {});
  assert.ok((await back(s, p.id)).mca.equals(s.regionData));
});

test('several worlds and points at once', async (t) => {
  const s = await setup(t);
  const other = path.join(path.dirname(s.world), 'Copia');
  await fsp.cp(s.world, other, { recursive: true });
  const ps = await Promise.all([s.wp.save('Pack', 'Mundo', {}), s.wp.save('Pack', 'Copia', {})]);
  assert.ok((await s.size()) < s.regionData.length * 1.1, 'a copy of a world takes up nothing more');
  await s.wp.remove('Pack', 'Copia', ps[1].id, null);
  assert.ok((await back(s, ps[0].id)).mca.equals(s.regionData));
  assert.ok((await s.wp.used('Pack', 'Mundo')) > s.regionData.length / 3);
});

test('a folder the disk fails to list never makes the points lose anything', async (t) => {
  const s = await setup(t);
  const p = await s.wp.save('Pack', 'Mundo', { kind: 'mine' });
  const { WorldStore } = require('../src/main/prism/worldstore');
  const store = new WorldStore(path.join(s.store, 'Pack'));
  const real = fsp.readdir;
  for (const failing of ['Pack', 'Mundo']) {
    fsp.readdir = async (dir, ...rest) => {
      if (path.basename(String(dir)) === failing) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return real(dir, ...rest);
    };
    try {
      await store.clean().catch(() => {});
    } finally {
      fsp.readdir = real;
    }
    await store.check(await store.manifest('Mundo', p.id));
  }
});
