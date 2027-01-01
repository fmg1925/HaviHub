// Restore points of a world: the world as it was, to go back to (a creeper,
// a griefer, a mod that broke the map). One is kept by itself each time the
// game closes after the world was played (the last few of those), and the
// person can keep one with a name whenever they like (those stay).
// Going back first keeps the world as it is now as another point, and the
// world it replaces goes to the trash: it can always be undone. A point can
// also be opened as a world of its own, next to the current one.
//
// Points live outside the game folder (a game, or a mod, cannot touch them):
//   <data>/havihub-worlds/<instance id>/<world folder>/points.json
//   <data>/havihub-worlds/<instance id>/<world folder>/<point id>.world
//   <data>/havihub-worlds/<instance id>/.parts/
// A point is not a copy of the world: what it shares with the others is kept
// once (worldstore.js). Up to December 2026 each was a zip with the whole
// world under "world/" (<point id>.zip): those work the same, and are moved
// to the store the next time a point of that world is kept.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const zip = require('../util/zip');
const gamefs = require('../util/gamefs');
const { WorldStore } = require('./worldstore');
const stages = require('./worldstage');
const { toTrash, noTrash } = require('../util/trash');
const { readJsonState, writeFileAtomic, statSafe, listDir, dirSize, exists, onDisk } = require('../util/fsx');
const { safeRelPath } = require('../util/safepath');
const { gameDirOf } = require('./instances');
const { UserError } = require('../../shared/usertext');

const KEEP_AUTO = 5; // points kept by themselves, per world
const AUTO_MAX_BYTES = 2 * 1024 * 1024 * 1024; // bigger worlds get only the points the person asks for
const PREFIX = 'world/';
const ID_RE = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;

