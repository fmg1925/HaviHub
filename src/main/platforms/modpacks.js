// Modpacks: install from Modrinth (.mrpack) or CurseForge (.zip), import local
// archives (mrpack, CurseForge zip, Prism instance zip) and export instances.
const os = require('node:os');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { modrinth } = require('./modrinth');
const { curseforge, CLASS_TYPES } = require('./curseforge');
const { alternativeUrl, blockedEntry, isCaptured } = require('./blocked');
const http = require('../util/http');
const store = require('../contentStore');
const zip = require('../util/zip');
const { readRemoteZip } = require('../util/remotezip');
const { hashFile, hashFileMulti, curseFingerprint } = require('../util/hash');
const { IniFile } = require('../util/ini');
const { safeName, makeUniqueDir, exists, writeJson, readJson, isCrashDump } = require('../util/fsx');
const { gameDirOf, LOADER_UIDS } = require('../prism/instances');
const { writeMetadata, readMetadata, readModInfo } = require('../prism/content');
const { adoptUnknown } = require('./adopt');
const { safeRelPath, resolveInside, resolveRelInside } = require('../util/safepath');
const { riskyLaunchSettings, dropLaunchSettings, settleImported, personalSettings, dropPersonalSettings, dropOwn } = require('../prism/launchsettings');
const { hasSandbox, stripSandbox } = require('../sandbox');
const { UserError, tr } = require('../../shared/usertext');
const packupdate = require('./packupdate');
const gamefs = require('../util/gamefs');
const packwiz = require('./packwiz');
const unfinished = require('../prism/unfinished');
const share = require('./sharepack');
const { forgeSetupOf } = require('../prism/forgeinstall');
const plainpack = require('./plainpack');

const MR_DEP_TO_LOADER = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' };

// One file of a .mrpack. Its addresses come from the pack itself, so only
// HTTPS ones are used, as Modrinth's format asks: a file: address would copy
// any file of this computer into the profile (and on Windows, file://server/…
// would connect to that server with the person's credentials). The addresses
// are mirrors, tried in order, and the strongest hash the pack gives decides.
async function downloadPackFile(f, dest, shared = false) {
  const urls = (Array.isArray(f.downloads) ? f.downloads : []).filter((u) => typeof u === 'string' && /^https:\/\//i.test(u));
  if (!urls.length) throw new UserError('El modpack no trae un enlace seguro (https) para este archivo');
  const hashes = f.hashes || {};
  const check = hashes.sha512 ? { hash: hashes.sha512, hashAlgo: 'sha512' } : hashes.sha1 ? { hash: hashes.sha1, hashAlgo: 'sha1' } : {};
  let lastError;
  for (const url of urls) {
    try {
      // mods, resource packs and shaders: from the shared store when it has them
      return shared ? await store.download(url, dest, { ...check, sha1: hashes.sha1 }) : await http.download(url, dest, check);
    } catch (e) {
      if (e && e.code === 'CANCELLED') throw e;
      lastError = e;
    }
  }
  throw lastError;
}

// the mod id inside a mod's .jar ('' when it can't be told)
async function modIdOf(file) {
  const info = await readModInfo(file).catch(() => null);
  return (info && info.modId) || '';
}

// a packwiz pack with files whose description didn't download this time
const isPartial = (pack) => (pack.skipped || []).some((s) => s.passing);

// The formats of Modrinth and CurseForge know four loaders: with another one
// the profile would come out with no loader, and mods that never load
function refuseLoader(loader) {
  if (loader && !Object.values(MR_DEP_TO_LOADER).includes(loader.id)) throw new UserError('Ese formato no puede llevar {loader}. Comparte el perfil para Prism Launcher.', { loader: loader.name || loader.id });
}
// and a pack that asks for another one comes in without it
const noLoader = (name) => ({ title: String(name).slice(0, 100), reason: tr('Este cargador de mods no se reconoce: el perfil quedó sin él') });

// a file of the archive that stays out (util/zip.js onSkip)
const badName = (name) => ({ title: String(name).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200), reason: tr('Su nombre no se puede usar en todos los sistemas') });

// nothing at all came (no internet): that is not an installed modpack
function refuseNone(files, failed) {
  if (files.length && failed.length === files.length) throw new UserError('No se pudo descargar ningún archivo del modpack. Revisa tu internet e inténtalo de nuevo.');
}

// the worlds a pack brings in its own folders
const worldsIn = async (file) => [...new Set((await zip.listEntries(file)).map((n) => (/(?:^|[\\/])saves[\\/]([^\\/]+)[\\/]/.exec(n) || [])[1]).filter(Boolean))];

// ---------- what an update of a pack changes (previewUpdate) ----------
const { stemOf } = packupdate;
const identityOf = (e) => (e.id ? `${e.source || ''}:${e.id}` : `${e.folder}|${stemOf(e.file || e.name)}`);
const SHOWN = new Set(['mods', 'resourcepacks', 'shaderpacks', 'datapacks']);

// what a profile has: [{ folder, file (without .disabled), name, locked, source, id }]
async function profileFiles(content, id) {
  const out = [];
  for (const kind of ['mods', 'resourcepacks', 'shaderpacks']) {
    const r = await content.list(id, kind).catch(() => ({ items: [] }));
    for (const i of r.items || []) out.push({ folder: kind, file: i.baseName || i.fileName, name: i.name, locked: Boolean(i.locked), source: (i.meta && i.meta.provider) || '', id: (i.meta && i.meta.projectId) || '' });
  }
  return out;
}

// before: the installed version's entries (null when not known), after: the
// chosen one's, have: profileFiles
function comparePacks(before, after, have) {
  const pick = (e) => ({ name: e.name, folder: e.folder, file: e.file, icon: e.icon || null });
  const shown = (list) => (list || []).filter((e) => SHOWN.has(e.folder));
  const old = new Map(shown(before).map((e) => [identityOf(e), e]));
  const next = new Map(shown(after).map((e) => [identityOf(e), e]));
  const lockedFiles = new Set(have.filter((h) => h.locked).map((h) => `${h.folder}|${h.file.toLowerCase()}`));
  const isLocked = (e) => lockedFiles.has(`${e.folder}|${String(e.file || '').toLowerCase()}`);
  const added = [];
  const updated = [];
  const removed = [];
  const kept = [];
  let same = 0;
  // the person's own: what the profile has that the installed version did not
  // bring. One of them can be a mod the pack brings now, another version of it:
  // the pack's takes its place, unless it is pinned
  const packFiles = new Set(shown(before).map((e) => `${e.folder}|${String(e.file || '').toLowerCase()}`));
  const yours = before ? have.filter((h) => !packFiles.has(`${h.folder}|${h.file.toLowerCase()}`)) : [];
  const instead = new Map(yours.filter((h) => h.id && next.has(identityOf(h))).map((h) => [identityOf(h), h]));
  // one side may know a file's project and the other not (packwiz's installed
  // version is read from its record): then the same file, without its version
  const byStem = new Map([...old].map(([k, e]) => [`${e.folder}|${stemOf(e.file || e.name)}`, k]));
  for (const [k, e] of next) {
    const mine = instead.get(k);
    if (mine) {
      if (mine.locked) kept.push({ ...pick(e), from: mine.file });
      else if (mine.file.toLowerCase() === String(e.file).toLowerCase()) same++;
      else updated.push({ ...pick(e), from: mine.file });
      continue;
    }
    let was = old.get(k);
    if (!was) {
      const other = byStem.get(`${e.folder}|${stemOf(e.file || e.name)}`);
      if (other !== undefined && !next.has(other)) {
        was = old.get(other);
        old.delete(other);
        old.set(k, was);
      }
    }
    if (!was) added.push(pick(e));
    else if (String(was.file).toLowerCase() !== String(e.file).toLowerCase()) (isLocked(was) ? kept : updated).push({ ...pick(e), from: was.file });
    else same++;
  }
  // what goes, by the name the profile shows for it when the pack's list has only its file
  const shownName = new Map(have.map((h) => [`${h.folder}|${String(h.file || '').toLowerCase()}`, h.name]));
  const named = (e) => (e.id ? pick(e) : { ...pick(e), name: shownName.get(`${e.folder}|${String(e.file || '').toLowerCase()}`) || e.name });
  for (const [k, e] of old) if (!next.has(k)) (isLocked(e) ? kept : removed).push(named(e));
  const stay = yours.filter((h) => instead.get(identityOf(h)) !== h).map((h) => h.name);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  return { known: Boolean(before), added: added.sort(byName), updated: updated.sort(byName), removed: removed.sort(byName), kept: kept.sort(byName), same, yours: stay.length, yoursNames: stay.slice(0, 8) };
}

