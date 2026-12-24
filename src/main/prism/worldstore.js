// Where restore points keep their worlds without copying each one whole. A
// world is cut into parts, each part is kept once by its SHA-256, and a point
// is only the list of parts its files are made of: two points of a world that
// changed a little share nearly everything, and a copy of a world adds nothing.
//
// A map is not cut anywhere: a region file (.mca) holds up to 1024 chunks, and
// a game rewrites only those that changed, so each chunk is a part. The rest
// of the files are one part each (the big ones, one every megabyte).
//
//   <base>/.parts/<id>.pack     parts one after another, then their list
//   <base>/<world>/<id>.world   a point: its files, and the parts of each
//
// Order matters more than space here. The parts are safe on the disk before
// the point that needs them exists; a part goes only when no point has it;
// and what comes out is checked against its SHA-256 before it is used. A
// sudden stop leaves something extra to clean up, never something missing.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const gamefs = require('../util/gamefs');
const { safeRelPath } = require('../util/safepath');
const { listDir } = require('../util/fsx');
const { UserError } = require('../../shared/usertext');

const deflate = promisify(zlib.deflateRaw);
const inflate = promisify(zlib.inflateRaw);
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const PARTS = '.parts';
const MAGIC = 'HVPACK01';
const SECTOR = 4096;
const PART_MAX = 1024 * 1024;
const WINDOW = 4 * 1024 * 1024; // read, and written, at a time
// a pack with less than this part of it in use is written again without the rest
const WORTH = 0.6;
const PACKS_MAX = 24;
// files that changed this close to the point before are read again: a clock can't tell them apart
const RECENT_MS = 3000;

