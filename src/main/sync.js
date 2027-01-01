// Profiles kept in sync between launchers: Havi Hub (and Prism Launcher when
// its profiles are shared), CurseForge and the Modrinth App. The profiles of a
// group keep their own launcher settings, but their game folders (mods,
// worlds, configs, screenshots…) become links (Windows junctions) to one
// shared folder inside Havi Hub's data folder.
//
// Nothing is ever deleted: when two profiles are joined, the main one's mods
// and settings win and anything that does not fit goes to a backup folder
// inside the shared one. Leaving the sync gives each profile a full copy.
const path = require('node:path');
const fsp = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { Instances } = require('./prism/instances');
const groups = require('./prism/groups');
const { exists, uniqueDirName, safeName, dirSize, onDisk } = require('./util/fsx');
const { needRoom } = require('./util/zip');
const { sysExe } = require('./util/winsys');
const { fileUrl } = require('./urls');
const cfImport = require('./importers/curseforge');
const mrImport = require('./importers/modrinth');
const { UserError, tr, textOf } = require('../shared/usertext');

const LAUNCHERS = { havi: 'Havi Hub', curseforge: 'CurseForge', modrinth: 'Modrinth App' };
// files a launcher keeps in the game folder itself: they stay at the root of
// the shared folder (one per launcher)
const META_FILES = new Set(['minecraftinstance.json', 'profile.json']);
// the pack itself: the main profile's copy wins
const PACK = new Set(['mods', 'config', 'defaultconfigs', 'kubejs', 'scripts', 'global_packs', 'options.txt', 'optionsof.txt', 'optionsshaders.txt', 'servers.dat', 'servers.dat_old']);
// the player's things: everything is kept (same names are renamed / backed up)
const UNION = new Set(['saves', 'screenshots', 'resourcepacks', 'shaderpacks', 'schematics', 'journeymap', 'xaero', 'XaeroWaypoints', 'XaeroWorldMap', 'replay_recordings', 'backups']);
// leftovers that are not worth merging
const DROP = new Set(['logs', 'crash-reports', '.fabric', '.cache', 'natives', 'debug']);

const norm = (p) => {
  let s = path.resolve(String(p || '').replace(/^\\\\\?\\/, ''));
  if (process.platform === 'win32') s = s.toLowerCase();
  return s.replace(/[\\/]+$/, '');
};
const samePath = (a, b) => Boolean(a && b) && norm(a) === norm(b);
const nameKey = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9áéíóúñü]+/g, ' ')
    .trim();

async function lstat(p) {
  try {
    return await fsp.lstat(p);
  } catch {
    return null;
  }
}

async function linkTarget(p) {
  const st = await lstat(p);
  if (!st || !st.isSymbolicLink()) return null;
  try {
    return path.resolve(path.dirname(p), await fsp.readlink(p));
  } catch {
    return null;
  }
}

// removes a link (Windows junction or symlink), never what it points to
async function removeLink(p) {
  try {
    await fsp.unlink(p);
  } catch (e) {
    if (process.platform !== 'win32') throw e;
    await fsp.rmdir(p);
  }
}

async function makeLink(target, at) {
  await fsp.mkdir(path.dirname(at), { recursive: true });
  await fsp.symlink(target, at, process.platform === 'win32' ? 'junction' : 'dir');
}

