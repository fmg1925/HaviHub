// Updating an installed modpack (CurseForge or Modrinth) to another of its
// versions, only when the person asks for it. What the pack had and no longer
// has is taken out, what it brings new is downloaded, and its own folders
// (overrides) are copied again. What the person added by hand, the mods they
// pinned (they never change) and what they left out when installing it stay
// as they are; so do their worlds, options.txt and servers.dat. Whatever the
// update replaces or takes out is moved to <profile>/.havihub-pack-backup/,
// one copy (the last update's), so nothing is lost.
//
// The game folder is treated as untrusted (a mod can put links in it): files
// are moved with lstat (a link moves as a link, never what it points to), new
// files are placed through resolveRelInside and the overrides through
// zip.extractPrefix, which refuses links and paths that lead outside.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { modrinth } = require('./modrinth');
const { curseforge, CLASS_TYPES } = require('./curseforge');
const { alternativeUrl, blockedEntry } = require('./blocked');
const store = require('../contentStore');
const zip = require('../util/zip');
const http = require('../util/http');
const { hashFile } = require('../util/hash');
const { readJson, readJsonState, writeJson, writeFileAtomic, stripBom, onDisk } = require('../util/fsx');
const { safeRelPath, resolveRelInside, isInside } = require('../util/safepath');
const { gameDirOf } = require('../prism/instances');
const { readMetadata, readLocks } = require('../prism/content');
const { restoredSettings } = require('../prism/launchsettings');
const { IniFile } = require('../util/ini');
const gamefs = require('../util/gamefs');
const { UserError, tr, textOf } = require('../../shared/usertext');

const RECORD = '.havihub-pack.json'; // what the installed version of the pack placed
const EXCLUDED = '.havihub-pack-excluded.json'; // what the person left out when installing it
const BACKUP = '.havihub-pack-backup';
const FINISHED = '.havihub-done.json'; // inside a backup: its update ended well
const MR_DEP_TO_LOADER = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' };
const TYPE_FOLDER = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks', world: 'saves' };
const INDEXED = { mods: '.index', resourcepacks: '.index', datapacks: '.index', shaderpacks: '' };
// mods, resource packs and shaders a pack carries in its own folders (overrides)
const OWN_CONTENT = /^(mods|resourcepacks|shaderpacks)\/[^/]+\.(jar|zip)$/i;
// the person's own, even if the pack brings them
const KEEP_IF_THERE = /^(options\.txt|optionsof\.txt|optionsshaders\.txt|servers\.dat|servers\.dat_old)$/i;
const sourceOf = (managed) => (managed.type === 'flame' ? 'curseforge' : managed.type === 'packwiz' ? 'packwiz' : 'modrinth');
const low = (s) => String(s).toLowerCase();
const fileKey = (rel) => (process.platform === 'win32' ? low(rel) : rel);

// ---------- what a pack file holds ----------
// The list of what a pack brings (modrinth.index.json, or CurseForge's
// manifest.json), whatever wrote it: an error the person understands when it
// isn't one, and what is read of it later always there, of its kind.
function indexOf(format, buf) {
  const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const objects = (l) => (Array.isArray(l) ? l : []).filter(isObject);
  const text = (v) => (typeof v === 'string' ? v : '');
  let index = null;
  try {
    index = JSON.parse(stripBom(buf.toString('utf8')));
  } catch {
    /* none, or not a list */
  }
  const fine = isObject(index) && (index.files === undefined || index.files === null || Array.isArray(index.files));
  if (format === 'modrinth') {
    if (!fine) throw new UserError('Ese archivo no es un modpack de Modrinth');
    return { ...index, name: text(index.name), files: objects(index.files), dependencies: Object.fromEntries(Object.entries(isObject(index.dependencies) ? index.dependencies : {}).filter(([, v]) => text(v))) };
  }
  if (!fine) throw new UserError('Ese archivo no es un modpack de CurseForge');
  const mc = isObject(index.minecraft) ? index.minecraft : {};
  // overrides: the folder of its own files, with its "/"
  return { ...index, name: text(index.name), files: objects(index.files), minecraft: { ...mc, version: text(mc.version), modLoaders: objects(mc.modLoaders) }, overrides: String(index.overrides || 'overrides').replace(/\/?$/, '/') };
}

