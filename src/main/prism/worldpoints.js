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
//   <data>/havihub-worlds/<instance id>/<world folder>/<point id>.zip
// Each zip holds the world under "world/".
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zip = require('../util/zip');
const { readJson, writeFileAtomic, statSafe, dirSize, uniqueDirName, exists } = require('../util/fsx');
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
  async read(id, folder) {
    const data = await readJson(path.join(await this.dir(id, folder), 'points.json'), null);
    return data && Array.isArray(data.points) ? data.points.filter((p) => p && ID_RE.test(p.id)) : [];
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
  async save(id, folder, { kind = 'mine', name = '' } = {}) {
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
      const dir = await this.dir(id, f);
      await fsp.mkdir(dir, { recursive: true });
      const now = new Date();
      const pid = `${stampOf(now)}-${crypto.randomBytes(3).toString('hex')}`;
      const file = path.join(dir, `${pid}.zip`);
      await zip.writeZip(`${file}.part`, items);
      await fsp.rename(`${file}.part`, file);
      const st = await statSafe(file);
      const point = { id: pid, at: now.getTime(), kind: ['auto', 'mine', 'undo'].includes(kind) ? kind : 'mine', name: String(name || '').trim().slice(0, 60), size: st ? st.size : 0, levelAt: level.mtimeMs };
      points.push(point);
      // only the last few of the ones kept by themselves (and "before going back")
      const autos = points.filter((p) => p.kind !== 'mine').sort((a, b) => b.at - a.at);
      const drop = new Set(autos.slice(KEEP_AUTO).map((p) => p.id));
      for (const d of drop) await fsp.rm(path.join(dir, `${d}.zip`), { force: true });
      await this.write(id, f, points.filter((p) => !drop.has(p.id)));
      return point;
    } finally {
      this.busy.delete(key);
    }
  }

  async zipOf(id, folder, pointId) {
    if (!ID_RE.test(String(pointId || ''))) throw new UserError('Ese punto ya no está');
    const file = path.join(await this.dir(id, folder), `${pointId}.zip`);
    if (!(await exists(file))) throw new UserError('Ese punto ya no está');
    return file;
  }

  // the world goes back to the point; what it had is kept first as another
  // point, and the world it replaces goes to the trash
  async restore(id, folder, pointId, trashFn) {
    const f = checkFolder(folder);
    const file = await this.zipOf(id, f, pointId);
    const { saves } = await this.games(id);
    const world = path.join(saves, f);
    const had = await exists(path.join(world, 'level.dat'));
    const undo = had ? await this.save(id, f, { kind: 'undo' }) : null;
    const tmp = path.join(saves, `.havihub-restore-${crypto.randomBytes(4).toString('hex')}`);
    try {
      const n = await zip.extractPrefix(file, PREFIX, tmp);
      if (!n || !(await exists(path.join(tmp, 'level.dat')))) throw new UserError('Ese punto está dañado');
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
    const file = await this.zipOf(id, f, pointId);
    const { saves } = await this.games(id);
    await fsp.mkdir(saves, { recursive: true });
    const dest = await uniqueDirName(saves, `${f} - ${String(label || pointId).replace(/[\\/:*?"<>|]/g, '-').slice(0, 40)}`);
    const n = await zip.extractPrefix(file, PREFIX, path.join(saves, dest));
    if (!n) throw new UserError('Ese punto está dañado');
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

  async remove(id, folder, pointId, trashFn) {
    const f = checkFolder(folder);
    const file = await this.zipOf(id, f, pointId);
    if (trashFn) await trashFn(file);
    else await fsp.rm(file, { force: true });
    await this.write(id, f, (await this.read(id, f)).filter((p) => p.id !== pointId));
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
    if (!(await exists(base))) return;
    if (trashFn) await trashFn(base);
    else await fsp.rm(base, { recursive: true, force: true });
  }
}

module.exports = { WorldPoints, KEEP_AUTO, AUTO_MAX_BYTES };
