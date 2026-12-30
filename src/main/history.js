// A profile's history: what its mods, packs and settings were at each point,
// so it can go back to how it was when it worked ("Historial" tab). A point is
// kept before each game, before a modpack update and before Havi Hub tries
// things in it (app/lab.js), and whenever the person asks.
//
// What is kept: the files of mods/ (with their .index), resourcepacks/,
// shaderpacks/, config/, defaultconfigs/, kubejs/, scripts/, global_packs/ and
// the game's options files. Not the worlds (they have their own copies),
// logs, screenshots or the server list.
//
// <data>/havihub-history/
//   <profile>/<point>.json   { id, at, reason, label, files: { "mods/x.jar": [sha1, size] } }
//   objects/ab/<sha1>        each file once, whichever points have it
// A file the shared store has (contentStore.js) is a hard link to the store's
// copy, which no game can change; any other is a copy of its own. The game
// folder is the game's to change, links included: files are read only
// through gamefs (no link followed), and each one is checked by its SHA-1
// before it goes back.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('./util/gamefs');
const { writeJson, writeFileAtomic, isMissing } = require('./util/fsx');
const { UserError } = require('../shared/usertext');
const store = require('./contentStore');

const ROOTS = ['mods', 'resourcepacks', 'shaderpacks', 'config', 'defaultconfigs', 'kubejs', 'scripts', 'global_packs'];
const FILES = ['options.txt', 'optionsof.txt', 'optionsshaders.txt'];
// the folders whose files are content (counted as mods, packs…)
const CONTENT = new Set(['mods', 'resourcepacks', 'shaderpacks']);
// not kept: what tools leave behind, and what is too big to be a setting
const SKIP_NAME = /(^\.(?!index$)|\.(tmp|part|bak|log|lck)$|^\.?DS_Store$|^Thumbs\.db$)/i;
const MAX_SETTING_FILE = 32 * 1024 * 1024;
// (a mod can make a file of any size that takes no room, and reading it would never end)
const MAX_CONTENT_FILE = 2 * 1024 * 1024 * 1024;
const MAX_FILES = 20000;
const KEEP_POINTS = 40;
const ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
const SHA1 = /^[0-9a-f]{40}$/;

const REASONS = ['launch', 'manual', 'pack-update', 'update', 'restore', 'lab', 'version'];

function newId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

function hashStream(stream) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    stream.on('data', (d) => h.update(d));
    stream.on('error', reject);
    stream.on('end', () => resolve(h.digest('hex')));
  });
}

class History {
  // dataDir(): the data folder; locate(id): { root, gameDir }
  constructor({ dataDir, locate, isRunning }) {
    this.dataDir = dataDir;
    this.locate = locate;
    this.isRunning = isRunning || (() => false);
    this.hashes = new Map(); // "file|size|mtime|ctime|ino" → sha1
    this.queue = Promise.resolve();
  }

  base() {
    const d = this.dataDir();
    if (!d) throw new Error('no data folder');
    return path.join(d, 'havihub-history');
  }

  profileDir(id) {
    if (!id || /[\\/]/.test(id) || id === '.' || id === '..') throw new Error('bad profile');
    return path.join(this.base(), 'profiles', id);
  }

  objectPath(sha1) {
    return path.join(this.base(), 'objects', sha1.slice(0, 2), sha1);
  }

  // one change at a time (two games starting together, a restore meanwhile)
  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  // ------------------------------------------------------------ reading a profile
  // Every kept file of the game folder: [{ rel, abs, st }]
  async walk(gameDir) {
    const out = [];
    const visit = async (dir, rel, depth) => {
      if (out.length >= MAX_FILES || depth > 12) return;
      for (const e of await gamefs.readdir(gameDir, dir)) {
        if (SKIP_NAME.test(e.name)) continue;
        const abs = path.join(dir, e.name);
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await visit(abs, r, depth + 1);
        else if (e.isFile()) {
          const st = await gamefs.stat(gameDir, abs);
          if (!st) continue;
          if (st.size > (CONTENT.has(r.split('/')[0]) ? MAX_CONTENT_FILE : MAX_SETTING_FILE)) continue;
          out.push({ rel: r, abs, st });
          if (out.length >= MAX_FILES) return;
        }
      }
    };
    for (const r of ROOTS) await visit(path.join(gameDir, r), r, 0);
    for (const f of FILES) {
      const abs = path.join(gameDir, f);
      const st = await gamefs.stat(gameDir, abs);
      if (st) out.push({ rel: f, abs, st });
    }
    return out;
  }