// { format, mcVersion, loader, loaderVersion, files: [{ rel, key, projectId,
// sha1, folder, place(dest), blocked }], overrides: [rel], prefixes, missing }
// missing: the files it lists that CurseForge no longer gives (missingOf)
async function planOf(pack, { resolve = true } = {}) {
  const names = await zip.listEntries(pack.file);
  if (pack.format === 'modrinth') {
    const index = indexOf('modrinth', await zip.readEntry(pack.file, 'modrinth.index.json'));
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
    const files = [];
    for (const f of index.files) {
      if (f.env && f.env.client === 'unsupported') continue;
      const rel = safeRelPath(f.path);
      if (!rel) continue;
      const hashes = f.hashes || {};
      files.push({ rel, key: f.path, sha1: typeof hashes.sha1 === 'string' ? low(hashes.sha1) : '', folder: rel.split('/')[0], projectId: '', source: f });
    }
    const prefixes = ['overrides/', 'client-overrides/'];
    return { format: 'modrinth', mcVersion: deps.minecraft, loader, loaderVersion, files, overrides: overridesOf(names, prefixes), prefixes };
  }
  const manifest = indexOf('curseforge', await zip.readEntry(pack.file, 'manifest.json'));
  const mc = manifest.minecraft;
  let loader = null;
  let loaderVersion = null;
  const primary = mc.modLoaders.find((l) => l.primary) || mc.modLoaders[0];
  if (primary) {
    const m = /^(neoforge|forge|fabric|quilt)-(.+)$/.exec(primary.id);
    if (m) {
      loader = m[1];
      loaderVersion = m[2];
      if (/forge$/.test(loader) && loaderVersion.startsWith(`${mc.version}-`)) loaderVersion = loaderVersion.slice(mc.version.length + 1);
    }
  }
  const wanted = manifest.files.filter((f) => f.required !== false && f.fileID);
  const files = [];
  let missing = [];
  if (wanted.length && resolve) {
    if (!curseforge.hasKey()) throw new UserError('Para actualizar este modpack necesitas una API key de CurseForge (Ajustes → Addons).');
    const found = [];
    for (let i = 0; i < wanted.length; i += 500) found.push(...(await curseforge.filesByIds(wanted.slice(i, i + 500).map((e) => e.fileID))));
    const modIds = [...new Set(found.map((f) => f.projectId))];
    const mods = [];
    for (let i = 0; i < modIds.length; i += 500) mods.push(...(await curseforge.mods(modIds.slice(i, i + 500))));
    const modById = new Map(mods.map((m) => [String(m.id), m]));
    missing = await missingOf(wanted, found);
    for (const fv of found) {
      const f = fv.files[0];
      if (!f || !f.filename) continue;
      const mod = modById.get(String(fv.projectId));
      const folder = TYPE_FOLDER[mod ? CLASS_TYPES[mod.classId] || 'mod' : 'mod'] || 'mods';
      const rel = safeRelPath(`${folder}/${f.filename}`);
      if (!rel || rel.split('/').length !== 2) continue;
      files.push({ rel, key: String(fv.id), sha1: f.hashes && f.hashes.sha1 ? low(f.hashes.sha1) : '', folder, projectId: String(fv.projectId), version: fv, mod });
    }
  }
  const prefixes = [manifest.overrides];
  return { format: 'curseforge', mcVersion: mc.version, loader, loaderVersion, files, overrides: overridesOf(names, prefixes), prefixes, manifestFiles: wanted, missing };
}

// The files a CurseForge pack lists that were not among those it gave (their
// authors took them out): [{ projectId, title }]
async function missingOf(wanted, found) {
  const have = new Set(found.map((f) => String(f.id)));
  const out = wanted.filter((f) => !have.has(String(f.fileID))).map((f) => ({ projectId: String(f.projectID || ''), title: `CurseForge ${f.projectID || f.fileID}` }));
  if (!out.length) return out;
  const mods = await curseforge.mods([...new Set(out.map((m) => m.projectId).filter((id) => /^\d+$/.test(id)))]).catch(() => []);
  for (const m of out) m.title = (mods.find((x) => x.id === m.projectId) || m).title || m.title;
  return out;
}
const missingFailed = (missing) => missing.map((m) => ({ title: m.title, reason: tr('CurseForge ya no tiene este archivo') }));

function overridesOf(names, prefixes) {
  const out = new Set();
  for (const n of names) {
    if (/[/\\]$/.test(n)) continue;
    const prefix = prefixes.find((p) => n.startsWith(p));
    if (!prefix) continue;
    const rel = safeRelPath(n.slice(prefix.length));
    if (rel) out.add(rel);
  }
  return [...out];
}

// Modrinth: which project each file is (by its hash), for what the person
// pinned or left out. Best effort: without it, files are matched by path.
async function fillProjects(files) {
  const need = files.filter((f) => !f.projectId && f.sha1);
  if (!need.length) return;
  try {
    const hashes = [...new Set(need.map((f) => f.sha1))];
    const byHash = {};
    for (let i = 0; i < hashes.length; i += 500) Object.assign(byHash, await modrinth.versionsByHash(hashes.slice(i, i + 500), 'sha1'));
    for (const f of need) if (byHash[f.sha1]) f.projectId = String(byHash[f.sha1].projectId);
  } catch (e) {
    if (e && e.code === 'CANCELLED') throw e;
  }
}

// ---------- helpers on the profile ----------
async function lstatOf(p) {
  return fsp.lstat(p).catch(() => null);
}