// rename, or copy + remove when the folders are on different drives
async function move(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  try {
    await fsp.rename(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    // (whole beside it first: what is at `to` is never half a folder)
    const tmp = `${to}.havihub-copy`;
    await fsp.rm(tmp, { recursive: true, force: true });
    try {
      await fsp.cp(from, tmp, { recursive: true, verbatimSymlinks: true });
      await onDisk(tmp);
      await fsp.rename(tmp, to);
    } catch (err) {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
    // (nor is what stays at `from`: it leaves its place in one step, which
    // Windows refuses while a file in it is open, and only then is it deleted)
    const old = await freeName(`${from}.havihub-old`);
    try {
      await fsp.rename(from, old);
    } catch (err) {
      await fsp.rm(to, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
    await fsp.rm(old, { recursive: true, force: true }).catch((err) => console.error('sync', err.message));
  }
}

// what a move() that was cut left: a copy not whole yet, or an original whose
// copy is whole already
async function sweep(...places) {
  for (const p of places) for (const end of ['.havihub-copy', '.havihub-old']) await fsp.rm(`${p}${end}`, { recursive: true, force: true }).catch((e) => console.error('sync', e.message));
}

// what move() had begun to delete: it is whole in its new place already
const MOVED = /\.havihub-old(?: \(\d+\))?$/;

async function freeName(p) {
  if (!(await lstat(p))) return p;
  const ext = path.extname(p);
  const base = ext && ext.length < 8 ? p.slice(0, -ext.length) : p;
  for (let i = 2; ; i++) {
    const c = ext && ext.length < 8 ? `${base} (${i})${ext}` : `${p} (${i})`;
    if (!(await lstat(c))) return c;
  }
}

// removes the folders left empty after a merge (never anything with files)
async function pruneEmpty(dir) {
  const st = await lstat(dir);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return false;
  let empty = true;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && !e.isSymbolicLink()) {
      if (!(await pruneEmpty(p))) empty = false;
    } else empty = false;
  }
  if (empty) await fsp.rmdir(dir).catch(() => (empty = false));
  return empty;
}

// byte for byte the same (big files are not compared: they count as different)
async function sameFile(a, b) {
  const [x, y] = await Promise.all([lstat(a), lstat(b)]);
  if (!x || !y || !x.isFile() || !y.isFile() || x.size !== y.size || x.size > 256 * 1024 * 1024) return false;
  const [da, db] = await Promise.all([fsp.readFile(a), fsp.readFile(b)]);
  return da.equals(db);
}

// Linux: the same, by the processes' names (the kernel cuts them at 15
// letters) and their programs'
async function linuxLaunchers(proc = '/proc') {
  const found = new Set();
  for (const pid of await fsp.readdir(proc).catch(() => [])) {
    if (!/^\d+$/.test(pid)) continue;
    const read = (f) => fsp.readFile(path.join(proc, pid, f), 'utf8').catch(() => ''); // (it just ended)
    for (const name of [(await read('comm')).trim(), path.posix.basename((await read('cmdline')).split('\0')[0])]) {
      if (/^curseforge(?:\.appimage)?$/i.test(name)) found.add('curseforge');
      if (/^(?:modrinth[ _-]?app|theseus[_-]gui)/i.test(name)) found.add('modrinth');
    }
  }
  return ['curseforge', 'modrinth'].filter((l) => found.has(l));
}

// Is CurseForge / the Modrinth App open?
function runningLaunchers() {
  if (process.platform === 'linux') return linuxLaunchers();
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(sysExe('tasklist.exe'), ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000 }, (err, out) => {
      if (err) return resolve([]);
      const names = new Set(String(out).split(/\r?\n/).map((l) => (l.split('","')[0] || '').replace(/^"/, '').toLowerCase()));
      const found = [];
      if (names.has('curseforge.exe')) found.push('curseforge');
      if (names.has('modrinth app.exe') || names.has('modrinth-app.exe')) found.push('modrinth');
      resolve(found);
    });
  });
}

const asMember = (p) => ({ launcher: p.launcher, label: p.label, dir: p.dir, name: p.name, instanceId: p.instanceId || null });

// Its folder isn't there: 'deleted' in its launcher, or 'away' (its disk is
// not connected, or can't be read now); null when it is there
async function absent({ launcher, dir }) {
  const look = (p) => fsp.lstat(p).then(() => null, (e) => (e.code === 'ENOENT' ? 'deleted' : 'away'));
  const st = await look(dir);
  // (Havi Hub's: the game folder is in the profile's, which goes with it)
  return st === 'deleted' && (await look(path.dirname(launcher === 'havi' ? path.dirname(dir) : dir))) ? 'away' : st;
}

// A profile's folder went to another place (shared with Prism Launcher, or
// brought from it): its groups follow it, or it would count as deleted
async function followProfile(appConfig, from, to, instanceId) {
  const sync = appConfig.get().sync || {};
  const base = norm(from);
  const inIt = (p) => norm(p) === base || norm(p).startsWith(base + path.sep);
  const moved = (p) => (p && inIt(p) ? path.join(to, path.relative(from, p)) : p);
  const member = (m) => (m && inIt(m.dir) ? { ...m, dir: moved(m.dir), instanceId } : m);
  if (!(sync.groups || []).some((g) => [...g.members, ...(g.moving ? [g.moving] : []), ...(g.merging || []).map((x) => x.member)].some((m) => inIt(m.dir)))) return;
  const groupsNow = sync.groups.map((g) => ({ ...g, members: g.members.map(member), ...(g.moving ? { moving: member(g.moving) } : {}), ...(g.merging ? { merging: g.merging.map((x) => ({ ...x, member: member(x.member), tmp: moved(x.tmp) })) } : {}) }));
  await appConfig.replaceKey('sync', { ...sync, groups: groupsNow });
}

// the groups being joined now, by id (the services are made again when the
// data folder changes: not to be taken for ones left half way)
const joining = new Set();
// Havi Hub's profiles whose game folder is going to another place now: they
// can't be played meanwhile (services.js busy)
const held = new Set();

class SyncManager {
  constructor({ appConfig, tasks, ctxProvider, importer, emit, isRunning, allowRoot }) {
    this.appConfig = appConfig;
    this.tasks = tasks;
    this.ctxProvider = ctxProvider;
    this.importer = importer;
    this.emit = emit || (() => {});
    this.isRunning = isRunning || (() => false);
    this.allowRoot = allowRoot || (() => {});
    this.running = runningLaunchers;
  }

  busy(instanceId) {
    return held.has(instanceId);
  }

  // fn with Havi Hub's profiles among these held, and none of them open
  async holding(members, fn) {
    const mine = members.filter((m) => m.launcher === 'havi' && m.instanceId);
    const open = mine.find((m) => this.isRunning(m.instanceId));
    if (open) throw new UserError('"{name}" está abierto en el juego.', { name: open.name });
    for (const m of mine) held.add(m.instanceId);
    try {
      return await fn();
    } finally {
      for (const m of mine) held.delete(m.instanceId);
    }
  }

  groups() {
    return (this.appConfig.get().sync || {}).groups || [];
  }

  async saveGroups(list) {
    await this.appConfig.replaceKey('sync', { ...(this.appConfig.get().sync || {}), groups: list });
  }

  // a change to one group, on what is saved of it now
  changeGroup(id, change) {
    return this.saveGroups(this.groups().map((g) => (g.id === id ? { ...g, ...change(g) } : g)));
  }

  storeRoot() {
    const ctx = this.ctxProvider();
    if (!ctx) throw new UserError('La carpeta de datos no está disponible.');
    return path.join(ctx.dataDir, 'synced');
  }

  // ------------------------------------------------ profiles of every launcher
  async profiles() {
    const out = [];
    const ctx = this.ctxProvider();
    const sharing = this.appConfig.get().sharedInstances || {};
    if (ctx) {
      const { instances } = await new Instances(ctx, this.appConfig).list().catch(() => ({ instances: [] }));
      for (const i of instances) {
        if (i.broken) continue;
        out.push({ launcher: 'havi', label: sharing.enabled ? 'Havi Hub + Prism Launcher' : LAUNCHERS.havi, id: i.id, name: i.name, dir: i.gameDir, mcVersion: i.mcVersion, loader: i.loader ? { id: i.loader.id, version: i.loader.version } : null, lastPlayed: i.lastLaunch || 0, icon: i.icon || null, iconRecipe: i.iconRecipe || '', instanceId: i.id });
      }
    }
    const seen = new Set();
    for (const c of cfImport.candidates()) {
      const root = await cfImport.resolveRoot(c);
      if (!root || seen.has(norm(root)) || !(await exists(root))) continue;
      seen.add(norm(root));
      for (const p of await cfImport.listProfiles(root).catch(() => [])) {
        out.push({ launcher: 'curseforge', label: LAUNCHERS.curseforge, id: p.id, name: p.name, dir: p.dir, mcVersion: p.mcVersion, loader: p.loader, lastPlayed: p.lastPlayed, icon: p.image ? fileUrl(p.image) : null, raw: p });
        if (p.image) this.allowRoot([path.dirname(p.image)]);
      }
    }
    for (const c of mrImport.candidates()) {
      const root = await mrImport.resolveRoot(c);
      if (!root || seen.has(norm(root)) || !(await mrImport.isApp(root))) continue;
      seen.add(norm(root));
      try {
        const { profiles } = await mrImport.readApp(root);
        for (const p of profiles) {
          if (p.incomplete) continue;
          out.push({ launcher: 'modrinth', label: LAUNCHERS.modrinth, id: p.id, name: p.name, dir: p.dir, mcVersion: p.mcVersion, loader: p.loader, lastPlayed: p.lastPlayed, icon: p.image ? fileUrl(p.image) : null, raw: p });
          if (p.image) this.allowRoot([path.dirname(p.image)]);
        }
      } catch {
        /* unreadable Modrinth App data */
      }
    }
    // which group each profile is in
    const list = this.groups();
    for (const p of out) {
      const g = list.find((x) => [...x.members, ...(x.moving ? [x.moving] : [])].some((m) => samePath(m.dir, p.dir)));
      p.group = g ? g.id : null;
      p.linked = Boolean(g) && Boolean(await linkTarget(p.dir));
    }
    return out;
  }

  // Everything the dialog needs: profiles, groups and suggested matches
  async scan() {
    const profiles = await this.profiles();
    const strip = (p) => ({ launcher: p.launcher, label: p.label, id: p.id, name: p.name, dir: p.dir, mcVersion: p.mcVersion, loader: p.loader, lastPlayed: p.lastPlayed, icon: p.icon, iconRecipe: p.iconRecipe || '', instanceId: p.instanceId || null, group: p.group, linked: p.linked });
    const loose = profiles.filter((p) => !p.group);
    const byKey = new Map();
    for (const p of loose) {
      const key = `${nameKey(p.name)}|${p.mcVersion}|${p.loader ? p.loader.id : 'vanilla'}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(p);
    }
    const suggestions = [];
    for (const [key, list] of byKey) {
      const launchers = new Set(list.map((p) => p.launcher));
      if (launchers.size < 2) continue;
      // one per launcher: the most recently played
      const pick = [...launchers].map((l) => list.filter((p) => p.launcher === l).sort((a, b) => b.lastPlayed - a.lastPlayed)[0]);
      suggestions.push({ key, name: pick[0].name, mcVersion: pick[0].mcVersion, loader: pick[0].loader, profiles: pick.map(strip) });
    }
    const groupsOut = [];
    for (const g of this.groups()) {
      const members = [];
      for (const m of g.members) {
        const target = await linkTarget(m.dir);
        members.push({ ...m, ok: Boolean(target) && samePath(target, g.store), missing: !(await lstat(m.dir)) });
      }
      groupsOut.push({ ...g, members, storeMissing: !(await exists(g.store)) });
    }
    return {
      profiles: profiles.map(strip),
      suggestions,
      groups: groupsOut,
      running: await this.running(),
      prismSharing: Boolean((this.appConfig.get().sharedInstances || {}).enabled),
    };
  }

  async findProfile(ref) {
    const all = await this.profiles();
    const p = all.find((x) => samePath(x.dir, ref.dir));
    if (!p) throw new UserError('No se encontró el perfil "{name}".', { name: ref.name || ref.dir });
    return p;
  }

  async ensureClosed(launchers) {
    const open = (await this.running()).filter((l) => launchers.includes(l));
    if (open.length) {
      const names = open.map((l) => LAUNCHERS[l]);
      const e =
        names.length > 1
          ? new UserError('Cierra {a} y {b} antes de sincronizar.', { a: names.slice(0, -1).join(', '), b: names[names.length - 1] })
          : new UserError('Cierra {a} antes de sincronizar.', { a: names[0] });
      e.code = 'LAUNCHER_OPEN';
      throw e;
    }
  }

  // ------------------------------------------------ join profiles
  // main: the profile whose mods and settings win; others: the rest
  async link({ main, others = [] }) {
    const m = await this.findProfile(main);
    const rest = [];
    for (const r of others) rest.push(await this.findProfile(r));
    const all = [m, ...rest];
    const launchers = all.map((p) => p.launcher);
    if (new Set(launchers).size !== launchers.length) throw new UserError('Elige un solo perfil de cada launcher.');
    for (const p of rest) {
      if (p.mcVersion !== m.mcVersion || (p.loader ? p.loader.id : '') !== (m.loader ? m.loader.id : '')) {
        throw new UserError('"{name}" ({label}) y "{other}" usan otra versión o cargador: no se pueden sincronizar.', { name: p.name, label: p.label, other: m.name });
      }
    }
    for (const p of all) {
      // out of its group by mistake (its disk was not there one day), and still a
      // link to the shared folder: back in, or the others' files would be moved
      const at = !p.group && (await linkTarget(p.dir));
      const its = at && this.groups().find((g) => samePath(g.store, at));
      if (its) {
        await this.changeGroup(its.id, (g) => ({ members: [...g.members, asMember(p)] }));
        p.group = its.id;
      }
      if (p.group) throw new UserError('"{name}" ({label}) ya está sincronizado.', { name: p.name, label: p.label });
      if (p.launcher === 'havi' && this.isRunning(p.instanceId)) throw new UserError('"{name}" está abierto en el juego.', { name: p.name });
    }
    // (two that lead to one folder: joining them would empty it)
    const real = await Promise.all(all.map((p) => fsp.realpath(p.dir).then(norm, () => null)));
    if (real.some((r, i) => r && real.indexOf(r) !== i)) throw new UserError('Esos perfiles ya usan la misma carpeta.');
    await this.ensureClosed(launchers);
    return this.holding(all, () => this.tasks.run(tr('Sincronizando {name}', { name: m.name }), { kind: 'sync', cancelable: false }, async (task) => {
      const root = this.storeRoot();
      await fsp.mkdir(root, { recursive: true });
      const store = path.join(root, await uniqueDirName(root, safeName(m.name, 'perfil')));
      const backup = path.join(store, '.havihub', `respaldo-${new Date().toISOString().slice(0, 10)}`);
      task.progress(0.05, m.name);
      // written down as it goes: if Havi Hub or the computer stops half way,
      // the next start knows where everything is and finishes it (resume)
      const id = `g${Date.now().toString(36)}`;
      const problems = [];
      joining.add(id);
      try {
        await this.saveGroups([...this.groups(), { id, name: m.name, store, mcVersion: m.mcVersion, loader: m.loader ? m.loader.id : '', created: Date.now(), members: [], moving: asMember(m) }]);
        try {
          // the main profile's folder becomes the shared one
          if (await lstat(m.dir)) await move(m.dir, store);
          else await fsp.mkdir(store, { recursive: true });
          try {
            await makeLink(store, m.dir);
          } catch (e) {
            await move(store, m.dir).catch(() => {});
            throw e;
          }
        } catch (e) {
          // (not back in its place: still written down, for the next start)
          if (await lstat(m.dir)) await this.saveGroups(this.groups().filter((g) => g.id !== id));
          throw e;
        }
        await this.changeGroup(id, () => ({ members: [asMember(m)], moving: null }));
        let i = 0;
        for (const p of rest) {
          i++;
          task.progress(0.1 + (0.85 * i) / rest.length, p.name);
          const tmp = (await lstat(p.dir)) ? await freeName(`${p.dir}.havihub-merge`) : null;
          const step = { member: asMember(p), tmp, backup: path.join(backup, p.launcher) };
          const done = (g) => (g.merging || []).filter((x) => x.tmp !== tmp);
          if (tmp) await this.changeGroup(id, (g) => ({ merging: [...(g.merging || []), step] }));
          try {
            if (tmp) await fsp.rename(p.dir, tmp);
            await makeLink(store, p.dir);
          } catch (e) {
            if (tmp && (await lstat(tmp))) await fsp.rename(tmp, p.dir).catch(() => {});
            // (its folder couldn't go back to its place: still written down)
            if (tmp && !(await lstat(tmp))) await this.changeGroup(id, (g) => ({ merging: done(g) }));
            problems.push({ name: p.name, error: textOf(e) });
            continue;
          }
          await this.changeGroup(id, (g) => ({ members: [...g.members, step.member] }));
          if (tmp) {
            const left = await this.mergeInto(store, tmp, step.backup);
            const gone = await pruneEmpty(tmp);
            await this.changeGroup(id, (g) => ({ merging: done(g) }));
            if (left.length || !gone) problems.push({ name: p.name, error: tr('Quedaron archivos en {dir}', { dir: tmp }), files: left.slice(0, 20) });
          }
        }
      } finally {
        joining.delete(id);
      }
      const group = this.groups().find((g) => g.id === id);
      task.progress(1, '');
      this.emit('instances:changed', {});
      return { group, problems };
    }));
  }

  // When Havi Hub starts, before check(): what joining the profiles of a
  // group left half way (it was closed, or the computer went off) is finished.
  // Each step can be done again: what already moved isn't there to move.
  async resume() {
    for (const g of this.groups()) if (g.moving && !joining.has(g.id)) await this.settleMove(g).catch((e) => console.error('sync resume', e.message));
    for (const { id, store, name, merging } of this.groups()) {
      if (!merging || !merging.length || joining.has(id) || !(await exists(store))) continue;
      joining.add(id);
      await this.tasks
        .run(tr('Sincronizando {name}', { name }), { kind: 'sync', cancelable: false }, async () => {
          for (const step of merging) {
            const { member, tmp, backup } = step;
            const waiting = Boolean(await lstat(tmp));
            if (waiting && !(await lstat(member.dir))) await makeLink(store, member.dir);
            // (another folder in its place, made since: nothing is touched)
            const linked = samePath(await linkTarget(member.dir), store);
            if (waiting && !linked) continue;
            if (linked) await this.changeGroup(id, (g) => (g.members.some((m) => samePath(m.dir, member.dir)) ? {} : { members: [...g.members, member] }));
            if (waiting) {
              await this.mergeInto(store, tmp, backup);
              await pruneEmpty(tmp);
              // (what couldn't move is tried again the next time)
              if (await lstat(tmp)) continue;
            }
            await this.changeGroup(id, (g) => ({ merging: (g.merging || []).filter((x) => x.tmp !== tmp) }));
          }
          this.emit('instances:changed', {});
        })
        .catch((e) => console.error('sync resume', e.message))
        .finally(() => joining.delete(id));
    }
  }

  // A member's folder was on its way to the shared place, or back from it, when
  // Havi Hub closed: what is whole is used, where it is, and nothing is deleted
  // but the half of a copy.
  async settleMove({ id, store, moving, members }) {
    if ((await absent(moving)) === 'away') return; // (its disk isn't connected now)
    const there = Boolean(await lstat(moving.dir));
    if (await lstat(store)) {
      // (not there: the shared one is the whole one)
      if (!there) await makeLink(store, moving.dir);
      const known = members.some((m) => samePath(m.dir, moving.dir));
      await this.changeGroup(id, () => ({ members: known ? members : [...members, moving], moving: null }));
    } else if (there) await this.saveGroups(this.groups().filter((g) => g.id !== id));
    else return;
    await sweep(store, moving.dir);
    this.emit('instances:changed', {});
  }

  // Moves what `from` has into `store`; returns the files that could not move.
  // Exact copies of what the shared folder already has are dropped; anything
  // else that cannot go in goes to `backup`.
  async mergeInto(store, from, backup) {
    const left = [];
    // (only after Havi Hub closed half way, resume())
    const leftover = async (src) => {
      if (!MOVED.test(src)) return false;
      await fsp.rm(src, { recursive: true, force: true }).catch(() => {});
      return true;
    };
    const keep = async (src, rel) => {
      try {
        await move(src, await freeName(path.join(backup, rel)));
      } catch {
        left.push(rel);
      }
    };
    // the shared folder's copy wins: duplicates go away, differences to the backup
    const dedupe = async (src, dst, rel) => {
      const st = await lstat(src);
      if (st && st.isDirectory() && !st.isSymbolicLink()) {
        for (const e of await fsp.readdir(src).catch(() => [])) await dedupe(path.join(src, e), path.join(dst, e), path.join(rel, e));
        return;
      }
      if (await sameFile(src, dst)) await fsp.unlink(src).catch(() => left.push(rel));
      else await keep(src, rel);
    };
    const union = async (srcDir, dstDir, rel) => {
      await fsp.mkdir(dstDir, { recursive: true });
      for (const e of await fsp.readdir(srcDir, { withFileTypes: true }).catch(() => [])) {
        const src = path.join(srcDir, e.name);
        const dst = path.join(dstDir, e.name);
        const r = path.join(rel, e.name);
        if (await leftover(src)) continue;
        if (!(await lstat(dst))) {
          try {
            await move(src, dst);
          } catch {
            left.push(r);
          }
        } else if (e.isDirectory()) {
          // a world (or pack) with the same name: both are kept
          try {
            await move(src, await freeName(`${dst} (${path.basename(backup)})`));
          } catch {
            left.push(r);
          }
        } else await dedupe(src, dst, r);
      }
    };
    for (const e of await fsp.readdir(from, { withFileTypes: true })) {
      const src = path.join(from, e.name);
      const dst = path.join(store, e.name);
      if (await leftover(src)) continue;
      if (META_FILES.has(e.name)) {
        if (!(await lstat(dst))) {
          try {
            await move(src, dst);
          } catch {
            left.push(e.name);
          }
        } else await keep(src, e.name);
      } else if (UNION.has(e.name) && e.isDirectory()) await union(src, dst, e.name);
      else if (DROP.has(e.name)) await keep(src, e.name);
      else if (PACK.has(e.name)) await dedupe(src, dst, e.name);
      else if (!(await lstat(dst))) {
        try {
          await move(src, dst);
        } catch {
          left.push(e.name);
        }
      } else await dedupe(src, dst, e.name);
    }
    return left;
  }

  // ------------------------------------------------ a CurseForge/Modrinth profile in Havi Hub
  async bringToHavi(ref) {
    const p = await this.findProfile(ref);
    if (p.launcher === 'havi') throw new UserError('Ese perfil ya está en Havi Hub.');
    const ctx = this.ctxProvider();
    const dirs = await ctx.dirs();
    const instances = new Instances(ctx, this.appConfig);
    await fsp.mkdir(dirs.primaryInstanceDir, { recursive: true });
    const id = await uniqueDirName(dirs.primaryInstanceDir, safeName(p.name, 'perfil'));
    if (this.appConfig.forgetProfile) await this.appConfig.forgetProfile(id);
    const dest = path.join(dirs.primaryInstanceDir, id);
    await fsp.mkdir(dest, { recursive: true });
    try {
      await this.importer.writeConverted(dest, p.raw || p, p.launcher);
      if (p.raw && p.raw.image) {
        const img = await fsp.readFile(p.raw.image).catch(() => null);
        if (img && img.length) await instances.setImage(id, img).catch(() => {});
      }
      if (p.raw && p.raw.group) await groups.setInstanceGroup(ctx, id, p.raw.group).catch(() => {});
      const havi = { launcher: 'havi', dir: path.join(dest, 'minecraft') };
      const g = this.groups().find((x) => x.members.some((m) => samePath(m.dir, p.dir)));
      if (g) {
        await makeLink(g.store, havi.dir);
        await this.changeGroup(g.id, (x) => ({ members: [...x.members, { launcher: 'havi', label: LAUNCHERS.havi, dir: havi.dir, name: p.name, instanceId: id }] }));
        this.emit('instances:changed', {});
        return { id, group: this.groups().find((x) => x.id === g.id) };
      }
      const r = await this.link({ main: { dir: p.dir, name: p.name }, others: [havi] });
      return { id, group: r.group, problems: r.problems };
    } catch (e) {
      await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
  }

  // ------------------------------------------------ leaving the sync
  // The member gets a full copy of the shared folder again; with one member
  // left, the shared folder simply moves back into it.
  async detach(groupId, dir) {
    const g = this.groups().find((x) => x.id === groupId);
    if (!g) throw new UserError('Ese grupo ya no existe.');
    if (joining.has(g.id)) throw new UserError('Ese grupo todavía se está sincronizando. Espera a que termine.');
    const member = g.members.find((m) => samePath(m.dir, dir));
    if (!member) throw new UserError('Ese perfil ya no está sincronizado.');
    if (member.launcher === 'havi' && member.instanceId && this.isRunning(member.instanceId)) throw new UserError('"{name}" está abierto en el juego.', { name: member.name });
    await this.ensureClosed(g.members.map((m) => m.launcher));
    return this.holding(g.members, () => this.tasks.run(tr('Dejando de sincronizar {name}', { name: member.name }), { kind: 'sync', cancelable: false }, async (task) => {
      const rest = g.members.filter((m) => m !== member);
      const alive = [];
      // (its disk is not connected: the shared folder stays for it)
      const away = [];
      for (const m of rest) {
        if (samePath(await linkTarget(m.dir), g.store)) alive.push(m);
        else if ((await absent(m)) === 'away') away.push(m);
      }
      // profiles that use the shared folder and are not on the list
      for (const p of await this.profiles()) {
        if (!g.members.some((m) => samePath(m.dir, p.dir)) && samePath(await linkTarget(p.dir), g.store)) alive.push(asMember(p));
      }
      task.progress(0.1, member.name);
      const linked = samePath(await linkTarget(member.dir), g.store);
      if (!alive.length && !away.length) {
        // the last one: the shared folder goes back to it
        if (!linked && (await lstat(member.dir))) throw new UserError('"{name}" ya tiene su propia carpeta. La compartida sigue en {dir}.', { name: member.name, dir: g.store });
        await this.giveBack(g, member, linked);
      } else {
        // (whole and beside it first, with the link still there: a full disk
        // half way leaves everything as it was)
        if (linked || !(await lstat(member.dir))) {
          const tmp = `${member.dir}.havihub-copy`;
          await fsp.rm(tmp, { recursive: true, force: true });
          try {
            await needRoom(path.dirname(member.dir), await dirSize(g.store), { copying: true });
            await fsp.cp(g.store, tmp, { recursive: true, verbatimSymlinks: true, filter: (src) => !samePath(src, path.join(g.store, '.havihub')) });
            // (written down, as in giveBack: for a moment it has no folder)
            if (linked) await this.changeGroup(g.id, () => ({ moving: member }));
            if (linked) await removeLink(member.dir);
            await fsp.rename(tmp, member.dir);
          } catch (e) {
            await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
            if (linked && !(await lstat(member.dir))) await makeLink(g.store, member.dir).catch(() => {});
            if (linked && (await lstat(member.dir))) await this.changeGroup(g.id, () => ({ moving: null }));
            throw e;
          }
        }
        const members = [...alive, ...away];
        if (alive.length === 1 && !away.length) {
          // (this one is out already, whatever happens with the other)
          await this.saveGroups(this.groups().map((x) => (x.id === g.id ? { ...g, members: alive } : x)));
          await this.giveBack(g, alive[0], true);
        } else await this.saveGroups(this.groups().map((x) => (x.id === g.id ? { ...g, members } : x)));
      }
      task.progress(1, '');
      this.emit('instances:changed', {});
      return { ok: true };
    }));
  }

  // The shared folder back in the place of its last member's link, and the
  // group is over; if it can't be, the link stays. (Written down before: until
  // it is back, that profile has no folder, and would count as deleted.)
  async giveBack({ id, store }, member, linked) {
    const { dir } = member;
    await this.changeGroup(id, () => ({ moving: member }));
    try {
      if (linked) await removeLink(dir);
      await move(store, dir);
    } catch (e) {
      if (linked && !(await lstat(dir))) await makeLink(store, dir).catch(() => {});
      if (await lstat(dir)) await this.changeGroup(id, () => ({ moving: null }));
      throw e;
    }
    await this.saveGroups(this.groups().filter((x) => x.id !== id));
  }

  // Before Havi Hub deletes one of its synced instances: remove its link
  async forgetInstance(instanceId, gameDir) {
    if (gameDir && (await linkTarget(gameDir))) await removeLink(gameDir).catch(() => {});
    await this.dropMembers((m) => m.launcher === 'havi' && (m.instanceId === instanceId || samePath(m.dir, gameDir)), { emptyToo: true });
  }

  // Members whose profile no longer exists (deleted in its launcher) leave the
  // group; not the ones in a disk that isn't connected now
  async check() {
    const gone = [];
    for (const g of this.groups()) {
      for (const m of g.members) {
        // (one whose folder is still waiting to be joined stays, for resume())
        if ((await absent(m)) === 'deleted' && ![g.moving, ...(g.merging || []).map((x) => x.member)].some((x) => x && samePath(x.dir, m.dir))) gone.push(m.dir);
      }
    }
    await this.dropMembers((m) => gone.some((d) => samePath(d, m.dir)));
    return this.groups();
  }

  // (on the groups as they are when it is saved: others may have changed them
  // meanwhile). emptyToo: a group with nobody left goes as well
  async dropMembers(out, { emptyToo = false } = {}) {
    const list = this.groups();
    if (!list.some((g) => g.members.some(out))) return;
    const next = list.map((g) => ({ ...g, members: g.members.filter((m) => !out(m)) }));
    await this.saveGroups(emptyToo ? next.filter((g) => g.members.length || g.moving) : next);
  }
}

module.exports = { SyncManager, followProfile, mergeHelpers: { META_FILES, PACK, UNION, DROP }, samePath, nameKey, linkTarget, runningLaunchers, linuxLaunchers, LAUNCHERS };