  // a file's SHA-1, read through gamefs (the same file that was looked at)
  async hashOf(gameDir, f) {
    const key = `${f.abs}|${f.st.size}|${f.st.mtimeMs}|${f.st.ctimeMs}|${f.st.ino}`;
    if (this.hashes.has(key)) return this.hashes.get(key);
    const o = await gamefs.openRead(gameDir, f.abs);
    if (!o) return null;
    try {
      const sha1 = await hashStream(o.fh.createReadStream({ autoClose: false }));
      if (this.hashes.size > 200000) this.hashes.clear();
      this.hashes.set(key, sha1);
      return sha1;
    } finally {
      await o.fh.close().catch(() => {});
    }
  }

  // The profile as it is: { "rel": [sha1, size] }
  // (unread: gets the ones that couldn't be read)
  async current(gameDir, unread = []) {
    const files = {};
    for (const f of await this.walk(gameDir)) {
      const sha1 = await this.hashOf(gameDir, f).catch(() => null);
      if (sha1) files[f.rel] = [sha1, f.st.size];
      else unread.push(f.rel);
    }
    return files;
  }

  // ------------------------------------------------------------ keeping a file
  // the file in objects/, once: the store's own copy linked, or a copy made
  // from the opened file (never through a link), checked by its SHA-1
  async keep(gameDir, abs, sha1, size) {
    const obj = this.objectPath(sha1);
    const had = await fsp.lstat(obj).catch(() => null);
    // (one cut short when the computer was turned off is made again)
    if (had && (size === undefined || had.size === size)) return true;
    if (had) await fsp.rm(obj, { force: true });
    await fsp.mkdir(path.dirname(obj), { recursive: true });
    const fromStore = await store.verifiedCopy(sha1).catch(() => null);
    if (fromStore) {
      try {
        await fsp.link(fromStore, obj);
        return true;
      } catch (e) {
        if (e && e.code === 'EEXIST') return true;
        // another disk, or no hard links here: a copy
      }
    }
    const o = await gamefs.openRead(gameDir, abs);
    if (!o) return false;
    const tmp = `${obj}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      const h = crypto.createHash('sha1');
      await new Promise((resolve, reject) => {
        const rs = o.fh.createReadStream({ autoClose: false });
        const ws = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o444 });
        rs.on('data', (d) => h.update(d));
        rs.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        rs.pipe(ws);
      });
      if (h.digest('hex') !== sha1) throw new Error('changed while kept');
      await fsp.rename(tmp, obj);
      return true;
    } catch {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      return false;
    } finally {
      await o.fh.close().catch(() => {});
    }
  }

  // ------------------------------------------------------------ points
  async points(id) {
    const dir = this.profileDir(id);
    const names = (await fsp.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json') && ID.test(f.slice(0, -5)));
    const out = [];
    for (const f of names) {
      try {
        const p = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
        if (p && ID.test(p.id) && p.files && typeof p.files === 'object') out.push(p);
      } catch {
        /* a broken one is skipped */
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }

  async point(id, pointId) {
    if (!ID.test(String(pointId || ''))) return null;
    try {
      const p = JSON.parse(await fsp.readFile(path.join(this.profileDir(id), `${pointId}.json`), 'utf8'));
      return p && p.files ? p : null;
    } catch {
      return null;
    }
  }

  // A new point (none when nothing changed since the last one, unless
  // `force`): the point, or the last one when nothing changed
  snapshot(id, opts) {
    return this.serial(() => this.snapshotNow(id, opts));
  }

  // the same, for who has the turn already (serial)
  async snapshotNow(id, { reason = 'manual', label = '', force = false } = {}) {
    const inst = await this.locate(id);
    // what the point can't keep (the disk is full, a file is locked): noted in
    // it, or going back would take the profile's own files for new ones
    const unkept = [];
    const files = await this.current(inst.gameDir, unkept);
    const game = await readGame(inst.root);
    const list = await this.points(id);
    const last = list[list.length - 1];
    if (last && !force && same(last.files, files) && sameGame(last.game, game)) return { point: last, created: false };
    const kept = {};
    for (const [rel, [sha1, size]] of Object.entries(files)) {
      if (await this.keep(inst.gameDir, path.join(inst.gameDir, ...rel.split('/')), sha1, size).catch(() => false)) kept[rel] = [sha1, size];
      else unkept.push(rel);
    }
    // (always after the last one, also when the clock went back)
    const at = Math.max(Date.now(), last ? last.at + 1 : 0);
    const p = { version: 1, id: newId(new Date(at)), at, reason: REASONS.includes(reason) ? reason : 'manual', label: String(label || '').slice(0, 80), files: kept };
    if (game) p.game = game;
    if (unkept.length) p.unkept = unkept;
    await writeFileAtomic(path.join(this.profileDir(id), `${p.id}.json`), JSON.stringify(p), { durable: true });
    await this.trim(id, p.id).catch(() => {});
    return { point: p, created: true };
  }

  // the oldest automatic points beyond KEEP_POINTS go; the named ones stay,
  // and don't count (keep: the one just made, never)
  async trim(id, keep) {
    const list = (await this.points(id)).filter((p) => !p.label);
    let extra = list.length - KEEP_POINTS;
    for (const p of list) {
      if (extra <= 0) break;
      if (p.id === keep) continue;
      await fsp.rm(path.join(this.profileDir(id), `${p.id}.json`), { force: true });
      extra--;
    }
  }

  async remove(id, pointId) {
    if (!ID.test(String(pointId || ''))) return false;
    await fsp.rm(path.join(this.profileDir(id), `${pointId}.json`), { force: true });
    return true;
  }

  async rename(id, pointId, label) {
    return this.serial(async () => {
      const p = await this.point(id, pointId);
      if (!p) return false;
      p.label = String(label || '').slice(0, 80);
      await writeFileAtomic(path.join(this.profileDir(id), `${p.id}.json`), JSON.stringify(p), { durable: true });
      return true;
    });
  }

  // Every point, newest first, each with what changed from the one before
  async list(id) {
    const list = await this.points(id);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const before = i > 0 ? list[i - 1].files : null;
      out.push({ id: p.id, at: p.at, reason: p.reason, label: p.label || '', counts: counts(p.files), changes: before ? diff(before, p.files, 30) : null });
    }
    return out.reverse();
  }

  // What going back to a point changes in the profile as it is now
  async preview(id, pointId) {
    const p = await this.point(id, pointId);
    if (!p) return null;
    const inst = await this.locate(id);
    const now = await this.current(inst.gameDir);
    for (const rel of Object.keys(now)) if (!p.files[rel] && wasThere(p, rel)) delete now[rel];
    return diff(now, p.files, 200);
  }

  // The profile goes back to a point. What it is now is kept first (a point
  // "Antes de volver"), so going back can be undone too. { restored, missing, kept }
  async restore(id, pointId) {
    const closed = () => {
      if (this.isRunning(id)) throw new UserError('Cierra el juego antes de volver a un punto.');
    };
    closed();
    // (kept and changed in one turn: nothing else comes in between)
    return this.serial(async () => {
      const target = await this.point(id, pointId);
      if (!target) throw new Error('no such point');
      const { point: before } = await this.snapshotNow(id, { reason: 'restore', force: false });
      closed();
      const inst = await this.locate(id);
      const game = inst.gameDir;
      const now = await this.walk(game);
      const nowMap = new Map(now.map((f) => [f.rel, f]));
      let restored = 0;
      const missing = [];
      // what the point just made really has of a file, as it is now: only that
      // may go or be replaced (one that couldn't be kept stays as it is)
      const kept = [];
      const safe = async (f) => Boolean(before.files[f.rel]) && (await this.hashOf(game, f).catch(() => null)) === before.files[f.rel][0];
      for (const f of now) {
        if (target.files[f.rel]) continue;
        if (wasThere(target, f.rel) || !(await safe(f))) {
          kept.push(f.rel);
          continue;
        }
        await fsp.rm(f.abs, { force: true }).catch(() => {});
        restored++;
      }
      for (const [rel, [sha1]] of Object.entries(target.files)) {
        if (!SHA1.test(sha1) || rel.split('/').some((x) => x === '..' || x === '' || x === '.')) continue;
        const cur = nowMap.get(rel);
        if (cur && (await this.hashOf(game, cur).catch(() => null)) === sha1) continue;
        // (one that is there and wasn't seen, in a folder that can't be listed, say)
        const unseen = !cur && (await fsp.lstat(path.join(game, ...rel.split('/'))).then((st) => st.isFile(), (e) => !isMissing(e)));
        if (unseen || (cur && !(await safe(cur)))) {
          kept.push(rel);
          continue;
        }
        const ok = await this.put(game, rel, sha1).catch(() => false);
        if (ok) restored++;
        else missing.push(rel);
      }
      // the Minecraft and loader it had (a point made after moving it to another version)
      if (target.game && !sameGame(target.game, await readGame(inst.root))) {
        if (await writeGame(inst.root, target.game).catch(() => false)) restored++;
      }
      return { restored, missing, kept };
    });
  }

  // one file of a point back in the game folder: checked, then put in place
  // with a rename (never written through a link)
  async put(gameDir, rel, sha1) {
    const obj = this.objectPath(sha1);
    const st = await fsp.lstat(obj).catch(() => null);
    if (!st || !st.isFile()) return false;
    if ((await store.hashFile(obj).catch(() => null)) !== sha1) return false;
    const dest = path.join(gameDir, ...rel.split('/'));
    const dir = path.dirname(dest);
    if (!gamefs.inside(path.resolve(dir), path.resolve(gameDir))) return false;
    await fsp.mkdir(dir, { recursive: true });
    if (!(await gamefs.safeDir(gameDir, dir))) return false;
    const old = await fsp.lstat(dest).catch(() => null);
    if (old && old.isDirectory()) return false;
    const tmp = path.join(dir, `.${path.basename(dest)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    // a content file the store has: the store's copy (as installing it does);
    // anything else: a copy of its own, which the game may change
    const shared = CONTENT.has(rel.split('/')[0]) && st.nlink > 1 && !store.tooLong(dest) && (await store.verifiedCopy(sha1).catch(() => null));
    try {
      if (shared) await fsp.link(shared, tmp);
      else {
        await fsp.copyFile(obj, tmp, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
        await fsp.chmod(tmp, 0o644).catch(() => {});
      }
      await gamefs.renameOver(tmp, dest);
      await fsp.rm(tmp, { force: true }); // (two names of one file: the rename does nothing)
      return true;
    } catch {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      return false;
    }
  }

  // ------------------------------------------------------------ cleaning up
  // The objects no point has any more (every profile's points). If anything
  // can't be read, nothing goes: some point may have it.
  async gc() {
    const names = (dir) => fsp.readdir(dir).catch((e) => (isMissing(e) ? [] : Promise.reject(e)));
    return this.serial(async () => {
      const used = new Set();
      const profiles = path.join(this.base(), 'profiles');
      for (const id of await names(profiles)) {
        for (const f of await names(path.join(profiles, id))) {
          if (!f.endsWith('.json') || !ID.test(f.slice(0, -5))) continue;
          const text = await fsp.readFile(path.join(profiles, id, f), 'utf8').catch((e) => (isMissing(e) ? '' : Promise.reject(e)));
          let p = null;
          try {
            p = JSON.parse(text);
          } catch {
            /* a broken one can't be gone back to: it keeps nothing */
          }
          if (p && p.files && typeof p.files === 'object') for (const e of Object.values(p.files)) if (Array.isArray(e)) used.add(e[0]);
        }
      }
      let removed = 0;
      let freed = 0;
      const objects = path.join(this.base(), 'objects');
      for (const d of await names(objects)) {
        for (const f of await names(path.join(objects, d))) {
          if (used.has(f)) continue;
          const p = path.join(objects, d, f);
          const st = await fsp.lstat(p).catch(() => null);
          // (a copy being made right now is left alone)
          if (!st || (f.endsWith('.tmp') && Date.now() - st.mtimeMs < 3600000)) continue;
          // (Windows doesn't delete a read-only file; a link to the store
          // shares its file, which stays as it is)
          if (process.platform === 'win32' && st.nlink <= 1) await fsp.chmod(p, 0o644).catch(() => {});
          await fsp.rm(p, { force: true }).catch(() => {});
          removed++;
          // a link to the store frees nothing by itself
          if (st.nlink <= 1) freed += st.size;
        }
      }
      return { removed, freed };
    });
  }

  // all of a profile's history (a deleted profile, or the person asks)
  async clear(id) {
    await this.serial(() => fsp.rm(this.profileDir(id), { recursive: true, force: true }));
    // (the history is gone already: what is left over goes the next time)
    return this.gc().catch((e) => console.error('history', e.message));
  }

  // the disk the history uses (its own copies; links to the store count none)
  async size() {
    let bytes = 0;
    let files = 0;
    const objects = path.join(this.base(), 'objects');
    for (const d of await fsp.readdir(objects).catch(() => [])) {
      for (const f of await fsp.readdir(path.join(objects, d)).catch(() => [])) {
        const st = await fsp.lstat(path.join(objects, d, f)).catch(() => null);
        if (!st) continue;
        files++;
        if (st.nlink <= 1) bytes += st.size;
      }
    }
    return { bytes, files };
  }
}

// The profile's game: Minecraft and its loader, from the engine's
// mmc-pack.json (its components: what a version change touches)
const GAME_UID = /^(net\.minecraft|net\.fabricmc\.fabric-loader|org\.quiltmc\.quilt-loader|net\.minecraftforge|net\.neoforged|com\.mumfrey\.liteloader|net\.legacyfabric\.fabric-loader|net\.ornithemc\.ornithe-loader)$/;
async function readGame(root) {
  if (!root) return null;
  try {
    const st = await fsp.lstat(path.join(root, 'mmc-pack.json'));
    if (!st.isFile() || st.size > 256 * 1024) return null;
    const pack = JSON.parse(await fsp.readFile(path.join(root, 'mmc-pack.json'), 'utf8'));
    const comps = (Array.isArray(pack.components) ? pack.components : []).filter((c) => c && GAME_UID.test(String(c.uid || '')) && typeof c.version === 'string');
    return comps.length ? { components: comps.map((c) => ({ uid: c.uid, version: c.version })) } : null;
  } catch {
    return null;
  }
}
function sameGame(a, b) {
  const key = (g) => (g && Array.isArray(g.components) ? g.components.map((c) => `${c.uid}@${c.version}`).sort().join('|') : '');
  // a point from before points knew the game: the same as any
  return !a || !b || key(a) === key(b);
}
// back to the point's Minecraft and loader: the other components (the ones
// the engine works out from these) go, and the engine finds them again
async function writeGame(root, game) {
  const comps = (game && Array.isArray(game.components) ? game.components : []).filter((c) => c && GAME_UID.test(String(c.uid || '')) && typeof c.version === 'string' && c.version.length < 64);
  if (!comps.some((c) => c.uid === 'net.minecraft')) return false;
  const file = path.join(root, 'mmc-pack.json');
  const st = await fsp.lstat(file).catch(() => null);
  if (st && !st.isFile()) return false;
  const pack = st ? JSON.parse(await fsp.readFile(file, 'utf8')) : { formatVersion: 1, components: [] };
  const others = (Array.isArray(pack.components) ? pack.components : []).filter((c) => c && !GAME_UID.test(String(c.uid || '')) && !c.dependencyOnly);
  pack.components = [...comps.map((c) => ({ uid: c.uid, version: c.version, ...(c.uid === 'net.minecraft' ? { important: true } : {}) })), ...others];
  pack.formatVersion = 1;
  await writeJson(file, pack, 4, { durable: true });
  return true;
}

function same(a, b) {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!b[k] || b[k][0] !== a[k][0]) return false;
  return true;
}

// what each folder has: { mods, resourcepacks, shaderpacks, settings }
function counts(files) {
  const c = { mods: 0, resourcepacks: 0, shaderpacks: 0, settings: 0 };
  for (const rel of Object.keys(files)) {
    const top = rel.split('/')[0];
    if (CONTENT.has(top)) {
      if (rel.split('/').length === 2 && /\.(jar|zip|litemod)(\.disabled)?$/i.test(rel)) c[top]++;
    } else c.settings++;
  }
  return c;
}

// The profile had this file at that point, which couldn't keep it (turned on
// or off since, it is the same one)
function wasThere(point, rel) {
  const base = rel.replace(/\.disabled$/i, '');
  return Array.isArray(point.unkept) && (point.unkept.includes(base) || point.unkept.includes(`${base}.disabled`));
}

// From `a` to `b`: the content files added, removed and changed (by name,
// a mod turned off and on included), and how many settings files changed
function diff(a, b, limit = 50) {
  const out = { added: [], removed: [], changed: [], disabled: [], enabled: [], settings: 0, more: 0 };
  const push = (list, x) => {
    if (list.length < limit) list.push(x);
    else out.more++;
  };
  const isContent = (rel) => CONTENT.has(rel.split('/')[0]) && rel.split('/').length === 2;
  const off = (rel) => rel.toLowerCase().endsWith('.disabled');
  const base = (rel) => (off(rel) ? rel.slice(0, -'.disabled'.length) : rel);
  const aBase = new Map(Object.keys(a).filter(isContent).map((r) => [base(r), r]));
  const bBase = new Map(Object.keys(b).filter(isContent).map((r) => [base(r), r]));
  for (const [k, rb] of bBase) {
    const ra = aBase.get(k);
    if (!ra) push(out.added, k);
    else if (a[ra][0] !== b[rb][0]) push(out.changed, k);
    else if (off(ra) && !off(rb)) push(out.enabled, k);
    else if (!off(ra) && off(rb)) push(out.disabled, k);
  }
  for (const k of aBase.keys()) if (!bBase.has(k)) push(out.removed, k);
  for (const rel of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (isContent(rel) || rel.split('/')[1] === '.index') continue;
    if (!a[rel] || !b[rel] || a[rel][0] !== b[rel][0]) out.settings++;
  }
  return out;
}

module.exports = { History, diff, counts, same, ROOTS, FILES, REASONS };