// Moves a file (or link), as it is, over what is at `to`. Between two disks
// (the game folder can be a link to another one) the copy is made whole beside
// `to` first, so neither place is ever left with half of it.
async function move(from, to) {
  try {
    await http.putInPlace(from, to);
    return;
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
  }
  const tmp = `${to}.${crypto.randomBytes(6).toString('hex')}.part`;
  try {
    const st = await fsp.lstat(from);
    if (st.isSymbolicLink()) await fsp.symlink(await fsp.readlink(from), tmp);
    else {
      await fsp.copyFile(from, tmp, 1 /* COPYFILE_EXCL */);
      await onDisk(tmp);
    }
    await fsp.rename(tmp, to);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  await fsp.rm(from, { force: true });
}

// a file's name without its version: "sodium-fabric-0.6.1+mc1.21.jar" → "sodium-fabric"
const stemOf = (file) =>
  String(file || '')
    .toLowerCase()
    .replace(/\.disabled$/, '')
    .replace(/\.(jar|zip|litemod)$/, '')
    .replace(/[-_+ ]v?\d.*$/, '');
const stemKey = (rel) => `${rel.split('/')[0]}|${stemOf(rel.split('/').pop())}`;

// a file (or link) of the game folder moved, as it is, into the backup
async function moveToBackup(game, backup, rel) {
  const from = path.join(game, ...rel.split('/'));
  if (!isInside(from, game)) return false;
  // its folder must really be in the game folder (not a link to somewhere else)
  if (!(await gamefs.safeDir(game, path.dirname(from)))) return false;
  const st = await lstatOf(from);
  if (!st || st.isDirectory()) return false;
  const to = path.join(backup, ...rel.split('/'));
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await move(from, to);
  return true;
}

// pinned files and the metadata of each folder, by file name (lowercase)
async function folderInfo(game, folder) {
  const dir = path.join(game, folder);
  const indexDir = INDEXED[folder] ? path.join(dir, INDEXED[folder]) : dir;
  const meta = await readMetadata(indexDir).catch(() => new Map());
  const pinned = await readLocks(indexDir, { strict: true });
  for (const [name, m] of meta) if (m.lockUpdate) pinned.add(name);
  return { meta, pinned };
}

async function sameHash(file, sha1, game) {
  if (!sha1) return false;
  if (game && !(await gamefs.safeDir(game, path.dirname(file)))) return false;
  const st = await lstatOf(file);
  if (!st || !st.isFile()) return false;
  return low(await hashFile(file, 'sha1').catch(() => '')) === sha1;
}

// ---------- the versions to choose from ----------
// newest first: { id, name, date, type, mcVersions, current }
async function versionsOf(managed) {
  // packwiz: only the version published now (its index's hash), and the installed one
  if (sourceOf(managed) === 'packwiz') {
    const head = await require('./packwiz').readHead(managed.id);
    const now = { id: head.indexHash, name: head.version || head.indexHash.slice(0, 8), date: null, type: 'release', changelog: tr('packwiz no trae notas de la versión: mira qué cambia en el perfil.'), mcVersions: head.mcVersion ? [head.mcVersion] : [], current: head.indexHash === String(managed.versionId) };
    // (the installed one's Minecraft is not known from here: none, rather than a wrong one)
    return now.current ? [now] : [now, { id: String(managed.versionId), name: managed.versionName || '', date: null, type: 'release', mcVersions: null, current: true }];
  }
  if (sourceOf(managed) === 'curseforge') {
    if (!curseforge.hasKey()) throw new UserError('Para actualizar este modpack necesitas una API key de CurseForge (Ajustes → Addons).');
    const list = [];
    for (let index = 0; index < 200; index += 50) {
      const page = await curseforge.files(managed.id, { pageSize: 50, index });
      list.push(...page);
      if (page.length < 50) break;
    }
    return list
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
      .map((v) => ({ id: String(v.id), name: v.name, date: v.date, type: v.type, mcVersions: v.gameVersions, current: String(v.id) === String(managed.versionId) }));
  }
  const list = await modrinth.versions(managed.id, {});
  return list
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .map((v) => ({ id: v.id, name: v.versionNumber || v.name, date: v.date, type: v.type, mcVersions: v.gameVersions, current: v.id === managed.versionId }));
}

// The update a managed profile has: the newest version (of the same kind:
// a release unless it already plays a beta or alpha) newer than its own.
async function checkUpdate(managed) {
  if (!managed || !managed.id) return null;
  const versions = await versionsOf(managed);
  const at = versions.findIndex((v) => v.current);
  const mine = at >= 0 ? versions[at] : null;
  const rank = { release: 0, beta: 1, alpha: 2 };
  const allowed = mine ? rank[mine.type] || 0 : 0;
  const newer = at >= 0 ? versions.slice(0, at) : versions;
  // for the same Minecraft as the installed one: moving the profile to
  // another Minecraft is a choice the person makes in the list, never offered
  const sameGame = (v) => !mine || !(mine.mcVersions || []).length || (v.mcVersions || []).some((g) => mine.mcVersions.includes(g));
  const latest = newer.find((v) => (rank[v.type] || 0) <= allowed && sameGame(v)) || null;
  return { latest, current: mine, known: at >= 0, versions: versions.slice(0, 60) };
}

// ---------- the update ----------
// It goes in two steps, so a profile is never left half done:
//   1. everything the new version brings is downloaded aside, into
//      <profile>/.havihub-pack-update/new. If a download fails (or the person
//      cancels), that folder goes and the profile is exactly as it was.
//   2. only then the profile changes: old files to the backup, new ones in,
//      the pack's own folders copied, Minecraft and its loader set. Every
//      move is written down in <profile>/.havihub-pack-update/journal.json as
//      it happens; if anything fails, it is all undone. If Havi Hub closes in
//      the middle, recover() undoes it the next time (see below).
const WORK = '.havihub-pack-update';

async function update(mp, id, versionId, task) {
  const inst = await mp.instances.get(id);
  const managed = inst && inst.managed;
  if (!managed || !managed.id) throw new UserError('Este perfil no es un modpack de CurseForge o Modrinth');
  const source = sourceOf(managed);
  const root = inst.root;
  const game = gameDirOf(root);
  // one left half done by an earlier run is undone first
  await recover(root);

  // the new version, then what the installed one placed
  const pack = await mp.fetchPack({ source, projectId: managed.id, versionId }, task, { own: true });
  const cleanup = [pack];
  const work = path.join(root, WORK);
  try {
    // packwiz: files whose description didn't download would look like files it no longer has
    const skipped = (pack.skipped || []).filter((s) => s.reason !== 'server');
    refuseFailed(skipped.filter((s) => s.passing).map((s) => ({ title: s.path.split('/').pop().replace(/\.pw\.toml$/, '') })));
    const next = await planOf(pack);
    if (task) task.progress(0.2, tr('Comparando con la versión instalada…'));
    let before = await readJson(path.join(root, RECORD), null);
    if (!before || String(before.versionId) !== String(managed.versionId) || !Array.isArray(before.files)) {
      if (!managed.versionId) throw new UserError('No se sabe qué versión del modpack tienes: actualizar no sería seguro');
      let old;
      try {
        old = await mp.fetchPack({ source, projectId: managed.id, versionId: managed.versionId }, null, { own: true });
      } catch (e) {
        if (e && e.code === 'CANCELLED') throw e;
        throw new UserError('No se pudo leer la versión instalada del modpack: actualizar no sería seguro');
      }
      cleanup.push(old);
      const oldPlan = await planOf(old);
      before = { versionId: managed.versionId, files: oldPlan.files.map((f) => ({ rel: f.rel, sha1: f.sha1, projectId: f.projectId, key: f.key })), overrides: oldPlan.overrides };
    }
    const oldFiles = before.files.map((f) => (typeof f === 'string' ? { rel: f } : f)).filter((f) => f && safeRelPath(f.rel));
    const oldOverrides = (before.overrides || []).filter((r) => typeof r === 'string' && safeRelPath(r));

    // what the person left out when installing (by project when it can be told)
    const excludedKeys = new Set(((await readJson(path.join(root, EXCLUDED), [])) || []).filter((x) => typeof x === 'string'));
    const oldJars = oldOverrides.filter((rel) => OWN_CONTENT.test(rel));
    const nextJars = next.overrides.filter((rel) => OWN_CONTENT.test(rel));
    const folders = [...new Set([...oldFiles.map((f) => f.rel), ...next.files.map((f) => f.rel), ...oldJars, ...nextJars].map((rel) => rel.split('/')[0]))].filter((f) => f in INDEXED);
    const info = new Map();
    for (const folder of folders) info.set(folder, await folderInfo(game, folder));
    const pinnedRel = (rel) => {
      const [folder, name] = rel.split('/');
      const fi = info.get(folder);
      return Boolean(fi && name && (fi.pinned.has(low(name)) || fi.pinned.has(low(name.replace(/\.disabled$/i, '')))));
    };
    const metaProject = (rel) => {
      const [folder, name] = rel.split('/');
      const fi = info.get(folder);
      const m = fi && name ? fi.meta.get(low(name.replace(/\.disabled$/i, ''))) : null;
      return m && m.projectId ? String(m.projectId) : '';
    };
    for (const f of oldFiles) if (!f.projectId) f.projectId = metaProject(f.rel);
    // the ones the person turned off
    const isOffNow = async (rel) => !(await lstatOf(path.join(game, ...rel.split('/')))) && Boolean(await lstatOf(path.join(game, ...`${rel}.disabled`.split('/'))));
    const off = new Set();
    for (const f of oldFiles) if (await isOffNow(f.rel)) off.add(f.rel);
    // the same for the ones it carried in its own folders, known only by their
    // names: every one of that name was turned off (left out, pinned)
    const oldNamed = (rel, is) => {
      const those = oldJars.filter((o) => stemKey(o) === stemKey(rel));
      return those.length > 0 && those.every(is);
    };
    const offJars = new Set();
    for (const rel of [...oldJars, ...nextJars]) if (await isOffNow(rel)) offJars.add(rel);
    const outJar = (rel) => excludedKeys.has(`o:${rel}`) || (!oldJars.includes(rel) && oldNamed(rel, (o) => excludedKeys.has(`o:${o}`)));
    // installed by the person from the platforms, a newer version of one of the pack's too
    const packRels = new Set([...oldFiles.map((f) => f.rel), ...oldOverrides].map(fileKey));
    const own = [];
    for (const [folder, fi] of info) {
      for (const m of fi.meta.values()) {
        const rel = safeRelPath(`${folder}/${m.filename}`);
        if (!rel || packRels.has(fileKey(rel))) continue;
        const on = await lstatOf(path.join(game, ...rel.split('/')));
        if (on || (await isOffNow(rel))) own.push({ rel, on: Boolean(on), meta: m, projectId: m.provider === next.format && m.projectId ? String(m.projectId) : '' });
      }
    }
    const needProjects = excludedKeys.size || off.size || own.some((o) => o.projectId) || oldFiles.some((f) => pinnedRel(f.rel) || pinnedRel(`${f.rel}.disabled`));
    if (needProjects && next.format === 'modrinth') await fillProjects([...oldFiles, ...next.files]);
    const excludedProjects = new Set(oldFiles.filter((f) => excludedKeys.has(f.key) || excludedKeys.has(f.rel)).map((f) => f.projectId).filter(Boolean));

    // what of the installed version stays, goes or is replaced
    const nextByRel = new Map(next.files.map((f) => [fileKey(f.rel), f]));
    const kept = [];
    const keptProjects = new Set();
    const keptRels = new Set();
    const keptOld = []; // those files, for the next update to know them as the pack's
    const gone = new Set((next.missing || []).map((m) => m.projectId));
    // (packwiz: the ones it lists that can't be downloaded from here, by their names)
    const goneStems = new Set(skipped.flatMap((s) => [s.path.replace(/\.pw\.toml$/, ''), ...(s.name ? [`${s.path.split('/')[0]}/${s.name}`] : [])]).map(stemKey));
    const keptStems = new Set(oldJars.filter((rel) => pinnedRel(rel) || pinnedRel(`${rel}.disabled`)).map(stemKey)); // (pinned, of the pack's own folders)
    const wasDisabled = new Set(); // projects (or paths) the person had turned off
    const toBackup = []; // paths in the game folder
    // the metadata of a file goes with it
    const metaToBackup = (m) => {
      if (m && m.metaFile && isInside(m.metaFile, game)) toBackup.push(path.relative(game, m.metaFile).split(path.sep).join('/'));
    };
    for (const f of oldFiles) {
      const abs = path.join(game, ...f.rel.split('/'));
      const isOn = await lstatOf(abs);
      const isOff = await lstatOf(`${abs}.disabled`);
      if (!isOn && !isOff) continue;
      if (isOff && !isOn) {
        if (f.projectId) wasDisabled.add(f.projectId);
        wasDisabled.add(fileKey(f.rel));
        // offline: by its name, when every file of that name was off
        if (oldFiles.every((o) => stemKey(o.rel) !== stemKey(f.rel) || off.has(o.rel))) wasDisabled.add(stemKey(f.rel));
      }
      if (pinnedRel(f.rel) || (isOff && pinnedRel(`${f.rel}.disabled`))) {
        kept.push(f.rel.split('/').pop());
        if (f.projectId) keptProjects.add(f.projectId);
        keptRels.add(fileKey(f.rel));
        keptOld.push(f);
        continue;
      }
      // the new version lists it and CurseForge no longer gives it: the one it has stays
      if ((f.projectId && gone.has(f.projectId)) || goneStems.has(stemKey(f.rel))) {
        kept.push(f.rel.split('/').pop());
        keptRels.add(fileKey(f.rel));
        keptOld.push(f);
        continue;
      }
      const same = nextByRel.get(fileKey(f.rel));
      if (same && isOn && (await sameHash(abs, same.sha1, game))) {
        keptRels.add(fileKey(f.rel)); // unchanged: stays as it is
        continue;
      }
      if (isOn) toBackup.push(f.rel);
      if (isOff) toBackup.push(`${f.rel}.disabled`);
      const [folder, name] = f.rel.split('/');
      const fi = info.get(folder);
      metaToBackup(fi && name ? fi.meta.get(low(name)) : null);
    }
    const isLeftOut = (f) => Boolean(f.projectId && excludedProjects.has(f.projectId)) || excludedKeys.has(f.key) || excludedKeys.has(f.rel) || oldNamed(f.rel, (o) => excludedKeys.has(`o:${o}`));
    // two versions of a mod stop the game: the pack's goes in, and the one the
    // person had put in its place goes to the backup, unless it is pinned
    for (const o of own) {
      const listed = o.projectId && next.files.find((f) => f.projectId === o.projectId && !isLeftOut(f));
      // (a mod of the pack's own folders: by its name, when the pack's is not there any more)
      const carried = !listed && o.rel.startsWith('mods/') && oldNamed(o.rel, () => true) && nextJars.some((rel) => stemKey(rel) === stemKey(o.rel) && !outJar(rel));
      if (carried && (await Promise.all(oldJars.filter((r) => stemKey(r) === stemKey(o.rel)).map(async (r) => (await isOffNow(r)) || (await lstatOf(path.join(game, ...r.split('/'))))))).some(Boolean)) continue;
      if (!listed && !carried) continue;
      if (pinnedRel(o.rel) || pinnedRel(`${o.rel}.disabled`)) {
        kept.push(o.rel.split('/').pop());
        if (listed) keptProjects.add(o.projectId);
        else keptStems.add(stemKey(o.rel));
        continue;
      }
      if (!o.on) wasDisabled.add(listed ? o.projectId : stemKey(o.rel));
      toBackup.push(o.on ? o.rel : `${o.rel}.disabled`);
      metaToBackup(o.meta);
    }
    // mods, resource packs and shaders the old version carried in its own folders and the new one no longer does
    const nextOverrides = new Set(next.overrides.map(fileKey));
    for (const rel of oldOverrides) {
      if (nextOverrides.has(fileKey(rel))) continue;
      if (!OWN_CONTENT.test(rel)) continue;
      if (pinnedRel(rel)) continue;
      toBackup.push(rel, `${rel}.disabled`);
    }
    const todo = next.files.filter((f) => {
      if (keptRels.has(fileKey(f.rel))) return false;
      if (f.projectId && keptProjects.has(f.projectId)) return false;
      return !isLeftOut(f);
    });
    const isOffJar = (rel) => offJars.has(rel) || (!oldJars.includes(rel) && oldNamed(rel, (o) => offJars.has(o)));

    // 1. everything new, downloaded aside: the profile is not touched yet
    await fsp.rm(work, { recursive: true, force: true });
    const staging = path.join(work, 'new');
    await fsp.mkdir(staging, { recursive: true });
    const failed = [];
    const still = [];
    const blocked = [];
    let done = 0;
    await http.pool(todo, 'downloads', async (f) => {
      try {
        const wasOff = wasDisabled.has(fileKey(f.rel)) || (f.projectId ? wasDisabled.has(f.projectId) : false) || (!f.projectId && wasDisabled.has(stemKey(f.rel))) || isOffJar(f.rel);
        const rel = wasOff ? `${f.rel}.disabled` : f.rel;
        if (next.format === 'modrinth') {
          await mp.downloadPackFile(f.source, await resolveRelInside(staging, rel), store.SHARED_DIRS.includes(f.folder));
        } else {
          const file = f.version.files[0];
          const url = file.url || (await alternativeUrl(f.version, file));
          if (!url) {
            blocked.push(blockedEntry({ version: f.version, file, mod: f.mod, folder: path.join(game, f.folder), title: f.mod ? f.mod.title : file.filename, resume: { kind: 'pack', game, folder: f.folder, version: f.version, off: wasOff, mod: f.mod ? { slug: f.mod.slug, title: f.mod.title } : null } }));
          } else {
            await mp.placeFile({ game: staging, folder: f.folder, version: f.version, mod: f.mod, url, fileName: path.basename(rel) });
          }
        }
      } catch (e) {
        if (e && e.code === 'CANCELLED') throw e;
        const failure = failureOf(f.rel.split('/').pop(), e);
        // the same version again, for what was missing: what does come is put in
        const lacked = String(pack.managed.versionId) === String(managed.versionId) && !(await lstatOf(path.join(game, ...f.rel.split('/')))) && !(await isOffNow(f.rel));
        (lacked ? still : failed).push(failure);
      }
      done++;
      if (task) task.progress(0.25 + 0.6 * (done / Math.max(1, todo.length)), tr('Descargando archivos ({done}/{total})', { done, total: todo.length }));
    });
    refuseFailed(failed.length ? [...failed, ...still] : still.length === todo.length ? still : []);

    // 2. the profile changes, every step written down so it can be undone
    if (task) task.progress(0.88, tr('Aplicando la actualización…'));
    const backup = path.join(root, BACKUP);
    // the backup of the update before this one is kept too, once
    if (await lstatOf(backup)) {
      await fsp.rm(`${backup}.old`, { recursive: true, force: true }).catch(() => {});
      await fsp.rename(backup, `${backup}.old`).catch(() => fsp.rm(backup, { recursive: true, force: true }));
    }
    await fsp.mkdir(backup, { recursive: true });
    const journal = { moved: [], added: [], cfg: null, pack: null };
    // (on the disk before anything moves: after a power cut it is what puts the profile back)
    const save = () => writeJson(path.join(work, 'journal.json'), journal, 0, { durable: true });
    journal.cfg = await fsp.readFile(path.join(root, 'instance.cfg'), 'utf8').catch(() => null);
    journal.pack = await fsp.readFile(path.join(root, 'mmc-pack.json'), 'utf8').catch(() => null);
    // Everything that will change is written down before anything does: undo()
    // looks at the backup to know which of it had happened.
    const staged = await filesUnder(staging);
    const there = async (rel) => {
      const st = await lstatOf(path.join(game, ...rel.split('/')));
      return Boolean(st) && !st.isDirectory();
    };
    // the pack's own folders, over the profile: worlds already there,
    // options.txt and servers.dat stay
    const wanted = async (rel) => {
      if (KEEP_IF_THERE.test(rel) && (await lstatOf(path.join(game, ...rel.split('/'))))) return false;
      const [first, world] = rel.split('/');
      if (low(first) === 'saves' && rel.split('/').length > 2 && (await lstatOf(path.join(game, 'saves', world)))) return false;
      if (!OWN_CONTENT.test(rel)) return true;
      // (nor what the person left out, or a version next to one they pinned)
      return !pinnedRel(rel) && !outJar(rel) && !keptStems.has(stemKey(rel));
    };
    // each one and the name it goes in with: a mod that was off stays off
    const placing = new Map();
    for (const rel of next.overrides) {
      if (await wanted(rel)) placing.set(rel, OWN_CONTENT.test(rel) && !(await there(rel)) && (isOffJar(rel) || wasDisabled.has(stemKey(rel))) ? `${rel}.disabled` : rel);
    }
    journal.moved = [];
    for (const rel of new Set([...toBackup, ...staged, ...placing.values()])) if (await there(rel)) journal.moved.push(rel);
    journal.added = [...new Set([...staged, ...placing.values()])];
    await save();
    const planned = new Set(journal.moved.map(fileKey));
    const moved = new Set();
    const placed = new Set();
    const toBackupNow = async (rel) => {
      const k = fileKey(rel);
      if (moved.has(k) || placed.has(k) || !(await there(rel))) return false;
      if (!planned.has(k)) {
        planned.add(k);
        journal.moved.push(rel);
        await save();
      }
      if (!(await moveToBackup(game, backup, rel))) return false;
      moved.add(k);
      return true;
    };
    let removed = 0;
    try {
      for (const rel of toBackup) if (await toBackupNow(rel)) removed++;
      // what was downloaded, into its place (anything else under that name goes to the backup)
      for (const rel of staged) {
        const dest = await resolveRelInside(game, rel);
        await toBackupNow(rel);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        if (!(await gamefs.safeDir(game, path.dirname(dest)))) continue;
        await move(path.join(staging, ...rel.split('/')), dest);
        placed.add(fileKey(rel));
      }
      const accept = async (rel) => {
        const as = placing.get(rel);
        if (!as) return false;
        await toBackupNow(as);
        placed.add(fileKey(as));
        return as;
      };
      for (const prefix of next.prefixes) await zip.extractPrefix(pack.file, prefix, game, { accept });

      // the last moment to cancel: from here on it is done
      if (task) {
        task.check();
        task.set({ cancelable: false });
      }

      // Minecraft and its loader, as the new version asks
      const loaderNow = inst.loader ? inst.loader.id : null;
      const loaderVNow = inst.loader ? inst.loader.version : null;
      if ((next.mcVersion && next.mcVersion !== inst.mcVersion) || (next.loader || null) !== loaderNow || (next.loader && next.loaderVersion !== loaderVNow)) {
        await mp.instances.setVersion(id, { mcVersion: next.mcVersion || inst.mcVersion, loader: next.loader || 'vanilla', loaderVersion: next.loaderVersion });
      }
      await mp.instances.setSettings(id, { ManagedPackVersionID: String(pack.managed.versionId || ''), ManagedPackVersionName: pack.managed.versionName || '' });
    } catch (e) {
      await undo(root, journal).catch((u) => console.error('pack update undo', u.message));
      throw e;
    }
    // done: nothing to undo any more (the journal first, and for sure: with it,
    // the next start would take all this back, and what was played since)
    await forgetJournal(work);
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    await writeRecord(root, pack.managed.versionId, next, keptOld);
    // what was left out stays left out (under the new version's names)
    if (excludedKeys.size) {
      const keys = next.files.filter((f) => (f.projectId && excludedProjects.has(f.projectId)) || excludedKeys.has(f.key)).map((f) => f.key);
      for (const k of excludedKeys) if (String(k).startsWith('o:')) keys.push(k);
      for (const rel of nextJars) if (outJar(rel)) keys.push(`o:${rel}`);
      await writeJson(path.join(root, EXCLUDED), [...new Set(keys)]).catch(() => {});
    }
    // an empty backup is taken out; the rest is marked: nothing in it is missing from the profile
    const left = await fsp.readdir(backup).catch(() => []);
    if (left.length) await writeJson(path.join(backup, FINISHED), {}).catch(() => {});
    else await fsp.rm(backup, { recursive: true, force: true }).catch(() => {});
    // the new version's files, recognized on the platforms (adopt.js)
    if (mp.adoptPackFiles) await mp.adoptPackFiles(id, task).catch(() => {});
    mp.emit('instances:changed', {});
    return withRetry({ id, from: managed.versionName || '', to: pack.managed.versionName || '', added: todo.length - still.length, removed, kept, failed: [...missingFailed(next.missing || []), ...skipped.map((s) => ({ title: s.path, reason: s.reason })), ...still], blocked, backup: left.length ? BACKUP : null }, pack.managed);
  } finally {
    // the downloads that were not used (a failed or cancelled update)
    if (!(await lstatOf(path.join(work, 'journal.json')))) await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    for (const p of cleanup) await mp.dropPack(p);
  }
}

// A file of a pack that didn't download, for the list the person gets:
// again: it may come if it is asked for again (the connection, a busy server).
// A full disk stops it all: nothing else would fit either.
function failureOf(title, e) {
  if (e && e.code === 'ENOSPC') throw new UserError('No hay espacio suficiente en el disco para instalar el modpack.');
  const lasting = (e instanceof UserError && !e.code) || [403, 404, 410].includes(e && e.status);
  return { title, reason: textOf(e), ...(lasting ? {} : { again: true }) };
}
// what an install or an update gives back, with the version to ask for again
const withRetry = (r, managed) => (managed && managed.id && managed.versionId && r.failed.some((f) => f.again) ? { ...r, retry: String(managed.versionId) } : r);

// something didn't download: nothing of the profile has changed yet, nor will it
function refuseFailed(failed) {
  if (!failed.length) return;
  if (failed.length === 1) throw new UserError('No se pudo descargar 1 archivo ({list}). El perfil quedó como estaba: prueba más tarde', { list: failed[0].title });
  const list = failed.slice(0, 5).map((f) => f.title).join(', ') + (failed.length > 5 ? '…' : '');
  throw new UserError('No se pudieron descargar {n} archivos ({list}). El perfil quedó como estaba: prueba más tarde', { n: failed.length, list });
}

// every file (or link) under a folder, as "a/b/c" paths
async function filesUnder(dir, prefix = '') {
  const out = [];
  for (const ent of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...(await filesUnder(path.join(dir, ent.name), rel)));
    else out.push(rel);
  }
  return out;
}