const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest().toString('base64url').slice(0, 27);
const newId = () => `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
const damaged = () => new UserError('Ese punto está dañado', {}, { code: 'DAMAGED' });
const changed = () => new UserError('El mundo cambió mientras se guardaba. Prueba de nuevo.', {}, { code: 'CHANGED' });
const isMap = (name) => /\.mc[ar]$/i.test(name);

// A file's name in a point, as a path inside the world's new folder, or null.
// A world holds any name this system takes ("a:b" on Linux, say): it only has
// to stay inside. Windows' own rules are stricter (devices, drives, dots).
function ownPath(name) {
  if (process.platform === 'win32') return safeRelPath(name);
  if (typeof name !== 'string' || name.includes('\0')) return null;
  return name.split('/').every((s) => s && s !== '.' && s !== '..') ? name : null;
}

// where a file is cut: positions from 0 to its size
function cutsOf(name, size, head) {
  const at = new Set([0, size]);
  if (/\.mc[ar]$/i.test(name) && head && head.length === SECTOR && size > SECTOR * 2) {
    at.add(SECTOR);
    at.add(SECTOR * 2);
    for (let i = 0; i < SECTOR; i += 4) {
      const from = head.readUIntBE(i, 3) * SECTOR;
      const to = from + head[i + 3] * SECTOR;
      if (from < SECTOR * 2 || from >= size) continue;
      at.add(from);
      at.add(Math.min(to, size));
    }
  }
  const sorted = [...at].sort((a, b) => a - b);
  const out = [0];
  for (const p of sorted) {
    while (p - out.at(-1) > PART_MAX) out.push(out.at(-1) + PART_MAX);
    if (p > out.at(-1)) out.push(p);
  }
  return out;
}

async function readAt(fh, pos, len) {
  const buf = Buffer.allocUnsafe(len);
  let got = 0;
  while (got < len) {
    const { bytesRead } = await fh.read(buf, got, len - got, pos + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return got === len ? buf : buf.subarray(0, got);
}

// written whole and on the disk before it has its name
async function writeSafe(file, data) {
  const part = `${file}.part`;
  try {
    const fh = await fsp.open(part, 'w');
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await gamefs.renameOver(part, file);
  } catch (e) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw e;
  }
}

// A pack being written. Its file is only made when there is something to keep.
class PackWriter {
  constructor(dir) {
    this.dir = dir;
    this.id = newId();
    this.file = path.join(dir, `${this.id}.pack`);
    this.fh = null;
    this.list = []; // hash, length kept, length it had, …
    this.pos = 0;
  }

  // parts: [{ hash, data (as kept), raw }]; gives back where each one is
  async add(parts) {
    if (!parts.length) return [];
    if (!this.fh) {
      await fsp.mkdir(this.dir, { recursive: true });
      this.fh = await fsp.open(`${this.file}.part`, 'w');
    }
    const at = parts.map((p) => {
      const where = { pack: this.id, off: this.pos, len: p.data.length, raw: p.raw };
      this.list.push(p.hash, p.data.length, p.raw);
      this.pos += p.data.length;
      return where;
    });
    await this.fh.appendFile(Buffer.concat(parts.map((p) => p.data)));
    return at;
  }

  // the bytes it takes up (0: there was nothing to keep)
  async finish() {
    if (!this.fh) return 0;
    const list = await gzip(JSON.stringify(this.list));
    const end = Buffer.alloc(4 + MAGIC.length);
    end.writeUInt32BE(list.length, 0);
    end.write(MAGIC, 4, 'latin1');
    await this.fh.appendFile(Buffer.concat([list, end]));
    await this.fh.sync();
    await this.fh.close();
    this.fh = null;
    await gamefs.renameOver(`${this.file}.part`, this.file);
    return this.pos + list.length + end.length;
  }

  async abort() {
    if (this.fh) await this.fh.close().catch(() => {});
    this.fh = null;
    await fsp.rm(`${this.file}.part`, { force: true }).catch(() => {});
  }
}

// one thing at a time in each store: a clean-up never meets a point being made
const queues = new Map();
function inTurn(key, fn) {
  const run = (queues.get(key) || Promise.resolve()).then(fn, fn);
  const settled = run.catch(() => {});
  queues.set(key, settled);
  settled.then(() => queues.get(key) === settled && queues.delete(key));
  return run;
}

class WorldStore {
  constructor(base) {
    this.base = base;
    this.dir = path.join(base, PARTS);
  }

  turn(fn) {
    return inTurn(this.base, fn);
  }

  manifestFile(worldKey, id) {
    return path.join(this.base, worldKey, `${id}.world`);
  }

  // what a point is made of, or null when it isn't there or can't be read.
  // strict: a disk that fails is an error, not a point that doesn't exist
  async manifest(worldKey, id, { strict = false } = {}) {
    let buf;
    try {
      buf = await fsp.readFile(this.manifestFile(worldKey, id));
    } catch (e) {
      if (strict && e.code !== 'ENOENT') throw e;
      return null;
    }
    try {
      const m = JSON.parse(await gunzip(buf));
      return m && Array.isArray(m.files) ? m : null;
    } catch {
      return null;
    }
  }

  // what a point says of itself (its name, its kind…), changed
  async setPoint(worldKey, id, patch) {
    const m = await this.manifest(worldKey, id, { strict: true });
    if (!m) return;
    m.point = { ...m.point, ...patch };
    await writeSafe(this.manifestFile(worldKey, id), await gzip(JSON.stringify(m)));
  }

  // the list of each pack: id -> [hash, length kept, length it had, …] or null
  async lists({ strict = false } = {}) {
    const out = new Map();
    for (const e of await (strict ? listStrict : listDir)(this.dir)) {
      if (e.isFile() && e.name.endsWith('.pack')) out.set(e.name.slice(0, -5), await this.packList(path.join(this.dir, e.name), { strict }));
    }
    return out;
  }

  // every part there is: hash -> { pack, off, len, raw }
  async index(lists = null, badList = null) {
    const map = new Map();
    const bad = new Set(badList || (await this.badParts()));
    for (const [pack, list] of lists || (await this.lists())) {
      let off = 0;
      for (let i = 0; list && i < list.length; i += 3) {
        const [hash, len, raw] = [list[i], list[i + 1], list[i + 2]];
        if (!map.has(hash) && !bad.has(`${pack}/${hash}`)) map.set(hash, { pack, off, len, raw });
        off += len;
      }
    }
    return map;
  }

  // null: one that isn't whole. strict: one that can't be read is an error
  async packList(file, { strict = false } = {}) {
    let text;
    let fh;
    try {
      fh = await fsp.open(file, 'r');
      const { size } = await fh.stat();
      const end = await readAt(fh, Math.max(0, size - 12), 12);
      if (end.length !== 12 || end.toString('latin1', 4) !== MAGIC) return null;
      const len = end.readUInt32BE(0);
      if (len > size - 12) return null;
      text = await readAt(fh, size - 12 - len, len);
    } catch (e) {
      if (strict) throw e;
      return null;
    } finally {
      if (fh) await fh.close().catch(() => {});
    }
    try {
      const list = JSON.parse(await gunzip(text));
      return Array.isArray(list) ? list : null;
    } catch {
      return null;
    }
  }

  // parts found damaged ("pack/hash"): they no longer count, so the next
  // point that has them keeps them again and the ones before get well too
  async badParts({ strict = false } = {}) {
    let text;
    try {
      text = await fsp.readFile(path.join(this.dir, 'bad.json'), 'utf8');
    } catch (e) {
      if (strict && e.code !== 'ENOENT') throw e;
      return [];
    }
    try {
      const l = JSON.parse(text);
      return Array.isArray(l) ? l.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  // Keep a world. items: its files (zip.collectFiles: { abs, name, root });
  // before: the point before (manifest), whose files needn't be read again
  // when nothing about them changed. Gives back the bytes it added.
  async add(worldKey, id, point, items, before = null) {
    const index = await this.index();
    const known = new Map((before ? before.files : []).map((f) => [f.n, f]));
    const since = before && before.point ? before.point.at - RECENT_MS : 0;
    const pack = new PackWriter(this.dir);
    const files = [];
    try {
      for (const it of items) {
        const o = it.root ? await gamefs.openRead(it.root, it.abs) : await openPlain(it.abs);
        if (!o) {
          // gone meanwhile (the game's temporary files), or it can't be read: then the point would lack it
          if (await gamefs.stillThere(it.root || path.dirname(it.abs), it.abs)) throw new UserError('No se pudo leer {name}', { name: path.basename(it.abs) }, { code: 'UNREADABLE' });
          continue;
        }
        try {
          const { size, mtimeMs, ctimeMs } = o.st;
          const was = known.get(it.name);
          if (was && was.s === size && was.m === mtimeMs && was.c === ctimeMs && Math.max(mtimeMs, ctimeMs) < since && was.p.every((h) => index.has(h))) files.push(was);
          else files.push({ n: it.name, ...(await this.addWhole(o, it.name, index, pack)) });
        } finally {
          await o.fh.close().catch(() => {});
        }
      }
      const bytes = await pack.finish();
      try {
        const manifest = await gzip(JSON.stringify({ v: 1, point, files }));
        await fsp.mkdir(path.join(this.base, worldKey), { recursive: true });
        await writeSafe(this.manifestFile(worldKey, id), manifest);
        return bytes + manifest.length;
      } catch (e) {
        // (a full disk: parts no point has don't stay to fill it more)
        if (bytes) await fsp.rm(pack.file, { force: true }).catch(() => {});
        throw e;
      }
    } catch (e) {
      await pack.abort();
      throw e;
    }
  }

  // One file as it was at one moment: if it changed while it was read, it is
  // read again. (Windows may not say so while the game has it open, but a map's
  // first two sectors do: they have when each chunk was saved.)
  async addWhole({ fh, st }, name, index, pack) {
    for (let tries = 1; ; tries++) {
      const head = isMap(name) ? await readAt(fh, 0, SECTOR * 2) : null;
      try {
        const p = await this.addFile(fh, name, st.size, index, pack);
        const now = await fh.stat();
        const same = now.size === st.size && now.mtimeMs === st.mtimeMs && now.ctimeMs === st.ctimeMs && (!head || head.equals(await readAt(fh, 0, SECTOR * 2)));
        if (same) return { s: st.size, m: st.mtimeMs, c: st.ctimeMs, p };
        if (tries >= 3) throw changed();
      } catch (e) {
        if (e.code !== 'CHANGED' || tries >= 3) throw e;
      }
      st = await fh.stat();
    }
  }

  async addFile(fh, name, size, index, pack) {
    const map = isMap(name);
    const cuts = cutsOf(name, size, map ? await readAt(fh, 0, Math.min(SECTOR, size)) : null);
    const hashes = [];
    for (let i = 0; i + 1 < cuts.length; ) {
      // as many parts as fit in a window, read at once
      let j = i + 1;
      while (j + 1 < cuts.length && cuts[j + 1] - cuts[i] <= WINDOW) j++;
      const buf = await readAt(fh, cuts[i], cuts[j] - cuts[i]);
      if (buf.length !== cuts[j] - cuts[i]) throw changed();
      const fresh = new Map();
      for (let k = i; k < j; k++) {
        const data = buf.subarray(cuts[k] - cuts[i], cuts[k + 1] - cuts[i]);
        const hash = hashOf(data);
        hashes.push(hash);
        if (!index.has(hash) && !fresh.has(hash)) fresh.set(hash, data);
      }
      // (chunks are compressed by the game: only the empty end of each has anything to give)
      const parts = await Promise.all(
        [...fresh].map(async ([hash, data]) => {
          const small = await deflate(data, { level: map ? 1 : 6 });
          return { hash, data: small.length < data.length ? small : data, raw: data.length };
        }),
      );
      const at = await pack.add(parts);
      parts.forEach((p, n) => index.set(p.hash, at[n]));
      i = j;
    }
    return hashes;
  }

  // A reader of points: read(file) gives a file's bytes, piece by piece, each
  // one checked. Closed when done. strict: a pack that can't be read now is an
  // error, not parts that are missing
  async reader({ strict = false } = {}) {
    const index = await this.index(await this.lists({ strict }), await this.badParts({ strict }));
    const open = new Map();
    const store = this;
    const handle = async (pack) => {
      if (!open.has(pack)) open.set(pack, await fsp.open(path.join(store.dir, `${pack}.pack`), 'r'));
      return open.get(pack);
    };
    return {
      async *read(file) {
        for (let i = 0; i < file.p.length; ) {
          const first = index.get(file.p[i]);
          if (!first) throw damaged();
          // the parts that are next to each other there too, at once
          const run = [first];
          let len = first.len;
          for (let k = i + 1; k < file.p.length && len < WINDOW; k++) {
            const next = index.get(file.p[k]);
            if (!next || next.pack !== first.pack || next.off !== first.off + len) break;
            run.push(next);
            len += next.len;
          }
          const buf = await readAt(await handle(first.pack), first.off, len);
          const bad = [];
          const parts = await Promise.all(
            run.map(async (p, n) => {
              const kept = buf.subarray(p.off - first.off, p.off - first.off + p.len);
              const data = p.len === p.raw ? kept : await inflate(kept, { maxOutputLength: p.raw }).catch(() => null);
              if (!data || data.length !== p.raw || hashOf(data) !== file.p[i + n]) bad.push(`${p.pack}/${file.p[i + n]}`);
              return data;
            }),
          );
          if (bad.length) {
            await writeSafe(path.join(store.dir, 'bad.json'), JSON.stringify([...new Set([...(await store.badParts()), ...bad])])).catch(() => {});
            throw damaged();
          }
          yield Buffer.concat(parts);
          i += run.length;
        }
      },
      close: () => Promise.all([...open.values()].map((fh) => fh.close().catch(() => {}))),
    };
  }

  // the world of a point, as it was, in a new folder
  async extract(manifest, dest) {
    const r = await this.reader();
    try {
      for (const f of manifest.files) {
        const rel = ownPath(f.n);
        if (!rel) {
          if (process.platform !== 'win32') throw damaged();
          console.error('world point: a name this system does not take', f.n); // (made on another one)
          continue;
        }
        const target = path.join(dest, ...rel.split('/'));
        await fsp.mkdir(path.dirname(target), { recursive: true });
        const fh = await fsp.open(target, 'wx');
        try {
          for await (const piece of r.read(f)) await fh.appendFile(piece);
        } finally {
          await fh.close();
        }
      }
    } finally {
      await r.close();
    }
  }

  // every part of a point is there and is right
  async check(manifest) {
    const r = await this.reader();
    try {
      // eslint-disable-next-line no-unused-vars -- reading it is the check
      for (const f of manifest.files) for await (const piece of r.read(f));
    } finally {
      await r.close();
    }
  }

  // the points on the disk: [{ world, id }]
  async points({ strict = false } = {}) {
    const list = strict ? listStrict : listDir;
    const out = [];
    for (const w of await list(this.base)) {
      if (!w.isDirectory() || w.name === PARTS) continue;
      for (const e of await list(path.join(this.base, w.name))) if (e.isFile() && e.name.endsWith('.world')) out.push({ world: w.name, id: e.name.slice(0, -6) });
    }
    return out;
  }

  // the bytes the points of a world take up together, each part once
  async used(worldKey) {
    const index = await this.index();
    const seen = new Set();
    let total = 0;
    for (const p of await this.points()) {
      if (p.world !== worldKey) continue;
      const m = await this.manifest(p.world, p.id);
      for (const f of m ? m.files : []) {
        for (const h of f.p) {
          if (seen.has(h)) continue;
          seen.add(h);
          total += (index.get(h) || { len: 0 }).len;
        }
      }
    }
    return total;
  }

  // The parts no point has any more go, and what a sudden stop left behind.
  // If anything can't be read, nothing goes.
  async clean() {
    for (const w of await listStrict(this.base)) {
      if (!w.isDirectory() || w.name === PARTS) continue;
      for (const e of await listStrict(path.join(this.base, w.name))) {
        if (e.isFile() ? /\.(world|zip)\.part$/.test(e.name) : e.isDirectory() && e.name.startsWith('.old-')) await fsp.rm(path.join(this.base, w.name, e.name), { recursive: true, force: true });
      }
    }
    const entries = await listStrict(this.dir);
    if (!entries.length) return;
    for (const e of entries) if (e.name.endsWith('.part')) await fsp.rm(path.join(this.dir, e.name), { force: true });
    const live = new Set();
    for (const p of await this.points({ strict: true })) {
      const m = await this.manifest(p.world, p.id, { strict: true });
      for (const f of m ? m.files : []) for (const h of f.p) live.add(h);
    }
    // (each list is read once: read again, one that failed only then would
    // look like a pack with nothing in use)
    const lists = await this.lists({ strict: true });
    const bad = await this.badParts({ strict: true });
    const index = await this.index(lists, bad);
    const packs = new Map(); // id -> { size, use, parts }
    for (const [pack, list] of lists) {
      const file = path.join(this.dir, `${pack}.pack`);
      // (one that isn't whole stays: it isn't known what it has)
      if (list) packs.set(pack, { file, size: (await fsp.stat(file)).size, use: 0, parts: [] });
    }
    for (const [hash, at] of index) {
      const p = packs.get(at.pack);
      if (!p || !live.has(hash)) continue;
      p.use += at.len;
      p.parts.push({ hash, ...at });
    }
    const all = [...packs.values()];
    const redo = new Set(all.filter((p) => p.parts.length && p.use < p.size * WORTH));
    const stay = all.filter((p) => p.parts.length && !redo.has(p)).sort((a, b) => a.size - b.size);
    // many small ones become one
    if (stay.length > PACKS_MAX) for (const p of stay.slice(0, stay.length - PACKS_MAX / 2)) redo.add(p);
    if (redo.size) await this.repack([...redo]);
    for (const p of all) if (!p.parts.length || redo.has(p)) await fsp.rm(p.file, { force: true });
    const still = bad.filter((b) => packs.has(b.split('/')[0]) && !redo.has(packs.get(b.split('/')[0])) && packs.get(b.split('/')[0]).parts.length);
    if (still.length !== bad.length) {
      if (still.length) await writeSafe(path.join(this.dir, 'bad.json'), JSON.stringify(still));
      else await fsp.rm(path.join(this.dir, 'bad.json'), { force: true });
    }
  }

  // the parts in use of some packs, together in a new one
  async repack(packs) {
    const out = new PackWriter(this.dir);
    try {
      for (const p of packs) {
        const fh = await fsp.open(p.file, 'r');
        try {
          p.parts.sort((a, b) => a.off - b.off);
          for (let i = 0; i < p.parts.length; ) {
            const batch = [];
            for (let bytes = 0; i < p.parts.length && bytes < WINDOW; i++) {
              const at = p.parts[i];
              const data = await readAt(fh, at.off, at.len);
              if (data.length !== at.len) throw new Error(`short pack ${p.file}`);
              batch.push({ hash: at.hash, data, raw: at.raw });
              bytes += at.len;
            }
            await out.add(batch);
          }
        } finally {
          await fh.close();
        }
      }
      await out.finish();
    } catch (e) {
      await out.abort();
      throw e;
    }
  }
}

// a folder that isn't there has nothing; one that can't be listed is an error
async function listStrict(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

async function openPlain(file) {
  try {
    const fh = await fsp.open(file, 'r');
    return { fh, st: await fh.stat() };
  } catch {
    return null;
  }
}

module.exports = { WorldStore, cutsOf, ownPath };