// a world's folder name as it comes from the page: one plain folder of saves/
function checkFolder(folder) {
  const f = String(folder || '');
  if (!f || f !== path.basename(f) || f.startsWith('.') || /[\\/:*?"<>|\0]/.test(f) || f.length > 200) throw new UserError('Ese mundo no existe');
  return f;
}
// The folder its points are in. A name that would be too long for a disk (each
// Chinese letter takes nine here) is cut, with its SHA-1 to tell it apart:
// the points themselves say which world they are of.
const NAME_MAX = 255;
function keyOf(folder) {
  const key = encodeURIComponent(folder.toWellFormed()).replace(/\./g, '%2E');
  if (key.length <= NAME_MAX) return key;
  return `${key.slice(0, 150).replace(/%.?$/, '')}-${crypto.createHash('sha1').update(folder).digest('hex')}`;
}
// at most n bytes of a name, without half a letter
function cutBytes(text, n) {
  let out = '';
  for (const c of text) {
    n -= Buffer.byteLength(c);
    if (n < 0) break;
    out += c;
  }
  return out;
}
const newestOf = (points) => points.reduce((m, p) => (!m || p.at > m.at ? p : m), null);
const stampOf = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

class WorldPoints {
  // root(): the engine's data folder (where the points are kept)
  // isRunning(id): its game is open
  constructor(instances, root, { isRunning = () => false } = {}) {
    this.isRunning = isRunning;
    this.instances = instances;
    this.root = root;
    this.busy = new Set(); // "<instance>/<world>" being saved
    this.goingBack = new Set(); // instances with a world going back to a point
  }

  // a world of this profile is being replaced: its game can't start now
  restoring(id) {
    return this.goingBack.has(id);
  }

  async base(id) {
    const root = await this.root();
    if (!root) throw new UserError('No se encontraron los datos del motor');
    return path.join(root, 'havihub-worlds', keyOf(String(id)));
  }
  async dir(id, folder) {
    return path.join(await this.base(id), keyOf(folder));
  }
  async games(id) {
    const root = await this.instances.locate(id);
    const game = gameDirOf(root);
    return { game, saves: path.join(game, 'saves') };
  }
  async store(id) {
    return new WorldStore(await this.base(id));
  }
  // The points there are on the disk. What points.json doesn't have (it was
  // damaged, or the computer stopped before it was written) says itself what it is.
  async read(id, folder) {
    return this.readKey(id, keyOf(folder));
  }
  async readKey(id, key) {
    const dir = path.join(await this.base(id), key);
    // (one that can't be read is an error: written again without its names, they would be lost)
    const data = (await readJsonState(path.join(dir, 'points.json'))).value;
    const points = data && Array.isArray(data.points) ? data.points.filter((p) => p && ID_RE.test(p.id)) : [];
    const there = new Set();
    for (const e of await listDir(dir)) {
      const m = /^(.+)\.(world|zip)$/.exec(e.name);
      if (m && e.isFile() && ID_RE.test(m[1])) there.add(m[1]);
    }
    const out = points.filter((p) => there.delete(p.id));
    for (const pid of there) {
      const m = await (await this.store(id)).manifest(key, pid);
      const st = m ? null : await statSafe(path.join(dir, `${pid}.zip`));
      if (m && m.point) out.push({ kind: 'mine', name: '', size: 0, ...m.point, id: pid });
      else if (st) out.push({ id: pid, at: st.mtimeMs, kind: 'mine', name: '', size: st.size });
    }
    return out;
  }
  async write(id, folder, points) {
    await writeFileAtomic(path.join(await this.dir(id, folder), 'points.json'), JSON.stringify({ points }, null, 1), { durable: true });
  }

  // newest first
  async list(id, folder) {
    const f = checkFolder(folder);
    return (await this.read(id, f)).sort((a, b) => b.at - a.at);
  }

  // how many points each world has, and when the last one was kept: { folder: { n, last } }
  async counts(id) {
    const out = {};
    let names = [];
    try {
      names = await fsp.readdir(await this.base(id));
    } catch {
      return out;
    }
    for (const k of names) {
      if (k.startsWith('.')) continue;
      const pts = await this.readKey(id, k).catch(() => []);
      let folder = (pts.find((p) => typeof p.folder === 'string' && keyOf(p.folder) === k) || {}).folder;
      try {
        folder = folder || decodeURIComponent(k);
      } catch {
        continue;
      }
      if (pts.length) out[folder] = { n: pts.length, last: Math.max(...pts.map((p) => p.at)) };
    }
    return out;
  }

  // keep a point. kind: 'auto' (the game closed), 'mine' (the person asked,
  // with an optional name) or 'undo' (before going back to another point)
  // (keep: a point that must not be trimmed: the one being gone back to)
  async save(id, folder, { kind = 'mine', name = '', keep = null } = {}) {
    const f = checkFolder(folder);
    const key = `${id}/${f}`;
    if (this.busy.has(key)) throw new UserError('Ya se está guardando un punto de ese mundo');
    this.busy.add(key);
    try {
      const { game, saves } = await this.games(id);
      const world = path.join(saves, f);
      const level = await statSafe(path.join(world, 'level.dat'));
      if (!level) throw new UserError('Ese mundo no existe');
      // (on the person's other disk, only the ones they ask for)
      if (kind === 'auto' && !(await gamefs.safeDir(game, saves))) throw stages.linkedSaves();
      const from = await stages.readFrom(game, saves);
      if (kind === 'auto') {
        // nothing new since the last point (whichever way the clock went)
        const last = newestOf(await this.read(id, f));
        if (last && last.levelAt === level.mtimeMs) return null;
        if ((await dirSize(world)) > AUTO_MAX_BYTES) return null;
      }
      const items = await zip.collectFiles(path.join(from.saves, f), PREFIX, (rel) => rel === 'session.lock' || rel.endsWith('/session.lock'), from.root, { strict: true });
      if (!items.some((it) => !it.dir)) throw new UserError('Ese mundo no existe');
      const store = await this.store(id);
      return await store.turn(async () => {
        const worldKey = keyOf(f);
        // (read now: one of the others may have got a name while this one waited)
        const points = await this.read(id, f);
        const newest = newestOf(points);
        // always after the last one, also when the clock went back
        const now = new Date(Math.max(Date.now(), newest ? newest.at + 1 : 0));
        const pid = `${stampOf(now)}-${crypto.randomBytes(3).toString('hex')}`;
        const point = { id: pid, at: now.getTime(), kind: ['auto', 'mine', 'undo'].includes(kind) ? kind : 'mine', name: String(name || '').trim().slice(0, 60), size: 0, levelAt: level.mtimeMs, folder: f };
        point.size = await store.add(worldKey, pid, point, items, newest && (await store.manifest(worldKey, newest.id)));
        points.push(point);
        // only the last few of the ones kept by themselves (and "before going back")
        const autos = points.filter((p) => p.kind !== 'mine').sort((a, b) => b.at - a.at);
        const drop = new Set(autos.slice(KEEP_AUTO).map((p) => p.id).filter((x) => x !== keep && x !== pid));
        for (const d of drop) await this.discard(id, f, d);
        const left = points.filter((p) => !drop.has(p.id));
        await this.write(id, f, left);
        // the point is kept: tidying up the rest can fail and be done next time
        try {
          await this.moveOld(id, f, left, store);
          await store.clean();
        } catch (e) {
          console.error('world points', f, e.message);
        }
        return point;
      });
    } finally {
      this.busy.delete(key);
    }
  }

  // the files of a point
  async discard(id, folder, pointId) {
    const dir = await this.dir(id, folder);
    for (const ext of ['world', 'zip']) await fsp.rm(path.join(dir, `${pointId}.${ext}`), { force: true });
  }

  // Points from before, a zip with the whole world each: into the store, and
  // only then, once everything read back is right, the zip goes
  async moveOld(id, folder, points, store) {
    const dir = await this.dir(id, folder);
    const worldKey = keyOf(folder);
    for (const p of points) {
      const file = path.join(dir, `${p.id}.zip`);
      if (!(await exists(file))) continue;
      const tmp = path.join(dir, `.old-${p.id}`);
      try {
        // one with names that can't come out as they are stays a zip: looked at
        // before anything is taken out, or it would be each time
        const inZip = (await zip.listEntries(file)).filter((x) => !x.endsWith('/'));
        if (inZip.some((x) => !x.startsWith(PREFIX) || !safeRelPath(x.slice(PREFIX.length)))) continue;
        await fsp.rm(tmp, { recursive: true, force: true });
        const n = await zip.extractPrefix(file, PREFIX, tmp);
        const items = await zip.collectFiles(tmp, PREFIX, undefined, null, { strict: true });
        if (!n || items.length !== inZip.length) throw new Error('not everything came out');
        const size = await store.add(worldKey, p.id, p, items);
        try {
          await store.check(await store.manifest(worldKey, p.id));
        } catch (e) {
          await fsp.rm(store.manifestFile(worldKey, p.id), { force: true });
          throw e;
        }
        p.size = size;
        await this.write(id, folder, points);
        await fsp.rm(file, { force: true });
      } catch (e) {
        console.error('world point', p.id, e.message); // it stays as it was
      } finally {
        await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  // the world of a point into a new folder
  async extract(id, folder, pointId, dest) {
    if (!ID_RE.test(String(pointId || ''))) throw new UserError('Ese punto ya no está');
    const file = path.join(await this.dir(id, folder), `${pointId}.zip`);
    const store = await this.store(id);
    return store.turn(async () => {
      if (!(await exists(store.manifestFile(keyOf(folder), pointId)))) {
        if (!(await exists(file))) throw new UserError('Ese punto ya no está');
        if (!(await zip.extractPrefix(file, PREFIX, dest))) throw new UserError('Ese punto está dañado');
        return;
      }
      const m = await store.manifest(keyOf(folder), pointId);
      if (!m || !m.files.length) throw new UserError('Ese punto está dañado');
      await zip.needRoom(dest, m.files.reduce((n, x) => n + x.s, 0));
      await store.extract({ files: m.files.map((x) => ({ ...x, n: x.n.slice(PREFIX.length) })) }, dest);
    });
  }

  // the bytes the points of a world take up together
  async used(id, folder) {
    const f = checkFolder(folder);
    const store = await this.store(id);
    let total = await store.turn(() => store.used(keyOf(f)));
    const dir = await this.dir(id, f);
    for (const e of await listDir(dir)) if (/\.(zip|world)$/.test(e.name)) total += ((await statSafe(path.join(dir, e.name))) || { size: 0 }).size;
    return total;
  }

  // the world goes back to the point; what it had is kept first as another
  // point, and the world it replaces goes to the trash.
  async restore(id, folder, pointId, trashFn) {
    const f = checkFolder(folder);
    const isRunning = () => this.isRunning(id);
    if (this.goingBack.has(id)) throw new UserError('El mundo está volviendo a un punto anterior. Espera a que termine.');
    this.goingBack.add(id);
    try {
      if (!(await this.read(id, f)).some((p) => p.id === pointId)) throw new UserError('Ese punto ya no está');
      const { game, saves } = await this.games(id);
      const stage = await stages.makeStage(game, saves, isRunning);
      try {
        const world = path.join(saves, f);
        const made = path.join(stage, '0');
        const had = await exists(path.join(world, 'level.dat'));
        const undo = had
          ? await this.save(id, f, { kind: 'undo', keep: pointId }).catch((e) => {
              // a world with a file that can't be read couldn't go back
              // otherwise, which is when points are needed: it goes whole to the trash
              if (e.code !== 'UNREADABLE') throw e;
              console.error('world point', f, e.message);
              return null;
            })
          : null;
        await this.extract(id, f, pointId, made);
        if (!(await exists(path.join(made, 'level.dat')))) throw new UserError('Ese punto está dañado');
        await onDisk(made);
        if (isRunning()) throw stages.closeFirst();
        const old = await stages.swap(stage, made, world, { only: !undo });
        if (old) await this.leave(old, trashFn, game, saves, f, Boolean(undo));
        return { folder: f, undo: undo ? undo.id : null };
      } finally {
        await stages.dropStage(stage);
      }
    } finally {
      this.goingBack.delete(id);
    }
  }

  // The world that was replaced: to the trash. If there is none, it goes when
  // it is kept as a point, and otherwise it stays, next to the one that came back.
  async leave(old, trashFn, game, saves, name, kept) {
    try {
      await toTrash(old, trashFn);
    } catch (e) {
      if (kept) await fsp.rm(old, { recursive: true, force: true }).catch((x) => console.error('world', x.message));
      else await stages.place(old, game, saves, name).catch((x) => console.error('world', x.message));
    }
  }

  // the point as a world of its own, next to the current one
  async openAsCopy(id, folder, pointId, label) {
    const f = checkFolder(folder);
    const { game, saves } = await this.games(id);
    const stage = await stages.makeStage(game, saves, () => this.isRunning(id));
    try {
      const made = path.join(stage, '0');
      await this.extract(id, f, pointId, made);
      const name = `${f} - ${String(label || pointId).replace(/[\\/:*?"<>|]/g, '-').slice(0, 40)}`;
      return await stages.place(made, game, saves, cutBytes(name, 240).replace(/[. ]+$/, ''));
    } finally {
      await stages.dropStage(stage);
    }
  }

  async rename(id, folder, pointId, name) {
    const f = checkFolder(folder);
    const store = await this.store(id);
    // (in its turn: a point being kept meanwhile writes the same list)
    return store.turn(async () => {
      const points = await this.read(id, f);
      const p = points.find((x) => x.id === pointId);
      if (!p) throw new UserError('Ese punto ya no está');
      p.name = String(name || '').trim().slice(0, 60);
      // a point with a name is one the person wants: it is not trimmed
      if (p.name) p.kind = 'mine';
      // (in the point itself too, in case the list is lost)
      await store.setPoint(keyOf(f), pointId, { name: p.name, kind: p.kind });
      await this.write(id, f, points);
      return p;
    });
  }

  // (to the trash as a zip with its whole world, so it can be got back)
  // When that can't be done, an error with code NO_TRASH and the point stays;
  // forever: it goes without the trash
  async remove(id, folder, pointId, trashFn, { forever = false } = {}) {
    const f = checkFolder(folder);
    if (!(await this.read(id, f)).some((p) => p.id === pointId)) throw new UserError('Ese punto ya no está');
    const store = await this.store(id);
    await store.turn(async () => {
      const file = path.join(await this.dir(id, f), `${pointId}.zip`);
      if (trashFn && !forever) {
        if (await exists(store.manifestFile(keyOf(f), pointId))) {
          let made = false;
          try {
            const m = await store.manifest(keyOf(f), pointId, { strict: true });
            // (a damaged one can't be got back: it just goes)
            if (m) made = await this.zipPoint(store, m, file).then(() => true, (e) => (e.code === 'DAMAGED' ? false : Promise.reject(e)));
            if (made) await toTrash(file, trashFn);
          } catch (e) {
            console.error('world point', pointId, e.message);
            if (made) await fsp.rm(file, { force: true }).catch(() => {});
            throw noTrash();
          }
        } else if (await exists(file)) await toTrash(file, trashFn);
      }
      await this.discard(id, f, pointId);
      await this.write(id, f, (await this.read(id, f)).filter((p) => p.id !== pointId));
      await store.clean().catch((e) => console.error('world points', f, e.message));
    });
  }

  async zipPoint(store, manifest, file) {
    const r = await store.reader({ strict: true });
    try {
      await zip.needRoom(file, manifest.files.reduce((n, x) => n + x.s, 0));
      await zip.writeZip(`${file}.part`, manifest.files.map((x) => ({ name: x.n, stream: () => Readable.from(r.read(x)) })));
      await fsp.rename(`${file}.part`, file);
    } catch (e) {
      await fsp.rm(`${file}.part`, { force: true }).catch(() => {});
      throw e;
    } finally {
      await r.close();
    }
  }

  // the game closed: a point of each world played since it started
  async afterGame(id, startedAt) {
    const { saves } = await this.games(id).catch(() => ({}));
    if (!saves) return [];
    let names = [];
    try {
      names = await fsp.readdir(saves, { withFileTypes: true });
    } catch {
      return [];
    }
    const kept = [];
    for (const ent of names) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const level = await statSafe(path.join(saves, ent.name, 'level.dat'));
      if (!level || level.mtimeMs < startedAt) continue;
      try {
        const p = await this.save(id, ent.name, { kind: 'auto' });
        if (p) kept.push(ent.name);
      } catch (e) {
        console.error('world point', ent.name, e.message);
      }
    }
    return kept;
  }

  // a deleted profile takes its points with it (to the trash)
  async clear(id, trashFn) {
    const base = await this.base(id);
    await (await this.store(id)).turn(async () => {
      if (!(await exists(base))) return;
      if (trashFn) await trashFn(base);
      else await fsp.rm(base, { recursive: true, force: true });
    });
  }
}

module.exports = { WorldPoints, KEEP_AUTO, AUTO_MAX_BYTES, keyOf };