class Modpacks {
  constructor({ ctxProvider, instances, tasks, appConfig, emit, content }) {
    // (to recognize the pack's files afterwards: adopt.js)
    this.content = content || null;
    this.ctxProvider = ctxProvider;
    this.instances = instances;
    this.tasks = tasks;
    this.appConfig = appConfig;
    this.emit = emit;
    this.fetched = new Map();
    this.looked = new Map(); // contents read, by pack and version (contents)
    this.updating = new Set(); // profiles whose pack is being updated now
    this.readying = new Map(); // profiles about to start → beforeStart's promise
    this.makers = new Map(); // profiles made here → { task, over, ended } (making)
  }

  // A folder of its own for one downloaded file: { dir, file }. The name the
  // platform gives it is only a name, never a path.
  async tempFile(name, ext) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-'));
    return { dir, file: path.join(dir, `${safeName(path.parse(String(name || '')).name, 'pack')}${ext}`) };
  }

  // a downloaded pack that is not needed any more
  async dropPack(pack) {
    if (pack.dir) await fsp.rm(pack.dir, { recursive: true, force: true }).catch(() => {});
  }

  async iconPng(url) {
    if (!url) return null;
    try {
      return await http.getBuffer(url, { max: http.MAX_PICTURE });
    } catch {
      return null;
    }
  }

  // ---------- install from platforms ----------
  // The pack file of a modpack on Modrinth or CurseForge, downloaded once: the
  // list of its content (contents) and the install that follows use the same.
  // The pack's file to download: the version asked for, or the newest
  // { url, filename, sha1, format, managed }
  async pickPack({ source, projectId, versionId }) {
    if (source === 'curseforge') {
      const file = versionId ? await curseforge.file(projectId, versionId) : (await curseforge.files(projectId, { pageSize: 20 })).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
      if (!file) throw new UserError('No se encontró una versión del modpack');
      const f = file.files[0];
      if (!f.url) throw new UserError('Este modpack solo se puede bajar desde CurseForge. Descárgalo ahí e impórtalo.');
      return { url: f.url, filename: f.filename, sha1: (f.hashes && f.hashes.sha1) || '', format: 'curseforge', managed: { id: projectId, versionId: file.id, versionName: file.name } };
    }
    const versions = versionId ? [await modrinth.version(versionId)] : await modrinth.versions(projectId, {});
    const v = versions.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
    if (!v) throw new UserError('No se encontró una versión del modpack');
    const f = v.files.find((x) => x.primary) || v.files[0];
    return { url: f.url, filename: f.filename, sha1: f.hashes.sha1, format: 'modrinth', managed: { id: projectId, versionId: v.id, versionName: v.versionNumber } };
  }

  // a packwiz pack (packwiz.js), built as a Modrinth one; versionId: its
  // index's hash (packwiz keeps no older versions: only the one published)
  async fetchPackwiz(url, versionId, task) {
    if (task) task.progress(0, tr('Leyendo el modpack…'));
    const pack = await packwiz.readPack(url, { curseforge, onProgress: (p) => task && task.progress(p * 0.1, tr('Leyendo el modpack…')) });
    if (versionId && String(versionId) !== pack.head.indexHash) throw new UserError('Esa versión del modpack ya no está publicada');
    const tmp = await this.tempFile(pack.head.name, '.mrpack');
    try {
      await packwiz.buildMrpack(pack, tmp.file, { onProgress: (p) => task && task.progress(0.1 + p * 0.1, tr('Descargando modpack…')) });
    } catch (e) {
      await this.dropPack(tmp);
      throw e;
    }
    return { ...tmp, format: 'modrinth', managedType: 'packwiz', managed: { id: pack.head.url, versionId: pack.head.indexHash, versionName: pack.head.version || pack.head.indexHash.slice(0, 8) }, skipped: pack.skipped };
  }

  // own: for an install or an update, which uses it to the end and deletes it
  // (dropPack): it is nobody else's. Otherwise it is only looked at, and kept
  // for whoever asks next.
  async fetchPack({ source, projectId, versionId }, task, { own = false } = {}) {
    const key = `${source}:${projectId}:${versionId || ''}`;
    const kept = this.fetched.get(key);
    // (something of it didn't download: asked for again, all of it may come)
    const again = Boolean(kept) && isPartial(kept);
    if (kept && (own || again)) this.fetched.delete(key);
    if (kept && !again && (await exists(kept.file))) return kept;
    if (kept) await this.dropPack(kept);
    const out = source === 'packwiz' ? await this.fetchPackwiz(projectId, versionId, task) : await this.downloadPack({ source, projectId, versionId }, task);
    if (own) return out;
    const other = this.fetched.get(key); // (asked for twice at once)
    this.fetched.set(key, out);
    if (other) await this.dropPack(other);
    // packs looked at and not installed (the dialog was cancelled): only the last few are kept
    while (this.fetched.size > 3) {
      const [oldKey, old] = this.fetched.entries().next().value;
      this.fetched.delete(oldKey);
      await this.dropPack(old);
    }
    return out;
  }

  async downloadPack(what, task) {
    const pick = await this.pickPack(what);
    const tmp = await this.tempFile(pick.filename, pick.format === 'modrinth' ? '.mrpack' : '.zip');
    if (task) task.progress(0, tr('Descargando modpack…'));
    try {
      await http.download(pick.url, tmp.file, { ...(pick.sha1 ? { hash: pick.sha1, hashAlgo: 'sha1' } : {}), onProgress: (r, t) => task && task.progress(t ? (r / t) * 0.2 : 0, tr('Descargando modpack…')) });
    } catch (e) {
      await this.dropPack(tmp);
      throw e;
    }
    return { ...tmp, format: pick.format, managed: pick.managed };
  }

  downloadPackFile(f, dest, shared) {
    return downloadPackFile(f, dest, shared);
  }

  // A profile being made (its folder is root, with prism/unfinished.js's note
  // in it) is all there or not at all: when work() fails, or with Cancel, it
  // goes from the disk and from its group
  async making(id, root, { task, group }, work) {
    const me = { task, over: false };
    this.makers.set(id, me);
    const drop = async () => {
      // (cancelled and still stopping, with another one of that name begun meanwhile)
      if (this.makers.get(id) !== me) return;
      await unfinished.remove(root);
      if (group) await this.instances.setGroup(id, '').catch(() => {});
      this.emit('instances:changed', {});
    };
    if (task && task.onCancel) task.onCancel(drop);
    const run = async () => {
      try {
        const r = await work();
        // (cancelled at the last moment: Cancel didn't wait for it for ever, but this is the end of it)
        if (task) task.check();
        await unfinished.end(root);
        return r;
      } catch (e) {
        await drop().catch((err) => console.error('unfinished profile', err.message));
        throw e;
      } finally {
        me.over = true;
      }
    };
    me.ended = run();
    return me.ended;
  }

  isMaking(id) {
    const m = this.makers.get(id);
    return Boolean(m) && !m.over;
  }

  // Its install stopped, before the profile is deleted
  async stopMaking(id) {
    if (!this.isMaking(id)) return;
    const { task, ended } = this.makers.get(id);
    if (task) await this.tasks.cancel(task.id);
    await ended.catch(() => {});
  }

  refuseMaking(id) {
    if (this.isMaking(id)) throw new UserError('Este perfil todavía se está instalando. Espera a que termine.');
  }

  // Before it is copied or shared whole: it would go with half of its files
  refuseHalf(id) {
    this.refuseMaking(id);
    if (this.updating.has(id)) throw new UserError('Espera a que termine la actualización del modpack');
  }

  // ---------- update an installed modpack (packupdate.js) ----------
  async checkUpdate(id) {
    const inst = await this.instances.get(id);
    return packupdate.checkUpdate(inst && inst.managed);
  }

  // An update Havi Hub could not finish is undone; then, how many files an
  // earlier update left only in the backup (see packupdate.backupLeftovers)
  async packBackup(id) {
    const inst = await this.instances.get(id);
    if (!inst || this.updating.has(id)) return { leftovers: 0 };
    const undone = await packupdate.recover(inst.root).catch(() => false);
    if (undone) this.emit('content:changed', { instanceId: id });
    const left = await packupdate.backupLeftovers(inst.root, modIdOf).catch(() => []);
    return { undone, leftovers: left.length, files: left.slice(0, 50).map((f) => f.rel) };
  }

  // Before its game starts: not while its pack is being updated, and one left
  // half done is undone first (asked for twice at once, done once)
  beforeStart(id) {
    if (!this.readying.has(id)) this.readying.set(id, this.undoUnfinished(id).finally(() => this.readying.delete(id)));
    return this.readying.get(id);
  }

  async undoUnfinished(id) {
    if (this.updating.has(id)) throw new UserError('Este modpack se está actualizando: espera a que termine para jugar.');
    this.refuseMaking(id);
    const root = await this.instances.locate(id);
    if (await unfinished.isUnfinished(root)) throw new UserError('A este perfil todavía le faltan archivos: espera a que termine de instalarse. Si la instalación se cortó, elimínalo e instálalo de nuevo.');
    let undone;
    try {
      undone = await packupdate.recover(root);
    } catch (e) {
      throw new UserError('Una actualización de este modpack quedó a medias y no se pudo deshacer ({why}). Prueba otra vez.', { why: e.message });
    }
    if (undone) this.emit('content:changed', { instanceId: id });
  }

  async restorePackBackup(id) {
    const inst = await this.instances.get(id);
    if (!inst) throw new UserError('No se encontró el perfil');
    if (this.updating.has(id)) throw new UserError('Espera a que termine la actualización del modpack');
    const r = await packupdate.restoreBackup(inst.root, modIdOf);
    this.emit('content:changed', { instanceId: id });
    return r;
  }

  // What moving a modpack profile to another version of its pack changes,
  // before anything does: which mods, resource packs and shaders come new,
  // which get another version, which go (pinned ones stay), and how many
  // the person added themselves (those always stay).
  async previewUpdate(id, versionId) {
    const inst = await this.instances.get(id);
    const managed = inst && inst.managed;
    if (!managed || !managed.id) throw new UserError('Este perfil no es un modpack de CurseForge o Modrinth');
    const source = packupdate.sourceOf(managed);
    const look = async (v) => {
      try {
        return await this.contents({ source, projectId: managed.id, versionId: v, light: true });
      } catch (e) {
        if (e && e.code === 'NEEDS_DOWNLOAD') return this.contents({ source, projectId: managed.id, versionId: v });
        throw e;
      }
    };
    // packwiz publishes only its newest version: the installed one is what its install placed (packupdate RECORD)
    const placed = async () => {
      const rec = await readJson(path.join(inst.root, packupdate.RECORD), null);
      if (!rec || String(rec.versionId) !== String(managed.versionId) || !Array.isArray(rec.files)) return null;
      const entries = rec.files.map((f) => {
        const parts = String(f.rel || '').split('/');
        const file = parts[parts.length - 1];
        return { key: f.key, name: file.replace(/\.(jar|zip)$/i, ''), file, folder: parts.length > 1 ? parts[0] : '', sha1: f.sha1 || '' };
      });
      return { entries };
    };
    const old = managed.versionId ? (source === 'packwiz' ? placed() : look(String(managed.versionId))) : null;
    const [before, after] = await Promise.all([old, look(String(versionId))]);
    return comparePacks(before ? before.entries : null, after.entries, this.content ? await profileFiles(this.content, id) : []);
  }

  async update(id, versionId) {
    if (this.updating.has(id)) throw new UserError('Este modpack ya se está actualizando');
    this.refuseMaking(id);
    this.updating.add(id);
    try {
      const inst = await this.instances.get(id);
      const label = inst && inst.managed ? inst.managed.name || inst.name : id;
      return await this.tasks.run(tr('Actualizando modpack {name}', { name: label }), { kind: 'modpack', instanceId: id }, (task) => packupdate.update(this, id, versionId, task));
    } finally {
      this.updating.delete(id);
    }
  }

  // what a freshly installed pack placed, for its next update (only for packs from the platforms)
  async recordPack(root, file, managed) {
    if (!managed || !managed.id) return;
    try {
      const format = (await zip.readEntry(file, 'modrinth.index.json')) ? 'modrinth' : 'curseforge';
      await packupdate.writeRecord(root, managed.versionId, await packupdate.planOf({ file, format }));
    } catch {
      /* the update then reads the installed version from the platform */
    }
  }

  // exclude: keys from contents() the person unchecked
  async install({ source, projectId, versionId, name, group, icon, exclude }) {
    return this.tasks.run(name ? tr('Instalando modpack {name}', { name }) : tr('Instalando modpack'), { kind: 'modpack' }, async (task) => {
      const pack = await this.fetchPack({ source, projectId, versionId }, task, { own: true });
      const opts = { task, name, group, icon, managed: pack.managed, managedType: pack.managedType, exclude };
      try {
        const r = pack.format === 'curseforge' ? await this.installCurseZip(pack.file, opts) : await this.installMrpack(pack.file, opts);
        // packwiz: what could not be read or downloaded from it
        for (const s of pack.skipped || []) if (s.reason !== 'server') r.failed.push({ title: s.path, reason: s.reason, ...(s.passing ? { again: true } : {}) });
        return packupdate.withRetry(r, pack.managed);
      } finally {
        await this.dropPack(pack);
      }
    });
  }

  // What a modpack brings, to choose before installing it: every mod,
  // resource pack and shader, from its list and its own folders (overrides).
  // Each entry: { key, name, file, folder, size, optional }.
  // The pack as contents reads it: { format, read(name) → Buffer|null,
  // names() → every file in it }. From the server without downloading the
  // pack, when it sends parts of files (util/remotezip.js): a pack's index is
  // a few kilobytes, the pack with its own files up to a hundred megabytes.
  // light: only that way (code NEEDS_DOWNLOAD otherwise)
  async packView({ source, projectId, versionId, file, light }, task) {
    if (file) {
      const format = (await zip.readEntry(file, 'modrinth.index.json')) ? 'modrinth' : 'curseforge';
      return { format, read: (n) => zip.readEntry(file, n), names: () => zip.listEntries(file) };
    }
    if (source === 'packwiz') {
      if (light) throw Object.assign(new UserError('Para ver su contenido hay que descargar el modpack.'), { code: 'NEEDS_DOWNLOAD' });
      const pack = await this.fetchPack({ source, projectId, versionId }, task);
      return { format: pack.format, read: (n) => zip.readEntry(pack.file, n), names: () => zip.listEntries(pack.file), partial: isPartial(pack) };
    }
    const pick = await this.pickPack({ source, projectId, versionId });
    const want = pick.format === 'modrinth' ? 'modrinth.index.json' : 'manifest.json';
    try {
      const r = await readRemoteZip(pick.url, [want]);
      if (r.files[want]) return { format: pick.format, read: async (n) => r.files[n] || null, names: async () => r.names };
    } catch (e) {
      if (e.code !== 'NO_RANGES' && light) throw e;
    }
    if (light) throw Object.assign(new UserError('Para ver su contenido hay que descargar el modpack.'), { code: 'NEEDS_DOWNLOAD' });
    const pack = await this.fetchPack({ source, projectId, versionId }, task);
    return { format: pack.format, read: (n) => zip.readEntry(pack.file, n), names: () => zip.listEntries(pack.file) };
  }

  async contents({ source, projectId, versionId, file, light = false }) {
    const key = file ? null : `${source}:${projectId}:${versionId || ''}`;
    if (key && this.looked.has(key)) return this.looked.get(key);
    const run = async (task) => {
      const pack = await this.packView({ source, projectId, versionId, file, light }, task);
      const entries = [];
      let prefixes;
      if (pack.format === 'modrinth') {
        const index = packupdate.indexOf('modrinth', await pack.read('modrinth.index.json'));
        for (const f of index.files) {
          const rel = safeRelPath(f.path);
          if (!rel || (f.env && f.env.client === 'unsupported')) continue;
          const parts = rel.split('/');
          entries.push({ key: f.path, name: parts[parts.length - 1].replace(/\.(jar|zip)$/i, ''), file: parts[parts.length - 1], folder: parts.length > 1 ? parts[0] : '', size: Number(f.fileSize) || 0, optional: Boolean(f.env && f.env.client === 'optional'), sha1: f.hashes && typeof f.hashes.sha1 === 'string' ? f.hashes.sha1 : '', sha512: f.hashes && typeof f.hashes.sha512 === 'string' ? f.hashes.sha512 : '' });
        }
        // names and icons of the projects, from Modrinth (only nicer: the file names stay if it can't say)
        try {
          // by sha1, or by sha512 when that is all the pack gives (packwiz)
          const hashOf = (e) => e.sha1 || e.sha512;
          const withHash = entries.filter(hashOf);
          const s1 = withHash.filter((e) => e.sha1).map((e) => e.sha1);
          const s512 = withHash.filter((e) => !e.sha1).map((e) => e.sha512);
          const byHash = { ...(s1.length ? await modrinth.versionsByHash(s1, 'sha1') : {}), ...(s512.length ? await modrinth.versionsByHash(s512, 'sha512') : {}) };
          const ids = [...new Set(Object.values(byHash).map((v) => v.projectId))];
          const projects = new Map();
          for (let i = 0; i < ids.length; i += 200) for (const pr of await modrinth.projects(ids.slice(i, i + 200))) projects.set(pr.id, pr);
          for (const e of withHash) {
            const v = byHash[hashOf(e)];
            const pr = v && projects.get(v.projectId);
            if (!pr) continue;
            e.name = pr.title || e.name;
            // the project, to find Havi Hub's notes about it (shared/modnotes.js)
            e.source = 'modrinth';
            e.id = pr.id;
            e.slug = pr.slug || '';
            if (pr.icon && /^https:/.test(pr.icon)) e.icon = pr.icon;
          }
        } catch {
          /* offline or Modrinth down */
        }
        for (const e of entries) delete e.sha1;
        prefixes = ['overrides/', 'client-overrides/'];
      } else {
        const manifest = packupdate.indexOf('curseforge', await pack.read('manifest.json'));
        const wanted = manifest.files.filter((f) => f.required !== false);
        if (wanted.length && curseforge.available()) {
          const files = [];
          for (let i = 0; i < wanted.length; i += 500) files.push(...(await curseforge.filesByIds(wanted.slice(i, i + 500).map((e) => e.fileID))));
          const mods = [];
          const modIds = [...new Set(files.map((f) => f.projectId))];
          for (let i = 0; i < modIds.length; i += 500) mods.push(...(await curseforge.mods(modIds.slice(i, i + 500))));
          const modById = new Map(mods.map((m) => [String(m.id), m]));
          for (const fv of files) {
            const f = fv.files[0] || {};
            const mod = modById.get(String(fv.projectId));
            const type = mod ? CLASS_TYPES[mod.classId] || 'mod' : 'mod';
            entries.push({ key: String(fv.id), name: mod ? mod.title : f.filename, file: f.filename || '', folder: { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks', world: 'saves' }[type] || 'mods', size: Number(f.size) || 0, icon: mod && mod.icon && /^https:/.test(mod.icon) ? mod.icon : null, optional: false, source: 'curseforge', id: String(fv.projectId), slug: (mod && mod.slug) || '' });
          }
        }
        prefixes = [manifest.overrides];
      }
      // mods, resource packs and shaders the pack carries in its own folders
      const keys = new Set(entries.map((e) => e.key));
      for (const n of await pack.names()) {
        const prefix = prefixes.find((p) => n.startsWith(p));
        if (!prefix || /[/\\]$/.test(n)) continue;
        const rel = safeRelPath(n.slice(prefix.length));
        if (!rel || !/^(mods|resourcepacks|shaderpacks)\/[^/]+\.(jar|zip)$/i.test(rel)) continue;
        const base = rel.split('/')[1];
        if (keys.has(`o:${rel}`)) continue;
        keys.add(`o:${rel}`);
        entries.push({ key: `o:${rel}`, name: base.replace(/\.(jar|zip)$/i, ''), file: base, folder: rel.split('/')[0], size: 0, optional: false });
      }
      entries.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      const out = { format: pack.format, entries };
      if (key && !pack.partial) {
        this.looked.set(key, out);
        while (this.looked.size > 20) this.looked.delete(this.looked.keys().next().value);
      }
      return out;
    };
    // (a quick look, from the server, without a task of its own)
    if (file || light) return run(null);
    return this.tasks.run(tr('Leyendo el contenido del modpack'), { kind: 'modpack' }, run);
  }

  // what the person left out of a pack: not downloaded, and taken out of its own folders
  async dropExcluded(game, exclude, root) {
    const list = [...(exclude || [])];
    for (const k of list) {
      if (!String(k).startsWith('o:')) continue;
      const rel = safeRelPath(String(k).slice(2));
      if (!rel) continue;
      const target = await resolveRelInside(game, rel).catch(() => null);
      if (target) await fsp.rm(target, { force: true }).catch(() => {});
    }
    // kept next to the profile: what was left out, for whoever looks later
    if (list.length && root) await writeJson(path.join(root, '.havihub-pack-excluded.json'), list).catch(() => {});
  }

  // The pack's files that came without metadata (all of a .mrpack's, and the
  // jars in its overrides) are recognized by their hash on Modrinth and
  // CurseForge: the catalog shows them installed, and they can be updated.
  // Offline, it happens later (the catalog asks again).
  async adoptPackFiles(id, task) {
    if (!this.content) return;
    if (task) task.progress(0.95, tr('Reconociendo los mods del modpack…'));
    for (const kind of ['mods', 'resourcepacks', 'shaderpacks']) await adoptUnknown({ content: this.content, appConfig: this.appConfig }, id, kind, { check: kind === 'mods' }).catch(() => {});
  }

  async createShell({ name, mcVersion, loader, loaderVersion, group, iconPng, managed, managedType, worlds }) {
    const extra = {};
    if (managed) {
      extra.ManagedPack = true;
      extra.ManagedPackType = managedType;
      extra.ManagedPackID = managed.id || '';
      extra.ManagedPackName = name;
      extra.ManagedPackVersionID = managed.versionId || '';
      extra.ManagedPackVersionName = managed.versionName || '';
    }
    const id = await this.instances.create({ name, group, mcVersion, loader, loaderVersion, imagePng: iconPng, extraSettings: extra, making: { worlds } });
    return id;
  }

  // What a .mrpack says it is, for the question before importing it (a pack
  // opened from the file manager): its name and version, Minecraft and loader,
  // how many files it brings. Text from the pack is cut to a sane length.
  async packInfo(file) {
    const st = await fsp.stat(file).catch(() => null);
    const base = { path: file, file: path.basename(file), size: st ? st.size : 0, valid: false };
    let index = null;
    try {
      const buf = await zip.readEntry(file, 'modrinth.index.json');
      index = buf ? JSON.parse(buf.toString('utf8')) : null;
    } catch {
      index = null;
    }
    if (!index || typeof index !== 'object') return base;
    const cut = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');
    const deps = index.dependencies && typeof index.dependencies === 'object' ? index.dependencies : {};
    let loader = null;
    for (const [k, l] of Object.entries(MR_DEP_TO_LOADER)) if (deps[k]) loader = { id: l, version: cut(deps[k], 40) };
    return {
      ...base,
      valid: true,
      name: cut(index.name, 128) || path.basename(file, path.extname(file)),
      version: cut(index.versionId, 64),
      summary: cut(index.summary, 300),
      mcVersion: cut(deps.minecraft, 40),
      loader,
      files: Array.isArray(index.files) ? index.files.length : 0,
    };
  }

  async installMrpack(file, { task, name, group, icon, managed, managedType = 'modrinth', exclude } = {}) {
    const skip = new Set(exclude || []);
    const index = packupdate.indexOf('modrinth', await zip.readEntry(file, 'modrinth.index.json'));
    const deps = index.dependencies;
    let loader = null;
    let loaderVersion = null;
    for (const [k, l] of Object.entries(MR_DEP_TO_LOADER)) {
      if (deps[k]) {
        loader = l;
        loaderVersion = deps[k];
        break;
      }
    }
    const packName = name || index.name || path.basename(file, '.mrpack');
    const id = await this.createShell({
      name: packName,
      mcVersion: deps.minecraft,
      loader,
      loaderVersion,
      group,
      iconPng: await this.iconPng(icon),
      managed: managed || { id: '', versionId: '', versionName: index.versionId || '' },
      managedType,
      worlds: await worldsIn(file),
    });
    const root = await this.instances.locate(id);
    return this.making(id, root, { task, group }, () => this.fillMrpack(file, { id, root, task, managed, index, skip, packName }));
  }

  // what a .mrpack brings, into its new profile
  async fillMrpack(file, { id, root, task, managed, index, skip, packName }) {
    const game = gameDirOf(root);
    const files = index.files.filter((f) => !(f.env && f.env.client === 'unsupported') && !skip.has(f.path));
    let done = 0;
    const failed = [];
    const deps = Object.keys(index.dependencies);
    const other = deps.find((k) => k !== 'minecraft');
    if (other && !deps.some((k) => MR_DEP_TO_LOADER[k])) failed.push(noLoader(other));
    await http.pool(files, 'downloads', async (f) => {
      const rel = safeRelPath(f.path);
      if (!rel) return void failed.push(badName(f.path));
      try {
        const dest = await resolveRelInside(game, rel);
        await downloadPackFile(f, dest, store.SHARED_DIRS.includes(rel.split(/[\\/]/)[0]));
      } catch (e) {
        failed.push(packupdate.failureOf(rel, e));
      }
      done++;
      if (task) task.progress(0.2 + 0.7 * (done / files.length), tr('Descargando archivos ({done}/{total})', { done, total: files.length }));
    });
    refuseNone(files, failed.filter((f) => f.again));
    if (task) task.progress(0.92, tr('Copiando configuración…'));
    const onSkip = (name) => failed.push(badName(name));
    await zip.extractPrefix(file, 'overrides/', game, { onSkip });
    await zip.extractPrefix(file, 'client-overrides/', game, { onSkip });
    await this.dropExcluded(game, skip, root);
    await this.instances.writeDefaultOptions(game).catch((e) => console.error('default options', e.message));
    await this.recordPack(root, file, managed);
    await this.adoptPackFiles(id, task);
    const keys = await this.packKeys(id, file, ['overrides/', 'client-overrides/'], packName).catch(() => null);
    this.emit('instances:changed', {});
    return { id, failed, blocked: [], keys };
  }

  async installCurseZip(file, { task, name, group, icon, managed, exclude } = {}) {
    const skip = new Set(exclude || []);
    const manifest = packupdate.indexOf('curseforge', await zip.readEntry(file, 'manifest.json'));
    const mc = manifest.minecraft;
    let loader = null;
    let loaderVersion = null;
    const primary = mc.modLoaders.find((l) => l.primary) || mc.modLoaders[0];
    if (primary) {
      const m = /^(neoforge|forge|fabric|quilt)-(.+)$/.exec(primary.id);
      if (m) {
        loader = m[1];
        loaderVersion = m[2];
        // Forge ids are "forge-47.2.0" while some packs use "forge-1.20.1-47.2.0"
        if (/forge$/.test(loader) && loaderVersion.startsWith(`${mc.version}-`)) loaderVersion = loaderVersion.slice(mc.version.length + 1);
      }
    }
    const packName = name || manifest.name || path.basename(file, '.zip');
    const id = await this.createShell({
      name: packName,
      mcVersion: mc.version,
      loader,
      loaderVersion,
      group,
      iconPng: await this.iconPng(icon),
      managed: managed || { id: '', versionId: '', versionName: manifest.version || '' },
      managedType: 'flame',
      worlds: await worldsIn(file),
    });
    const root = await this.instances.locate(id);
    return this.making(id, root, { task, group }, () => this.fillCurse(file, { id, root, task, managed, manifest, skip, packName }));
  }

  // what a CurseForge pack brings, into its new profile
  async fillCurse(file, { id, root, task, managed, manifest, skip, packName }) {
    const game = gameDirOf(root);
    const blocked = [];
    const failed = [];
    const asked = manifest.minecraft.modLoaders.find((l) => l.primary) || manifest.minecraft.modLoaders[0];
    if (asked && asked.id && !(await this.instances.get(id)).loader) failed.push(noLoader(asked.id));
    const entries = manifest.files.filter((f) => f.required !== false && !skip.has(String(f.fileID)));
    if (entries.length) {
      if (!curseforge.hasKey()) {
        failed.push({ title: entries.length === 1 ? tr('1 archivo') : tr('{n} archivos', { n: entries.length }), reason: tr('Para descargar los mods de este modpack necesitas una API key de CurseForge (Ajustes → Addons).') });
      } else {
        if (task) task.progress(0.22, tr('Buscando los archivos…'));
        const files = [];
        for (let i = 0; i < entries.length; i += 500) files.push(...(await curseforge.filesByIds(entries.slice(i, i + 500).map((e) => e.fileID))));
        const mods = [];
        const modIds = [...new Set(files.map((f) => f.projectId))];
        for (let i = 0; i < modIds.length; i += 500) mods.push(...(await curseforge.mods(modIds.slice(i, i + 500))));
        const modById = new Map(mods.map((m) => [String(m.id), m]));
        failed.push(...packupdate.missingFailed(await packupdate.missingOf(entries, files)));
        let done = 0;
        await http.pool(files, 'downloads', async (fv) => {
          const f = fv.files[0];
          const mod = modById.get(fv.projectId);
          try {
            const type = mod ? CLASS_TYPES[mod.classId] || 'mod' : 'mod';
            const folder = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks', world: 'saves' }[type] || 'mods';
            // its author doesn't let other apps download it: another allowed source, or it's fetched later from CurseForge's own page (blocked.js)
            const url = f.url || (await alternativeUrl(fv, f));
            if (url) await this.placeFile({ game, folder, version: fv, mod, url });
            else blocked.push(blockedEntry({ version: fv, file: f, mod, folder: path.join(game, folder), title: mod ? mod.title : f.filename, resume: { kind: 'pack', game, folder, version: fv, mod: mod ? { slug: mod.slug, title: mod.title } : null } }));
          } catch (e) {
            failed.push(packupdate.failureOf((f && f.filename) || fv.name, e));
          }
          done++;
          if (task) task.progress(0.25 + 0.65 * (done / files.length), tr('Descargando mods ({done}/{total})', { done, total: files.length }));
        });
        refuseNone(files, failed.filter((f) => f.again));
      }
    }
    if (task) task.progress(0.92, tr('Copiando configuración…'));
    const { overrides } = manifest;
    await zip.extractPrefix(file, overrides, game, { onSkip: (name) => failed.push(badName(name)) });
    await this.dropExcluded(game, skip, root);
    await this.instances.writeDefaultOptions(game).catch((e) => console.error('default options', e.message));
    await this.recordPack(root, file, managed);
    await this.adoptPackFiles(id, task);
    const keys = await this.packKeys(id, file, [overrides], packName).catch(() => null);
    this.emit('instances:changed', {});
    return { id, blocked, failed, keys };
  }

  // ---------- import local archives ----------
  // Key bindings of a freshly installed modpack. Havi Hub writes the
  // person's own (Ajustes → Minecraft → Teclas) when it creates the profile,
  // but a pack that brings its own options.txt replaces that file. If that
  // file has key bindings (chosen by the pack's author so its mods don't
  // clash), the person chooses whose to use: 'ask' here, then the
  // 'modpack:keys' event; the page answers with instances.applyKeysTo.
  // Otherwise the person's are applied on top of the pack's other options.
  async packKeys(id, file, prefixes, name) {
    if (!this.instances.hasCustomKeys()) return null;
    const names = await zip.listEntries(file);
    if (!prefixes.some((p) => names.includes(`${p}options.txt`))) return null;
    const inst = await this.instances.get(id);
    const text = await fsp.readFile(path.join(gameDirOf(inst.root), 'options.txt'), 'utf8').catch(() => '');
    if (!/^key_/m.test(text)) {
      await this.instances.applyKeysTo(id);
      return 'applied';
    }
    this.emit('modpack:keys', { id, name: name || inst.name });
    return 'ask';
  }

  // The settings of a Prism instance in this archive that would run something
  // on this computer (prism/launchsettings.js); [] for anything else.
  async archiveLaunchSettings(file) {
    const names = await zip.listEntries(file);
    if (names.includes('modrinth.index.json') || names.includes('manifest.json')) return [];
    const cfgEntry = names.filter((n) => /(^|\/)instance\.cfg$/.test(n)).sort((a, b) => a.length - b.length)[0];
    return cfgEntry ? riskyLaunchSettings(await this.archiveCfg(file, cfgEntry)) : [];
  }

  // Its instance.cfg: what the person is asked about and what is imported are
  // this same reading of it
  async archiveCfg(file, entry) {
    const buf = await zip.readEntry(file, entry);
    const cfg = new IniFile(buf ? buf.toString('utf8') : '');
    settleImported(cfg);
    return cfg;
  }

  // launchSettings: 'keep' to keep what archiveLaunchSettings found (the
  // person chose so); otherwise it is taken out.
  // name: the profile's, when the file's says nothing (one received over the network)
  async importArchive(file, { group, launchSettings, name = '' } = {}) {
    const title = tr('Importando {file}', { file: name || path.basename(file) });
    const names = await zip.listEntries(file);
    if (names.includes('modrinth.index.json')) {
      return this.tasks.run(title, { kind: 'modpack' }, (task) => this.installMrpack(file, { task, group }));
    }
    if (names.includes('manifest.json')) {
      return this.tasks.run(title, { kind: 'modpack' }, (task) => this.installCurseZip(file, { task, group }));
    }
    const cfgEntry = names.filter((n) => /(^|\/)instance\.cfg$/.test(n)).sort((a, b) => a.length - b.length)[0];
    if (cfgEntry) {
      return this.tasks.run(title, { kind: 'import' }, async (task) => {
        const prefix = cfgEntry.slice(0, cfgEntry.length - 'instance.cfg'.length);
        const ctx = this.ctxProvider();
        const { primaryInstanceDir } = await ctx.dirs();
        const base = prefix ? prefix.replace(/\/$/, '').split('/').pop() : name || path.basename(file).replace(/\.zip$/i, '');
        const id = await makeUniqueDir(primaryInstanceDir, safeName(base));
        await this.instances.newId(id);
        const root = path.join(primaryInstanceDir, id);
        return this.making(id, root, { task, group }, async () => {
          await unfinished.begin(root, { copy: true });
          task.progress(0.1, tr('Descomprimiendo…'));
          const cfg = await this.archiveCfg(file, cfgEntry);
          // (Havi Hub's own notes about a half done update, its copies… are of
          // the computer they were made on)
          const failed = [];
          await zip.extractPrefix(file, prefix, root, { accept: (rel) => share.importable(rel), onSkip: (name) => failed.push(badName(name)) });
          cfg.remove('uuid');
          // what would run something on this computer stays only if the person said so
          if (launchSettings !== 'keep') dropLaunchSettings(cfg);
          await cfg.save(path.join(root, 'instance.cfg'));
          if (group) await this.instances.setGroup(id, group);
          this.emit('instances:changed', {});
          return { id, blocked: [], failed };
        });
      });
    }
    throw new UserError('No reconozco este archivo. Usa un .mrpack, o un .zip de CurseForge o de Prism.');
  }

  // ---------- export ----------
  // What exportZip leaves out unless asked (personalSettings in launchsettings.js)
  async exportSettings(id) {
    const root = await this.instances.locate(id);
    const cfg = await IniFile.load(path.join(root, 'instance.cfg')).catch(() => null);
    return cfg ? personalSettings(cfg) : [];
  }

  // personalSettings: 'keep' to share this computer's commands, Java and
  // variables as they are; otherwise the exported instance.cfg goes without them.
  // The account it is played with and the person's notes never go
  async exportZip(id, dest, { includeWorlds = true, personalSettings: personal = 'drop', choice, name } = {}) {
    const root = await this.instances.locate(id);
    const gameRel = path.relative(root, gameDirOf(root)).split(path.sep).join('/');
    const skip = [`${gameRel}/logs`, `${gameRel}/crash-reports`, 'natives', `${gameRel}/.cache`, `${gameRel}/backups`];
    if (!includeWorlds) skip.push(`${gameRel}/saves`);
    // what the share dialog chose, inside the game folder
    const picked = share.normalizeChoice(choice) || share.legacyChoice(includeWorlds);
    let inGame = null;
    if (picked) {
      picked.metaOut = await share.metadataOut(gameDirOf(root), picked);
      const out = share.excluder(picked);
      inGame = (rel, e) => {
        if (rel === gameRel) return false;
        if (!rel.startsWith(`${gameRel}/`)) return null;
        return out(rel.slice(gameRel.length + 1), Boolean(e && e.isDirectory()));
      };
    }
    return this.tasks.run(tr('Exportando {name}', { name: id }), { kind: 'export', instanceId: id }, async () => {
      const items = await zip.collectFiles(
        root,
        '',
        (rel, e) => {
          const own = inGame ? inGame(rel, e) : null;
          if (own !== null) return own;
          // (instance.cfg.damaged-…: an old copy of the settings, with everything in it)
          return share.OWN_FOLDERS.test(rel) || rel.startsWith('instance.cfg.') || skip.some((s) => rel === s || rel.startsWith(`${s}/`)) || rel === 'logs.zip' || rel.endsWith('.part') || (!(e && e.isDirectory()) && isCrashDump(rel));
        },
        root,
      );
      const at = items.findIndex((it) => it.name === 'instance.cfg' && it.abs);
      if (at >= 0) {
        const cfg = await IniFile.load(items[at].abs);
        let changed = personal !== 'keep' && dropPersonalSettings(cfg) > 0;
        if (dropOwn(cfg)) changed = true;
        const newName = String(name || '').trim();
        if (newName && newName !== cfg.get('name', '')) {
          cfg.set('name', newName);
          changed = true;
        }
        // Havi Hub's game sandbox is of this computer: never shared
        const wrapper = String(cfg.get('WrapperCommand', '') || '');
        if (hasSandbox(wrapper)) {
          const own = stripSandbox(wrapper);
          if (own) cfg.set('WrapperCommand', own);
          else cfg.remove('WrapperCommand');
          changed = true;
        }
        if (changed) items[at] = { name: 'instance.cfg', buffer: Buffer.from(cfg.toString(), 'utf8') };
      }
      await zip.writeZip(dest, items);
      return dest;
    });
  }

  // CurseForge's own export format ("Export profile" / "Import profile .zip"
  // in the CurseForge app): manifest.json lists the CurseForge files, the
  // rest of the profile goes in overrides/.
  // One file of a CurseForge pack: downloaded into its folder, with the
  // metadata that lets Havi Hub recognize and update it later.
  // fileName: another name for it (the update keeps a mod the person had turned off as name.disabled)
  async placeFile({ game, folder, version: fv, mod, url, fileName }) {
    const f = fv.files[0];
    const from = url || f.url || (await alternativeUrl(fv, f));
    if (!from) throw new UserError('No hay un enlace para descargar {file}', { file: f.filename });
    const get = store.SHARED_DIRS.includes(folder) ? store.download : http.download;
    const withMeta = folder !== 'saves' && this.appConfig.get().writePrismMetadata;
    // (the folders held open meanwhile: the game may be open, gamefs.js hold)
    await gamefs.holding(game, path.join(game, folder), { make: true }, async (h) => {
      const dest = await resolveInside(h.path, fileName || f.filename);
      const put = async (indexDir) => {
        await get(from, dest, { as: path.join(game, folder, path.basename(dest)), hash: f.hashes.sha1 || f.hashes.md5, hashAlgo: f.hashes.sha1 ? 'sha1' : 'md5', allowFile: isCaptured(from) });
        if (!withMeta) return;
        await writeMetadata(indexDir, {
          slug: mod ? mod.slug : f.filename,
          name: mod ? mod.title : f.filename,
          filename: f.filename,
          side: 'both',
          loaders: fv.loaders,
          mcVersions: fv.gameVersions,
          releaseType: fv.type.charAt(0).toUpperCase() + fv.type.slice(1),
          versionNumber: fv.name,
          hash: f.hashes.sha1 || (await hashFile(dest, 'sha1').catch(() => '')),
          hashFormat: 'sha1',
          provider: 'curseforge',
          projectId: fv.projectId,
          fileId: fv.id,
          dependencies: [],
        }).catch(() => {});
      };
      if (!withMeta || folder === 'shaderpacks') return put(h.path);
      return gamefs.holding(game, path.join(game, folder, '.index'), { make: true }, (i) => put(i.path));
    });
  }

  async exportCurseZip(id, dest, { name, version = '1.0.0', author = '', includeWorlds = false, choice, label = 'CurseForge' } = {}) {
    const inst = await this.instances.get(id);
    refuseLoader(inst.loader);
    const game = gameDirOf(inst.root);
    const picked = share.normalizeChoice(choice) || share.legacyChoice(includeWorlds);
    const out = share.excluder(picked);
    return this.tasks.run(tr('Exportando {name} ({format})', { name: inst.name, format: label }), { kind: 'export', instanceId: id }, async (task) => {
      const files = [];
      const listed = [];
      const handled = new Set();
      const unknown = [];
      for (const folder of ['mods', 'resourcepacks', 'shaderpacks']) {
        const dir = path.join(game, folder);
        const meta = await readMetadata(folder === 'shaderpacks' ? dir : path.join(dir, '.index'));
        const byName = new Map([...meta.values()].map((m) => [m.filename.toLowerCase(), m]));
        let ents = [];
        try {
          ents = await fsp.readdir(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const e of ents) {
          if (!e.isFile() || e.name.endsWith('.pw.toml') || out(`${folder}/${e.name}`)) continue;
          const disabled = e.name.toLowerCase().endsWith('.disabled');
          const base = disabled ? e.name.slice(0, -9) : e.name;
          const abs = path.join(dir, e.name);
          const m = byName.get(base.toLowerCase());
          // (one turned off goes as a file, turned off: on the list it would be
          // an optional one, which the launchers don't put in)
          if (disabled) continue;
          if (m && m.provider === 'curseforge' && m.projectId && m.fileId) {
            files.push({ projectID: Number(m.projectId), fileID: Number(m.fileId), required: true });
            listed.push({ name: m.name || base, projectId: m.projectId });
            handled.add(path.resolve(abs));
          } else if (!m || m.provider !== 'curseforge') unknown.push({ abs, base });
        }
      }
      // files added by hand or from Modrinth: the same file on CurseForge? (fingerprint)
      if (unknown.length && curseforge.available()) {
        task.progress(0.2, tr('Buscando los archivos en CurseForge…'));
        try {
          const fps = new Map();
          for (const u of unknown) fps.set(await curseFingerprint(u.abs), u);
          for (const m of await curseforge.fingerprints([...fps.keys()])) {
            const u = fps.get(m.file.files[0].fingerprint);
            if (!u) continue;
            files.push({ projectID: Number(m.projectId), fileID: Number(m.file.id), required: true });
            listed.push({ name: m.file.name || u.base, projectId: m.projectId });
            handled.add(path.resolve(u.abs));
          }
        } catch (e) {
          if (e.code === 'CANCELLED') throw e;
        }
      }
      task.progress(0.45, tr('Creando el archivo…'));
      const all = await zip.collectFiles(game, 'overrides/', (rel, e) => out(rel, Boolean(e && e.isDirectory())) || rel.includes('/.index/') || rel.endsWith('.pw.toml'), game);
      const overrides = all.filter((it) => it.dir || !handled.has(path.resolve(it.abs)));
      // (CurseForge names NeoForge's first versions with their Minecraft)
      const loaderId = inst.loader ? `${inst.loader.id}-${inst.loader.id === 'neoforge' && inst.mcVersion === '1.20.1' ? '1.20.1-' : ''}${inst.loader.version}` : null;
      const manifest = {
        minecraft: { version: inst.mcVersion, modLoaders: loaderId ? [{ id: loaderId, primary: true }] : [] },
        manifestType: 'minecraftModpack',
        manifestVersion: 1,
        name: name || inst.name,
        version,
        author,
        files,
        overrides: 'overrides',
      };
      const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
      const modlist = `<ul>\n${listed.map((l) => `<li><a href="https://www.curseforge.com/projects/${esc(l.projectId)}">${esc(l.name)}</a></li>`).join('\n')}\n</ul>\n`;
      await zip.writeZip(dest, [
        { name: 'manifest.json', buffer: Buffer.from(JSON.stringify(manifest, null, 2)) },
        { name: 'modlist.html', buffer: Buffer.from(modlist) },
        ...overrides,
      ]);
      return dest;
    });
  }

  async exportMrpack(id, dest, { name, version = '1.0.0', summary = '', choice } = {}) {
    const inst = await this.instances.get(id);
    refuseLoader(inst.loader);
    const root = inst.root;
    const game = gameDirOf(root);
    const out = share.excluder(share.normalizeChoice(choice) || share.legacyChoice(false));
    return this.tasks.run(tr('Exportando {name} (.mrpack)', { name: inst.name }), { kind: 'export', instanceId: id }, async (task) => {
      const files = [];
      const overrideItems = [];
      const handled = new Set();
      for (const folder of ['mods', 'resourcepacks', 'shaderpacks']) {
        const dir = path.join(game, folder);
        const meta = await readMetadata(folder === 'shaderpacks' ? dir : path.join(dir, '.index'));
        for (const m of meta.values()) {
          const abs = await resolveInside(dir, m.filename).catch(() => null);
          if (!abs || !(await exists(abs)) || out(`${folder}/${m.filename}`)) continue;
          if (m.provider === 'modrinth' && m.download.url && /^https:\/\/cdn\.modrinth\.com\//.test(m.download.url)) {
            const st = await fsp.stat(abs);
            const hashes = await hashFileMulti(abs, ['sha1', 'sha512']);
            files.push({
              path: `${folder}/${m.filename}`,
              hashes,
              env: { client: 'required', server: m.side === 'client' ? 'unsupported' : 'required' },
              downloads: [m.download.url],
              fileSize: st.size,
            });
            handled.add(path.resolve(abs));
          }
        }
      }
      task.progress(0.4, tr('Creando el archivo…'));
      const all = await zip.collectFiles(game, 'overrides/', (rel, e) => out(rel, Boolean(e && e.isDirectory())) || rel.includes('/.index/') || rel.endsWith('.pw.toml') || rel.endsWith('.disabled'), game);
      for (const it of all) if (!handled.has(path.resolve(it.abs))) overrideItems.push(it);
      const deps = { minecraft: inst.mcVersion };
      if (inst.loader) {
        const key = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' }[inst.loader.id];
        if (key) deps[key] = inst.loader.version;
      }
      const index = { formatVersion: 1, game: 'minecraft', versionId: version, name: name || inst.name, summary, files, dependencies: deps };
      await zip.writeZip(dest, [{ name: 'modrinth.index.json', buffer: Buffer.from(JSON.stringify(index, null, 2)) }, ...overrideItems]);
      return dest;
    });
  }

  // A Technic pack (sharepack.js): the game folder at the top of the zip,
  // and bin/ with what starts the loader
  async exportTechnicZip(id, dest, { choice } = {}) {
    const inst = await this.instances.get(id);
    const game = gameDirOf(inst.root);
    const out = share.excluder(share.normalizeChoice(choice) || share.legacyChoice(false));
    return this.tasks.run(tr('Exportando {name} ({format})', { name: inst.name, format: 'Technic' }), { kind: 'export', instanceId: id }, async (task) => {
      task.progress(0.1, tr('Preparando el cargador…'));
      const ctx = this.ctxProvider();
      const setup = await forgeSetupOf(inst.root, ctx && ctx.dataDir).catch(() => null);
      let bin;
      try {
        bin = await share.technicBin({ mcVersion: inst.mcVersion, loader: inst.loader }, { http, local: setup && setup.installer });
      } catch (e) {
        if (e.code === 'CANCELLED') throw e;
        if (e.code === 'TECHNIC_LOADER') throw new UserError('Technic no puede abrir perfiles con {loader}.', { loader: inst.loader.name || inst.loader.id });
        throw new UserError('No se pudo descargar lo que Technic necesita para {loader}. Revisa tu internet e inténtalo de nuevo.', { loader: inst.loader.name || inst.loader.id });
      }
      task.progress(0.4, tr('Creando el archivo…'));
      const files = await zip.collectFiles(game, '', (rel, e) => out(rel, Boolean(e && e.isDirectory())) || rel === 'bin' || rel.startsWith('bin/') || rel.includes('/.index/') || rel.endsWith('.pw.toml') || rel.endsWith('.disabled'), game);
      await zip.writeZip(dest, [...bin, ...files]);
      return dest;
    });
  }

  // For the official Minecraft Launcher alone (see plainpack.js): the game
  // folder under game/, the loader, and scripts that add the profile.
  async exportPlainZip(id, dest, { choice, name, memoryMb, texts } = {}) {
    const inst = await this.instances.get(id);
    const game = gameDirOf(inst.root);
    const out = share.excluder(share.normalizeChoice(choice) || share.legacyChoice(false));
    const loader = inst.loader || { id: 'vanilla' };
    const label = loader.name || loader.id;
    return this.tasks.run(tr('Exportando {name} ({format})', { name: inst.name, format: 'Minecraft' }), { kind: 'export', instanceId: id }, async (task) => {
      let versionJson = null;
      let installer = null;
      if (loader.id === 'fabric' || loader.id === 'quilt') {
        task.progress(0.1, tr('Preparando el cargador…'));
        try {
          const [bin] = await share.technicBin({ mcVersion: inst.mcVersion, loader }, { http });
          versionJson = JSON.parse(bin.buffer.toString('utf8'));
        } catch (e) {
          if (e.code === 'CANCELLED') throw e;
          throw new UserError('No se pudo descargar lo que necesita {loader}. Revisa tu internet e inténtalo de nuevo.', { loader: label });
        }
      } else if (loader.id === 'forge' || loader.id === 'neoforge') {
        task.progress(0.1, tr('Preparando el cargador…'));
        const ctx = this.ctxProvider();
        const setup = await forgeSetupOf(inst.root, ctx && ctx.dataDir).catch(() => null);
        const local = setup && setup.installer && /installer\.jar$/i.test(setup.installer) && (await exists(setup.installer)) ? setup.installer : '';
        if (local) installer = await fsp.readFile(local);
        else {
          for (const url of plainpack.installerUrls(loader, inst.mcVersion)) {
            try {
              installer = await http.getBuffer(url);
              break;
            } catch (e) {
              if (e.code === 'CANCELLED') throw e;
            }
          }
          if (!installer) throw new UserError('No se pudo descargar lo que necesita {loader}. Revisa tu internet e inténtalo de nuevo.', { loader: label });
        }
      } else if (loader.id && loader.id !== 'vanilla') {
        throw new UserError('El launcher de Minecraft no puede abrir perfiles con {loader}.', { loader: label });
      }
      task.progress(0.4, tr('Creando el archivo…'));
      const own = plainpack.launcherFiles({ name: name || inst.name, mcVersion: inst.mcVersion, loader, memoryMb, versionJson, installer, texts: texts || {} });
      const files = await zip.collectFiles(game, 'game/', (rel, e) => out(rel, Boolean(e && e.isDirectory())) || rel.includes('/.index/') || rel.endsWith('.pw.toml') || rel.endsWith('.disabled') || rel.endsWith('.part'), game);
      await zip.writeZip(dest, [...own.files, ...files]);
      return dest;
    });
  }
}

module.exports = { comparePacks, stemOf, Modpacks, safeRelPath, LOADER_UIDS, readJson, writeJson };