// Undo an update that did not finish: what it put in goes, what it moved to
// the backup comes back, instance.cfg and mmc-pack.json as they were. Done
// again after stopping half way, it goes on from there: a file on the list
// that is not in the backup never left its place, or is back in it already.
// The journal goes only when all of it worked.
async function undo(root, journal) {
  const game = gameDirOf(root);
  const backup = path.join(root, BACKUP);
  const ok = (list) => (list || []).filter((rel) => typeof rel === 'string' && safeRelPath(rel));
  const moved = ok(journal.moved);
  const theirs = new Set(moved.map(fileKey));
  let failed = null;
  const attempt = async (fn) => {
    try {
      await fn();
    } catch (e) {
      failed = failed || e;
    }
  };
  for (const rel of ok(journal.added).reverse()) {
    if (theirs.has(fileKey(rel))) continue;
    const p = path.join(game, ...rel.split('/'));
    if (!isInside(p, game) || !(await gamefs.safeDir(game, path.dirname(p)))) continue;
    const st = await lstatOf(p);
    if (st && !st.isDirectory()) await attempt(() => fsp.rm(p, { force: true }));
  }
  for (const rel of moved.reverse()) {
    const from = path.join(backup, ...rel.split('/'));
    const to = path.join(game, ...rel.split('/'));
    if (!isInside(to, game) || !(await lstatOf(from))) continue;
    await fsp.mkdir(path.dirname(to), { recursive: true }).catch(() => {});
    const at = await lstatOf(to);
    if ((at && at.isDirectory()) || !(await gamefs.safeDir(game, path.dirname(to)))) continue; // (it stays in the backup: backupLeftovers)
    await attempt(() => move(from, to));
  }
  if (typeof journal.cfg === 'string') {
    const file = path.join(root, 'instance.cfg');
    await attempt(async () => writeFileAtomic(file, restoredSettings(journal.cfg, await IniFile.load(file)), { durable: true }));
  }
  if (typeof journal.pack === 'string') await attempt(() => writeFileAtomic(path.join(root, 'mmc-pack.json'), journal.pack, { durable: true }));
  if (failed) throw failed;
  await forgetJournal(path.join(root, WORK));
  await fsp.rm(path.join(root, WORK), { recursive: true, force: true }).catch(() => {});
}

