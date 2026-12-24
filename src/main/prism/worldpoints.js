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
const { WorldStore } = require('./worldstore');
const { readJson, writeFileAtomic, statSafe, listDir, dirSize, uniqueDirName, exists } = require('../util/fsx');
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
const keyOf = (folder) => encodeURIComponent(folder).replace(/\./g, '%2E');
const stampOf = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

class WorldPoints {
  // root(): the engine's data folder (where the points are kept)
  constructor(instances, root) {
    this.instances = instances;
    this.root = root;
    this.busy = new Set(); // "<instance>/<world>" being saved or restored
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
    const dir = await this.dir(id, folder);
    const data = await readJson(path.join(dir, 'points.json'), null);
    const points = data && Array.isArray(data.points) ? data.points.filter((p) => p && ID_RE.test(p.id)) : [];
    const there = new Set();
    for (const e of await listDir(dir)) {
      const m = /^(.+)\.(world|zip)$/.exec(e.name);
      if (m && e.isFile() && ID_RE.test(m[1])) there.add(m[1]);
    }
    const out = points.filter((p) => there.delete(p.id));
    for (const pid of there) {
      const m = await (await this.store(id)).manifest(keyOf(folder), pid);
      const st = m ? null : await statSafe(path.join(dir, `${pid}.zip`));
      if (m && m.point) out.push({ kind: 'mine', name: '', size: 0, ...m.point, id: pid });
      else if (st) out.push({ id: pid, at: st.mtimeMs, kind: 'mine', name: '', size: st.size });
    }
    return out;
  }
  async write(id, folder, points) {
    await writeFileAtomic(path.join(await this.dir(id, folder), 'points.json'), JSON.stringify({ points }, null, 1));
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
      let folder;
      try {
        folder = decodeURIComponent(k);
      } catch {
        continue;
      }
      const pts = await this.read(id, folder).catch(() => []);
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
      const points = await this.read(id, f);
      if (kind === 'auto') {
        // nothing new since the last point
        const last = points.reduce((m, p) => (!m || p.at > m.at ? p : m), null);
        if (last && last.levelAt && last.levelAt >= level.mtimeMs) return null;
        if ((await dirSize(world)) > AUTO_MAX_BYTES) return null;
      }
      const items = await zip.collectFiles(world, PREFIX, (rel) => rel === 'session.lock' || rel.endsWith('/session.lock'), game);
      if (!items.some((it) => !it.dir)) throw new UserError('Ese mundo no existe');
      const store = await this.store(id);
      return await store.turn(async () => {
        const worldKey = keyOf(f);
        const now = new Date();
        const pid = `${stampOf(now)}-${crypto.randomBytes(3).toString('hex')}`;
        const point = { id: pid, at: now.getTime(), kind: ['auto', 'mine', 'undo'].includes(kind) ? kind : 'mine', name: String(name || '').trim().slice(0, 60), size: 0, levelAt: level.mtimeMs };
        const newest = points.reduce((m, p) => (!m || p.at > m.at ? p : m), null);
        point.size = await store.add(worldKey, pid, point, items, newest && (await store.manifest(worldKey, newest.id)));
        points.push(point);
        // only the last few of the ones kept by themselves (and "before going back")
        const autos = points.filter((p) => p.kind !== 'mine').sort((a, b) => b.at - a.at);
        const drop = new Set(autos.slice(KEEP_AUTO).map((p) => p.id).filter((x) => x !== keep));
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
        await fsp.rm(tmp, { recursive: true, force: true });
        const n = await zip.extractPrefix(file, PREFIX, tmp);
        const items = await zip.collectFiles(tmp, PREFIX);
        const inZip = (await zip.listEntries(file)).filter((x) => !x.endsWith('/'));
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
  // point, and the world it replaces goes to the trash
  async restore(id, folder, pointId, trashFn) {
    const f = checkFolder(folder);
    if (!(await this.read(id, f)).some((p) => p.id === pointId)) throw new UserError('Ese punto ya no está');
    const { saves } = await this.games(id);
    const world = path.join(saves, f);
    const had = await exists(path.join(world, 'level.dat'));
    const undo = had ? await this.save(id, f, { kind: 'undo', keep: pointId }) : null;
    const tmp = path.join(saves, `.havihub-restore-${crypto.randomBytes(4).toString('hex')}`);
    try {
      await this.extract(id, f, pointId, tmp);
      if (!(await exists(path.join(tmp, 'level.dat')))) throw new UserError('Ese punto está dañado');
      if (await exists(world)) {
        if (trashFn) await trashFn(world);
        else await fsp.rm(world, { recursive: true, force: true });
      }
      await fsp.rename(tmp, world);
    } catch (e) {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    return { folder: f, undo: undo ? undo.id : null };
  }

  // the point as a world of its own, next to the current one
  async openAsCopy(id, folder, pointId, label) {
    const f = checkFolder(folder);
    const { saves } = await this.games(id);
    await fsp.mkdir(saves, { recursive: true });
    const dest = await uniqueDirName(saves, `${f} - ${String(label || pointId).replace(/[\\/:*?"<>|]/g, '-').slice(0, 40)}`);
    try {
      await this.extract(id, f, pointId, path.join(saves, dest));
    } catch (e) {
      await fsp.rm(path.join(saves, dest), { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    return dest;
  }

  async rename(id, folder, pointId, name) {
    const f = checkFolder(folder);
    const points = await this.read(id, f);
    const p = points.find((x) => x.id === pointId);
    if (!p) throw new UserError('Ese punto ya no está');
    p.name = String(name || '').trim().slice(0, 60);
    // a point with a name is one the person wants: it is not trimmed
    if (p.name) p.kind = 'mine';
    await this.write(id, f, points);
    return p;
  }

  // (to the trash as a zip with its whole world, so it can be got back)
  async remove(id, folder, pointId, trashFn) {
    const f = checkFolder(folder);
    if (!(await this.read(id, f)).some((p) => p.id === pointId)) throw new UserError('Ese punto ya no está');
    const store = await this.store(id);
    await store.turn(async () => {
      const file = path.join(await this.dir(id, f), `${pointId}.zip`);
      if (trashFn) {
        const m = (await exists(file)) ? null : await store.manifest(keyOf(f), pointId);
        // (a damaged one can't be got back: it just goes)
        if (m) await this.zipPoint(store, m, file).catch((e) => console.error('world point', pointId, e.message));
        if (await exists(file)) await trashFn(file);
      }
      await this.discard(id, f, pointId);
      await this.write(id, f, (await this.read(id, f)).filter((p) => p.id !== pointId));
      await store.clean().catch((e) => console.error('world points', f, e.message));
    });
  }

  async zipPoint(store, manifest, file) {
    const r = await store.reader();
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

module.exports = { WorldPoints, KEEP_AUTO, AUTO_MAX_BYTES };