async function forgetJournal(work) {
  const file = path.join(work, 'journal.json');
  // (Windows: one that is open can't be deleted, but it can be written)
  await fsp.rm(file, { force: true, maxRetries: 6, retryDelay: 250 }).catch(() => fsp.writeFile(file, 'null').catch((e) => console.error('pack update', e.message)));
}

// An update that Havi Hub could not finish (it was closed in the middle):
// undone. True when there was one.
async function recover(root) {
  const work = path.join(root, WORK);
  // (one that can't be read now is an error: without it there is no way back)
  const { value: journal } = await readJsonState(path.join(work, 'journal.json'));
  if (journal && typeof journal === 'object') {
    await undo(root, journal);
    return true;
  }
  if (await lstatOf(work)) await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  return false;
}

// ---------- the backup ----------
// The files an update moved aside that have no file in their place now: an
// update from an earlier Havi Hub that stopped in the middle left them there.
// A mod is not brought back when the profile already has that mod (another
// version of it, by its mod id): that is a mod the update replaced. The backup
// of an update that ended well has nothing to bring back: what is in it was
// replaced or taken out by the pack.
async function backupLeftovers(root, readModId) {
  const game = gameDirOf(root);
  const out = [];
  const ids = new Map(); // folder -> Set of mod ids there now
  const idsIn = async (folder) => {
    if (!ids.has(folder)) {
      const set = new Set();
      for (const ent of await fsp.readdir(path.join(game, folder), { withFileTypes: true }).catch(() => [])) {
        if (!ent.isFile() || !/\.jar(\.disabled)?$/i.test(ent.name)) continue;
        const mid = await readModId(path.join(game, folder, ent.name)).catch(() => '');
        if (mid) set.add(low(mid));
      }
      ids.set(folder, set);
    }
    return ids.get(folder);
  };
  for (const dir of [BACKUP, `${BACKUP}.old`]) {
    const base = path.join(root, dir);
    if (await lstatOf(path.join(base, FINISHED))) continue;
    for (const rel of await filesUnder(base)) {
      if (!safeRelPath(rel)) continue;
      const on = rel.replace(/\.disabled$/i, '');
      if ((await lstatOf(path.join(game, ...on.split('/')))) || (await lstatOf(path.join(game, ...`${on}.disabled`.split('/'))))) continue;
      if (/^mods\/[^/]+\.jar(\.disabled)?$/i.test(rel)) {
        const mid = await readModId(path.join(base, ...rel.split('/'))).catch(() => '');
        if (mid && (await idsIn('mods')).has(low(mid))) continue;
      }
      if (out.some((o) => fileKey(o.rel) === fileKey(rel))) continue;
      out.push({ dir, rel });
    }
  }
  return out;
}

// Those files, back in their place
async function restoreBackup(root, readModId) {
  const game = gameDirOf(root);
  let restored = 0;
  for (const { dir, rel } of await backupLeftovers(root, readModId)) {
    const from = path.join(root, dir, ...rel.split('/'));
    const to = path.join(game, ...rel.split('/'));
    if (!isInside(to, game) || (await lstatOf(to))) continue;
    await fsp.mkdir(path.dirname(to), { recursive: true });
    if (!(await gamefs.safeDir(game, path.dirname(to)))) continue;
    await move(from, to);
    restored++;
  }
  for (const dir of [BACKUP, `${BACKUP}.old`]) {
    const base = path.join(root, dir);
    if ((await lstatOf(base)) && !(await filesUnder(base)).length) await fsp.rm(base, { recursive: true, force: true }).catch(() => {});
  }
  return { restored };
}

// What a version of the pack placed in the profile: the next update compares with it
// kept: files of the version before that stayed (pinned, or no longer given)
async function writeRecord(root, versionId, plan, kept = []) {
  const placed = new Set(plan.files.map((f) => fileKey(f.rel)));
  await writeJson(path.join(root, RECORD), {
    versionId: String(versionId || ''),
    files: [...plan.files, ...kept.filter((f) => !placed.has(fileKey(f.rel)))].map((f) => ({ rel: f.rel, sha1: f.sha1 || '', projectId: f.projectId || '', key: f.key })),
    overrides: plan.overrides,
  }, 4, { durable: true }).catch(() => {});
}

module.exports = { indexOf, stemOf, sourceOf, planOf, checkUpdate, versionsOf, update, recover, backupLeftovers, restoreBackup, writeRecord, missingOf, missingFailed, failureOf, withRetry, RECORD, BACKUP, WORK };
