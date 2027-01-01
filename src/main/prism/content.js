// Content folders of an instance: mods, resource packs, shader packs and data
// packs. Reads Prism's .pw.toml metadata and the metadata inside jars/zips.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const TOML = require('smol-toml');
const deps = require('./deps');
const folders = require('./folders');
const { listDir, readFolder, statSafe, exists, isChildName, parseLenientJson, readJson, writeJson, writeFileAtomic } = require('../util/fsx');
const zip = require('../util/zip');
// the game folder is the game's: Havi Hub's own files there are read and
// written without following links (see util/gamefs.js)
const gamefs = require('../util/gamefs');
const { readList, editList, putAside } = require('../util/gamejson');
const { toTrash } = require('../util/trash');
const { hashFile, curseFingerprint } = require('../util/hash');
const { putInPlace, pool } = require('../util/http');
const { fileUrl } = require('../urls');
const { gameDirOf, readPack } = require('./instances');
const { whatIs, jarsInFolder } = require('./whatis');
const { loadersRunning } = require('../../shared/compat.js');
const { IniFile } = require('../util/ini');
const { globalDataPacks } = require('./launchsettings');
const { isPlainFileName, resolveInside, safeRelPath, UnsafePathError } = require('../util/safepath');
const { fileError } = require('../util/fileerror');
const { UserError, tr } = require('../../shared/usertext');

const KINDS = {
  mods: { dir: 'mods', index: '.index', exts: /\.(jar|litemod|zip)$/i, folders: false },
  resourcepacks: { dir: 'resourcepacks', index: '.index', exts: /\.zip$/i, folders: true },
  shaderpacks: { dir: 'shaderpacks', index: '', exts: /\.zip$/i, folders: true },
  datapacks: { dir: 'datapacks', index: '.index', exts: /\.(zip|jar)$/i, folders: true },
};

// ---------- metadata (.pw.toml) ----------
async function readMetadata(indexDir) {
  const byFile = new Map();
  for (const ent of await listDir(indexDir)) {
    if (!ent.isFile() || !ent.name.endsWith('.pw.toml')) continue;
    const file = path.join(indexDir, ent.name);
    try {
      const data = TOML.parse((await gamefs.readText(indexDir, file, { max: 1024 * 1024 })) || '');
      // a filename like "../../x" would point outside the folder: ignore it
      if (!isPlainFileName(data.filename)) continue;
      const upd = data.update || {};
      const meta = {
        metaFile: file,
        slug: ent.name.replace(/\.pw\.toml$/, ''),
        name: data.name || '',
        filename: data.filename || '',
        side: data.side || '',
        loaders: data['x-prismlauncher-loaders'] || [],
        mcVersions: data['x-prismlauncher-mc-versions'] || [],
        releaseType: data['x-prismlauncher-release-type'] || '',
        versionNumber: data['x-prismlauncher-version-number'] || '',
        lockUpdate: Boolean(data['x-prismlauncher-lock-update']),
        download: data.download || {},
        provider: upd.curseforge ? 'curseforge' : upd.modrinth ? 'modrinth' : '',
        projectId: upd.curseforge ? String(upd.curseforge['project-id']) : upd.modrinth ? String(upd.modrinth['mod-id']) : '',
        fileId: upd.curseforge ? String(upd.curseforge['file-id']) : upd.modrinth ? String(upd.modrinth.version) : '',
        // the projects it can't run without (as Modrinth / CurseForge list them)
        depIds: (Array.isArray(data['x-prismlauncher-dependencies']) ? data['x-prismlauncher-dependencies'] : []).filter((d) => d && d.addonId && String(d.type || '').toUpperCase() === 'REQUIRED').map((d) => String(d.addonId)),
      };
      if (meta.filename) byFile.set(meta.filename.toLowerCase(), meta);
    } catch {
      /* ignore broken metadata */
    }
  }
  return byFile;
}

const LOCKS_FILE = 'havihub-locked.json';
const cleanLocks = (list) => new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string').map((x) => x.toLowerCase()));
// strict: before updating many files at once. A list that can't be understood
// is an error once (it stays next to it as .damaged), never "nothing is locked"
async function readLocks(indexDir, { strict = false } = {}) {
  const file = path.join(indexDir, LOCKS_FILE);
  const { value, damaged } = await readList(indexDir, file).catch((e) => {
    if (strict) throw e;
    return {};
  });
  if (damaged && strict) {
    await putAside(file);
    throw new UserError('No se pudo leer la lista de lo que tienes fijado en su versión, y no se actualizó nada. Vuelve a fijarlo y prueba otra vez.');
  }
  return cleanLocks(value);
}
// change(set): false, nothing to write
async function editLocks(indexDir, change) {
  await fsp.mkdir(indexDir, { recursive: true });
  await editList(indexDir, path.join(indexDir, LOCKS_FILE), cleanLocks, change, (set) => (set.size ? JSON.stringify([...set].sort(), null, 2) : null));
}

function tomlBasic(s) {
  return JSON.stringify(String(s));
}

// Writes metadata in the same layout Prism Launcher uses.
async function writeMetadata(indexDir, m) {
  if (!isPlainFileName(m.filename)) throw new UnsafePathError(m.filename);
  await fsp.mkdir(indexDir, { recursive: true });
  const lines = [];
  const arr = (a) => `[ ${(a || []).map(tomlBasic).join(', ')} ]`;
  lines.push(`filename = ${tomlBasic(m.filename)}`);
  lines.push(`name = ${tomlBasic(m.name)}`);
  lines.push(`side = ${tomlBasic(m.side || 'both')}`);
  lines.push(`x-prismlauncher-loaders = ${arr(m.loaders)}`);
  lines.push(`x-prismlauncher-mc-versions = ${arr(m.mcVersions)}`);
  lines.push(`x-prismlauncher-release-type = ${tomlBasic(m.releaseType || 'Release')}`);
  lines.push(`x-prismlauncher-version-number = ${tomlBasic(m.versionNumber || '')}`);
  lines.push(`x-prismlauncher-lock-update = ${m.lockUpdate ? 'true' : 'false'}`);
  if (m.dependencies && m.dependencies.length) {
    lines.push('x-prismlauncher-dependencies = [');
    for (const d of m.dependencies) {
      const parts = [`addonId = ${tomlBasic(d.addonId)}`, `type = ${tomlBasic(d.type)}`];
      if (d.version) parts.push(`version = ${tomlBasic(d.version)}`);
      lines.push(`  { ${parts.join(', ')} },`);
    }
    lines.push(']');
  } else {
    lines.push('x-prismlauncher-dependencies = []');
  }
  lines.push('');
  lines.push('[download]');
  lines.push(`hash = ${tomlBasic(m.hash)}`);
  lines.push(`hash-format = ${tomlBasic(m.hashFormat)}`);
  lines.push(`mode = ${tomlBasic(m.provider === 'curseforge' ? 'metadata:curseforge' : 'url')}`);
  lines.push(`url = ${tomlBasic(m.provider === 'curseforge' ? '' : m.url || '')}`);
  lines.push('');
  if (m.provider === 'curseforge') {
    lines.push('[update.curseforge]');
    lines.push(`file-id = ${parseInt(m.fileId, 10)}`);
    lines.push(`project-id = ${parseInt(m.projectId, 10)}`);
  } else {
    lines.push('[update.modrinth]');
    lines.push(`mod-id = ${tomlBasic(m.projectId)}`);
    lines.push(`version = ${tomlBasic(m.fileId)}`);
  }
  const slug = (m.slug || m.name || m.filename).toString().toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'resource';
  const file = path.join(indexDir, `${slug}.pw.toml`);
  await gamefs.writeFile(indexDir, file, lines.join('\n') + '\n', { durable: false });
  return file;
}

// ---------- jar / zip metadata ----------
function textFromComponent(c) {
  if (c == null) return '';
  if (typeof c === 'string') return c.replace(/§./g, '');
  if (Array.isArray(c)) return c.map(textFromComponent).join('');
  if (typeof c === 'object') return (c.text || c.translate || '') + (c.extra ? textFromComponent(c.extra) : '');
  return String(c);
}

function parseManifest(buf) {
  const out = {};
  if (!buf) return out;
  const text = buf.toString('utf8').replace(/\r?\n /g, '');
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function pickIconPath(icon) {
  if (!icon) return null;
  if (typeof icon === 'string') return icon.replace(/^\//, '');
  if (typeof icon === 'object') {
    const sizes = Object.keys(icon).map(Number).filter(Number.isFinite).sort((a, b) => b - a);
    const best = sizes.find((s) => s <= 128) || sizes[0];
    return best !== undefined ? String(icon[String(best)]).replace(/^\//, '') : null;
  }
  return null;
}

async function readModInfo(file) {
  const wanted = ['fabric.mod.json', 'quilt.mod.json', 'META-INF/mods.toml', 'META-INF/neoforge.mods.toml', 'mcmod.info', 'META-INF/MANIFEST.MF', 'pack.mcmeta', 'pack.png', 'litemod.json'];
  const e = await zip.readEntries(file, wanted);
  const info = { name: '', version: '', authors: [], description: '', iconPath: null, env: '', modId: '', loaders: [] };
  try {
    if (e.get('fabric.mod.json')) {
      const j = parseLenientJson(e.get('fabric.mod.json').toString('utf8'));
      info.modId = j.id || '';
      info.name = j.name || j.id || '';
      info.version = j.version || '';
      info.description = j.description || '';
      info.authors = (j.authors || []).map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean);
      info.iconPath = pickIconPath(j.icon);
      info.env = j.environment === 'client' ? 'client' : j.environment === 'server' ? 'server' : 'both';
      info.loaders.push('fabric');
    }
    if (e.get('quilt.mod.json')) {
      const j = parseLenientJson(e.get('quilt.mod.json').toString('utf8'));
      const ql = j.quilt_loader || {};
      const md = ql.metadata || {};
      info.modId = info.modId || ql.id || '';
      info.name = info.name || md.name || ql.id || '';
      info.version = info.version || ql.version || '';
      info.description = info.description || md.description || '';
      if (!info.authors.length && md.contributors) info.authors = Object.keys(md.contributors);
      info.iconPath = info.iconPath || pickIconPath(md.icon);
      const env = j.minecraft && j.minecraft.environment;
      if (!info.env) info.env = env === 'client' ? 'client' : env === 'dedicated_server' ? 'server' : 'both';
      info.loaders.push('quilt');
    }
    const modsToml = e.get('META-INF/neoforge.mods.toml') || e.get('META-INF/mods.toml');
    if (modsToml && !info.name) {
      let t = null;
      try {
        t = TOML.parse(modsToml.toString('utf8'));
      } catch {
        t = null;
      }
      const m = t && Array.isArray(t.mods) ? t.mods[0] : null;
      // A Forge / NeoForge mod says it only runs in the game with
      // clientSideOnly = true (Forge) or displayTest = "IGNORE_SERVER_VERSION"
      // ("a server doesn't need to have it"; NeoForge and older Forge).
      let clientOnly = false;
      if (t) clientOnly = t.clientSideOnly === true || (m && String(m.displayTest || '').toUpperCase() === 'IGNORE_SERVER_VERSION');
      else clientOnly = /^[ \t]*clientSideOnly[ \t]*=[ \t]*true\b/m.test(modsToml.toString('utf8')) || /^[ \t]*displayTest[ \t]*=[ \t]*["']IGNORE_SERVER_VERSION["']/im.test(modsToml.toString('utf8'));
      if (clientOnly) info.env = 'client';
      if (m) {
        info.modId = m.modId || '';
        info.name = m.displayName || m.modId || '';
        info.version = m.version || '';
        info.description = (m.description || '').trim();
        info.authors = typeof (m.authors || t.authors) === 'string' ? String(m.authors || t.authors).split(/,\s*/) : [];
        info.iconPath = (m.logoFile || t.logoFile || '').replace(/^\//, '') || null;
      } else {
        const g = (k) => {
          const r = new RegExp(`^[ \\t]*${k}[ \\t]*=[ \\t]*["']([^"'\\n]*)["']`, 'm').exec(modsToml.toString('utf8'));
          return r ? r[1] : '';
        };
        info.modId = g('modId');
        info.name = g('displayName') || info.modId;
        info.version = g('version');
        info.authors = g('authors') ? g('authors').split(/,\s*/) : [];
        info.iconPath = g('logoFile') || null;
      }
      info.loaders.push(e.get('META-INF/neoforge.mods.toml') ? 'neoforge' : 'forge');
      info.env = info.env || 'both';
    }
    if (e.get('mcmod.info') && !info.name) {
      const j = parseLenientJson(e.get('mcmod.info').toString('utf8'));
      const m = Array.isArray(j) ? j[0] : j && Array.isArray(j.modList) ? j.modList[0] : null;
      if (m) {
        info.modId = m.modid || '';
        info.name = m.name || m.modid || '';
        info.version = m.version || '';
        info.description = m.description || '';
        info.authors = m.authorList || m.authors || [];
        info.iconPath = (m.logoFile || '').replace(/^\//, '') || null;
      }
      info.loaders.push('forge');
    }
    if (e.get('litemod.json') && !info.name) {
      const j = parseLenientJson(e.get('litemod.json').toString('utf8'));
      info.name = j.displayName || j.name || '';
      info.version = j.version || '';
      info.authors = j.author ? [j.author] : [];
      info.description = j.description || '';
      info.loaders.push('liteloader');
    }
    if (e.get('pack.mcmeta')) {
      const j = parseLenientJson(e.get('pack.mcmeta').toString('utf8'));
      if (!info.description) info.description = textFromComponent(j.pack && j.pack.description);
      info.packFormat = j.pack && j.pack.pack_format;
      if (!info.iconPath && e.get('pack.png')) info.iconPath = 'pack.png';
    }
    if (info.version && info.version.includes('${')) {
      const mf = parseManifest(e.get('META-INF/MANIFEST.MF'));
      info.version = mf['Implementation-Version'] || info.version.replace(/\$\{[^}]+\}/g, '').trim();
    }
  } catch {
    /* tolerate broken metadata */
  }
  if (info.iconPath === 'pack.png' && e.get('pack.png')) info.iconBuffer = e.get('pack.png');
  Object.assign(info, deps.ownDeps(e));
  return info;
}

async function readFolderPackInfo(dir) {
  const info = { name: '', description: '', iconPath: null };
  try {
    // (plain files only: a pipe, say, would hold whoever opens it)
    const j = parseLenientJson(await gamefs.readText(dir, path.join(dir, 'pack.mcmeta'), { max: 1024 * 1024 }));
    info.description = textFromComponent(j.pack && j.pack.description);
  } catch {
    /* none */
  }
  if (await gamefs.stat(dir, path.join(dir, 'pack.png'))) info.iconFile = path.join(dir, 'pack.png');
  return info;
}

// What a file or folder to add is (whatis.js); an error with the reason when
// it is nothing that goes in a profile
const ADDABLE = /\.(jar|zip|litemod|mrpack)$/i;
async function lookAt(file) {
  const name = path.basename(file);
  const st = await statSafe(file);
  if (!st) throw new UserError('No se encontró el archivo {name}', { name });
  if (st.isDirectory()) {
    const jars = await jarsInFolder(file);
    if (jars.length) return { is: 'jars', jars, dir: true };
    throw new UserError('{name} es una carpeta: agrega el archivo .zip o .jar.', { name });
  }
  if (/\.(rar|7z|tar|gz|tgz)$/i.test(name)) throw new UserError('{name} está comprimido: descomprímelo y agrega lo que trae.', { name });
  if (!st.isFile() || !ADDABLE.test(name.replace(/\.disabled$/i, ''))) throw new UserError('{name} no sirve aquí: tiene que ser un archivo .zip o .jar.', { name });
  let what;
  try {
    what = await whatIs(file);
  } catch (e) {
    if (['EACCES', 'EPERM', 'EBUSY'].includes(e.code)) throw fileError(e, file, { reading: true });
    throw new UserError('{name} está vacío o dañado. Descárgalo de nuevo.', { name });
  }
  if (what.is === 'nested') throw new UserError('{name} tiene el pack dentro de otra carpeta: descomprímelo y vuelve a comprimir solo lo de adentro.', { name });
  return what;
}

// A profile that loads no mods: without a loader, nor anything else that could
// be one (a component Havi Hub doesn't know)
const GAME_PARTS = /^(net\.minecraft|org\.lwjgl3?|net\.fabricmc\.intermediary|org\.quiltmc\.hashed)$/;
const isVanilla = (pack) => Boolean(pack.mcVersion) && !pack.loader && pack.components.every((c) => GAME_PARTS.test(c.uid));

// Text from inside a mod, as text: some put a number, a list or an object there
const textOr = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');

class Content {
  constructor(instances, cacheDir) {
    this.instances = instances;
    this.cacheDir = cacheDir;
    this.cacheFile = path.join(cacheDir, 'modinfo-cache.json');
    this.cache = null;
    this.saveTimer = null;
    this.reading = new Map(); // file being read now → its details, for whoever else asks
  }

  async loadCache() {
    if (!this.cache) this.cache = await readJson(this.cacheFile, {});
    return this.cache;
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => writeJson(this.cacheFile, this.cache, 0).catch(() => {}), 1500);
  }

  async folderFor(id, kind, { world } = {}) {
    const root = await this.instances.locate(id);
    const game = gameDirOf(root);
    if (kind === 'datapacks') {
      if (world && !isChildName(world)) throw new UserError('Ese mundo no existe');
      if (world) return path.join(game, 'saves', world, 'datapacks');
      const cfg = await IniFile.load(path.join(root, 'instance.cfg'));
      return path.join(game, globalDataPacks(cfg));
    }
    return path.join(game, KINDS[kind].dir);
  }

  // The same folder, to change something in it: it and its .index must not
  // lead out of the game folder (gamefs.ownDir)
  async ownFolder(id, kind, opts) {
    const folder = await this.folderFor(id, kind, opts);
    const game = gameDirOf(await this.instances.locate(id));
    if (gamefs.inside(path.resolve(folder), path.resolve(game))) {
      await gamefs.ownDir(game, folder);
      await gamefs.ownDir(game, this.indexDirFor(folder, kind));
    }
    return folder;
  }

  // The same folder and its .index, held open for what fn does in them (gamefs.js
  // hold): folder and index, the paths to use; real(name), a file's own path.
  // make: the folder is made if it isn't there; makeIndex: its .index too.
  async withFolder(id, kind, opts, fn, { make = false, makeIndex = false } = {}) {
    const folder = await this.folderFor(id, kind, opts);
    const game = gameDirOf(await this.instances.locate(id));
    // (the folder for every world's data packs can be the person's own, anywhere)
    if (!gamefs.inside(path.resolve(folder), path.resolve(game))) return fn({ folder, index: this.indexDirFor(folder, kind), real: (name) => path.join(folder, name) });
    return gamefs.holding(game, folder, { make }, async (h) => {
      const real = (name) => path.join(folder, name);
      if (!KINDS[kind].index) return fn({ folder: h.path, index: h.path, real });
      const i = await gamefs.hold(game, this.indexDirFor(folder, kind), { make: makeIndex }).catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
      try {
        return await fn({ folder: h.path, index: i ? i.path : this.indexDirFor(h.path, kind), real });
      } finally {
        if (i) await i.close();
      }
    });
  }

  // The folders where the person puts files by hand, there before the game
  // makes them: opening a new profile's folder shows where they go
  async makeFolders(id) {
    const root = await this.instances.locate(id);
    const kinds = isVanilla(await readPack(root)) ? ['resourcepacks', 'saves'] : ['mods', 'resourcepacks', 'shaderpacks', 'saves'];
    for (const k of kinds) {
      const dir = path.join(gameDirOf(root), k);
      // (one that leads out of the profile, or can't be made: left alone)
      await gamefs.ownDir(gameDirOf(root), dir).then(() => fsp.mkdir(dir, { recursive: true }), () => {}).catch(() => {});
    }
  }

  indexDirFor(folder, kind) {
    return KINDS[kind].index ? path.join(folder, KINDS[kind].index) : folder;
  }

  async iconFromJar(file, st, iconPath, iconBuffer) {
    const key = crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex');
    const dest = path.join(this.cacheDir, 'icons', `${key}.png`);
    if (await exists(dest)) return fileUrl(dest);
    let buf = iconBuffer || null;
    if (!buf && iconPath) buf = await zip.readEntry(file, iconPath, { maxSize: 4 * 1024 * 1024 }).catch(() => null);
    if (!buf || buf.length < 8) return null;
    await writeFileAtomic(dest, buf);
    return fileUrl(dest);
  }

  // A file's details read from inside it, kept in the cache. The profile page
  // asks for the same list more than once at a time: each file is read once.
  details(ck, full, st) {
    let job = this.reading.get(ck);
    if (!job) {
      job = this.readDetails(ck, full, st).finally(() => this.reading.delete(ck));
      this.reading.set(ck, job);
    }
    return job;
  }

  async readDetails(ck, full, st) {
    const cache = await this.loadCache();
    let info;
    let problem = '';
    try {
      const raw = await readModInfo(full);
      const icon = await this.iconFromJar(full, st, raw.iconPath, raw.iconBuffer);
      info = {
        name: raw.name,
        version: raw.version,
        authors: raw.authors,
        description: raw.description,
        env: raw.env,
        modId: raw.modId,
        loaders: raw.loaders,
        requires: raw.requires,
        provides: raw.provides,
        icon,
      };
    } catch (e) {
      info = {};
      if (e.code === 'EACCES' || e.code === 'EPERM') problem = 'unreadable';
    }
    // drop stale entries for this file
    for (const k of Object.keys(cache)) if (k.startsWith(full + '|')) delete cache[k];
    if (!problem) cache[ck] = info;
    this.scheduleSave();
    return { info, problem };
  }

  async list(id, kind, opts = {}) {
    if (!KINDS[kind]) throw new Error(`Tipo de contenido desconocido: ${kind}`);
    const folder = await this.folderFor(id, kind, opts);
    const indexDir = this.indexDirFor(folder, kind);
    const meta = await readMetadata(indexDir);
    const pinned = await readLocks(indexDir);
    const cache = await this.loadCache();
    const game = gameDirOf(await this.instances.locate(id));
    const items = [];
    // a few files at a time: one by one, a few hundred mods take seconds to open
    await pool(await readFolder(folder), 8, async (ent, at) => {
      if (ent.name.startsWith('.')) return;
      if (ent.name.endsWith('.pw.toml') || ent.name.endsWith('.part')) return;
      const full = path.join(folder, ent.name);
      // a link (some file managers' "Crear enlace"): the game only sees where
      // it leads if that is in its folder or in one the person allowed
      const link = ent.isSymbolicLink() ? await gamefs.leadsTo(game, full) : null;
      const isDir = ent.isDirectory();
      if (isDir && !KINDS[kind].folders) return;
      const enabled = !ent.name.toLowerCase().endsWith('.disabled');
      const baseName = enabled ? ent.name : ent.name.slice(0, -'.disabled'.length);
      if (!isDir && !KINDS[kind].exts.test(baseName)) return;
      // why the game can't load it: 'link' (to: where the file is), 'gone' (a
      // link to nothing), 'unreadable'
      let problem = !link || link.seen ? '' : link.to ? 'link' : 'gone';
      const st = problem ? await fsp.lstat(full).catch(() => null) : await statSafe(full);
      if (!st || (!isDir && !problem && !st.isFile())) return;
      const m = meta.get(baseName.toLowerCase()) || null;
      let info = {};
      if (problem) {
        // (nor is it read: where it leads is anywhere)
      } else if (isDir) {
        info = await readFolderPackInfo(full);
        if (info.iconFile) info.icon = fileUrl(info.iconFile, st.mtimeMs);
      } else {
        const ck = `${full}|${st.size}|${st.mtimeMs}`;
        // (entries from before mods' dependencies were read are read again)
        if (cache[ck] && cache[ck].requires) info = cache[ck];
        else {
          const read = await this.details(ck, full, st);
          info = read.info;
          problem = read.problem;
        }
      }
      const env = info.env || (m && m.side === 'client' ? 'client' : m && m.side === 'server' ? 'server' : m ? 'both' : '');
      items[at] = {
        fileName: ent.name,
        baseName,
        path: full,
        isDir,
        enabled,
        ...(problem ? { problem, ...(problem === 'link' ? { to: link.to } : {}) } : {}),
        size: st.size,
        mtime: st.mtimeMs,
        name: textOr(m && m.name, 200) || textOr(info.name, 200) || baseName.replace(/\.(jar|zip|litemod)$/i, ''),
        version: textOr(m && m.versionNumber, 200) || textOr(info.version, 200),
        authors: [].concat(info.authors || []).map((a) => textOr(a, 200)).filter(Boolean),
        description: textOr(info.description, 20000),
        icon: info.icon || null,
        env,
        modId: textOr(info.modId, 200),
        requires: info.requires || [],
        provides: info.provides || [],
        depIds: m ? m.depIds : [],
        // never updated (Prism's own lock for files with metadata, ours for the rest)
        locked: Boolean((m && m.lockUpdate) || pinned.has(baseName.toLowerCase())),
        meta: m
          ? { provider: m.provider, projectId: m.projectId, fileId: m.fileId, slug: m.slug, releaseType: m.releaseType, lockUpdate: m.lockUpdate, mcVersions: m.mcVersions, hash: m.download.hash, hashFormat: m.download['hash-format'] }
          : null,
      };
    });
    // (the places of the ones left out, taken away: ties in the sort keep the folder's order)
    const found = items.filter(Boolean);
    found.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    // which mods need which, and the ones installed for another that nothing needs now
    if (kind === 'mods') {
      const rel = deps.relations(found, await deps.readAuto(path.dirname(folder)));
      found.forEach((it, i) => Object.assign(it, { requiredBy: rel[i].requiredBy, autoFor: rel[i].auto, unused: rel[i].unused }));
    }
    // the folder each one is sorted in (folders.js)
    if (folders.KINDS.includes(kind)) {
      const { of } = folders.forKind(await folders.read(path.dirname(folder)), kind);
      for (const it of found) {
        it.key = deps.keyOf(it);
        // (sorted by its file before its project was known: still there)
        it.folder = of(it.key) || of(deps.fileKey(it));
      }
    }
    return { folder, items: found };
  }

  async setEnabled(id, kind, fileName, enabled, opts = {}) {
    const isDisabled = fileName.toLowerCase().endsWith('.disabled');
    if (Boolean(enabled) !== isDisabled) return;
    await this.withFolder(id, kind, opts, async ({ folder }) => {
      const cur = await resolveInside(folder, fileName, { link: true });
      const to = await resolveInside(folder, enabled ? fileName.slice(0, -'.disabled'.length) : `${fileName}.disabled`, { link: true });
      // one with that name already: a rename would replace it
      const other = await fsp.lstat(to).catch(() => null);
      if (other) {
        const same = other.isFile() && (await hashFile(cur)) === (await hashFile(to));
        if (!same) throw new UserError('Ya hay otro archivo con ese nombre: {name}', { name: path.basename(to) });
        return fsp.rm(cur, { force: true }).catch((e) => Promise.reject(fileError(e, cur)));
      }
      return gamefs.renameOver(cur, to).catch((e) => Promise.reject(fileError(e, cur)));
    });
  }

  // opts.forever: without the trash (util/trash.js)
  async remove(id, kind, fileName, opts = {}, trashFn) {
    await this.withFolder(id, kind, opts, async ({ folder, index, real }) => {
      const full = await resolveInside(folder, fileName, { link: true });
      const baseName = fileName.toLowerCase().endsWith('.disabled') ? fileName.slice(0, -9) : fileName;
      const m = (await readMetadata(index)).get(baseName.toLowerCase());
      // (a link goes by itself: the file it leads to is not the profile's)
      const link = await fsp.lstat(full).then((st) => st.isSymbolicLink(), () => false);
      await (link ? fsp.unlink(full) : toTrash(full, trashFn, { forever: opts.forever === true, real: real(fileName) })).catch((e) => Promise.reject(fileError(e, full)));
      // (the same name, turned on or off, may be there too: all this is about both)
      if (await exists(path.join(folder, baseName === fileName ? `${baseName}.disabled` : baseName))) return;
      if (m && path.dirname(m.metaFile) === index) await fsp.rm(m.metaFile, { force: true });
      if ((await readLocks(index)).has(baseName.toLowerCase())) await editLocks(index, (pinned) => pinned.delete(baseName.toLowerCase()));
    });
  }

  // What the person chose or dropped on the profile can be anything (a folder,
  // a program, a download cut half way, a resource pack on the list of mods):
  // only whole files go in, each where the game looks for it. `kind`: the list
  // they were given to (what a file goes in when it could be several), or null.
  // opts.inside: the zips and folders of mods to take the mods out of.
  // Gives back { added: [{ name, kind }], left, notes }
  //   left: what wasn't added, { name, path, message, i18n, code }; code says
  //     what else the page can offer: 'pack', 'world', 'jars' (count),
  //     'datapack' (it goes in a world), 'vanilla' (kind)
  //   notes: what was added and may not work, { code, name, … }: 'loader'
  //     (loaders, mine: the profile's), 'twice' (other: the file that is that mod too), 'unsure' (kind)
  async addFiles(id, kind, files, opts = {}, trashFn) {
    const pack = await readPack(await this.instances.locate(id));
    const out = { added: [], left: [], notes: [] };
    const inside = new Set((opts.inside || []).map(String));
    const leave = (file, e, more) => out.left.push({ name: path.basename(file), path: file, message: e.message, i18n: e.i18n, code: e.code || '', ...more });
    const why = (code, { text, vars }) => new UserError(text, vars, { code });
    const vanilla = () => why('vanilla', tr('Este perfil es vanilla: para usar mods, ponle Fabric, Forge, NeoForge o Quilt.'));
    const one = async (file) => {
      const name = path.basename(file);
      const what = await lookAt(file);
      if (what.is === 'pack') throw why('pack', tr('{name} es un modpack: se importa como un perfil nuevo.', { name }));
      if (what.is === 'world') throw why('world', tr('{name} es un mundo.', { name }));
      if (what.is === 'jars') {
        if (isVanilla(pack)) return leave(file, vanilla(), { kind: 'mods' });
        if (inside.has(file)) return this.takeOut(file, what, one, leave);
        const e = why('jars', tr('{name} trae mods adentro.', { name }));
        return leave(file, e, { count: what.jars.length });
      }
      const sure = what.is === 'content';
      if (!sure && (!kind || kind === 'mods')) throw new UserError('{name} no es un mod, resource pack, shader ni data pack.', { name });
      const to = !sure || what.kinds.includes(kind) ? kind : what.kinds[0];
      if ((to === 'mods' || to === 'shaderpacks') && isVanilla(pack)) return leave(file, vanilla(), { kind: to });
      if (to === 'datapacks' && kind !== 'datapacks' && !opts.world) throw why('datapack', tr('{name} es un data pack: va dentro de un mundo.', { name }));
      // (a mod that the browser saved as .zip: these loaders only read .jar)
      const own = to === 'mods' && what.loaders && what.loaders.some((l) => ['fabric', 'quilt', 'neoforge'].includes(l)) ? name.replace(/\.zip$/i, '.jar') : name;
      await this.putFile(id, to, file, own, opts, trashFn);
      out.added.push({ name: own, kind: to });
      if (!sure) out.notes.push({ code: 'unsure', name: own, kind: to });
      if (to === 'mods' && what.loaders && what.loaders.length && !(await this.runs(id, pack, what.loaders))) out.notes.push({ code: 'loader', name: own, loaders: what.loaders, mine: pack.loader.name });
    };
    // one that fails doesn't stop the others
    for (const f of files) await one(String(f)).catch((e) => leave(String(f), fileError(e, String(f))));
    await this.twice(id, out).catch(() => {});
    return out;
  }

  // The mods inside a zip or a folder, each one as if it were added by itself
  async takeOut(file, what, one, leave) {
    const each = (list) => list.reduce((p, f) => p.then(() => one(f).catch((e) => leave(f, fileError(e, f)))), Promise.resolve());
    if (what.dir) return each(what.jars.map((n) => path.join(file, ...n.split('/'))));
    const tmp = path.join(this.cacheDir, `incoming-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const want = new Set(what.jars);
      await zip.extractPrefix(file, '', tmp, { accept: (rel) => want.has(safeRelPath(rel)) });
      await each(what.jars.map((n) => path.join(tmp, ...n.split('/'))));
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  async putFile(id, kind, file, name, opts, trashFn) {
    await this.withFolder(
      id,
      kind,
      opts,
      async ({ folder, index, real }) => {
        const dest = await resolveInside(folder, name, { link: true });
        // the very file the profile has (dropped from its own folder): it is there
        // already (unless what is there is only a link to it)
        const linked = await fsp.lstat(dest).then((st) => st.isSymbolicLink(), () => false);
        const [from, to] = await Promise.all([fsp.realpath(file), fsp.realpath(dest).catch(() => null)]);
        if (from === to && !linked) return;
        // copied whole first: a full disk doesn't cost the one there was
        const part = path.join(folder, `.${crypto.randomBytes(6).toString('hex')}.part`);
        try {
          await fsp.copyFile(file, part, fs.constants.COPYFILE_EXCL);
          // (a link at that name is replaced, not followed)
          await putInPlace(part, dest);
        } catch (e) {
          await fsp.rm(part, { force: true }).catch(() => {});
          throw fileError(e, dest);
        }
        await this.forgetOther(folder, index, name).catch((e) => console.error('metadata', e.message));
        // the same one was there turned off: this one takes its place
        const off = await resolveInside(folder, `${name}.disabled`).catch(() => null);
        if (off && (await exists(off))) {
          const same = (await hashFile(off)) === (await hashFile(dest));
          await toTrash(off, same ? null : trashFn, { real: real(`${name}.disabled`) }).catch((e) => console.error('turned off', e.message));
        }
      },
      { make: true },
    );
  }

  // A link the game can't follow: the file it leads to, copied in its place.
  // to: where it led when the person said yes. A mod can leave a link to
  // anything, so what comes in is only what this list is for: it is copied
  // where no game can see it, looked at there, and then put in the profile.
  async copyLinked(id, kind, fileName, to, opts = {}) {
    const folder = await this.ownFolder(id, kind, opts);
    const full = await resolveInside(folder, fileName, { link: true });
    const st = await fsp.lstat(full).catch(() => null);
    const now = st && st.isSymbolicLink() ? await fsp.realpath(full).catch(() => null) : null;
    if (!now || now !== to || !(await fsp.stat(now)).isFile()) throw new UserError('Ese enlace cambió o ya no lleva a un archivo.');
    const name = fileName.replace(/\.disabled$/i, '');
    const tmp = path.join(this.cacheDir, `incoming-${crypto.randomBytes(6).toString('hex')}`);
    try {
      await fsp.mkdir(tmp, { recursive: true, mode: 0o700 });
      const copy = path.join(tmp, name);
      await fsp.copyFile(now, copy).catch((e) => Promise.reject(fileError(e, now, { reading: true })));
      const what = await lookAt(copy);
      if (what.is !== 'content' || !what.kinds.includes(kind) || (kind === 'mods' && !what.loaders.length && !what.code)) throw new UserError('{name} no es un mod, resource pack, shader ni data pack.', { name });
      await this.putFile(id, kind, copy, fileName, opts);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  // The person put another file in the place of one that came from Modrinth or
  // CurseForge: what was written down about that one is not about this one (it
  // would be said to have changed by itself, maybe a virus: security.js). It
  // is recognized again by its hash (platforms/adopt.js); a lock stays.
  async forgetOther(folder, indexDir, name) {
    const m = (await readMetadata(indexDir)).get(name.toLowerCase());
    if (!m) return;
    const format = String(m.download['hash-format'] || 'sha1').toLowerCase();
    const file = path.join(folder, name);
    const now = await (format === 'murmur2' ? curseFingerprint(file) : hashFile(file, format)).catch(() => null);
    if (now !== null && String(now).toLowerCase() === String(m.download.hash).toLowerCase()) return;
    if (m.lockUpdate) await editLocks(indexDir, (pinned) => (pinned.add(name.toLowerCase()), undefined));
    await fsp.rm(m.metaFile, { force: true });
  }

  // Can this profile load a mod made for these loaders? (Sinytra Connector: Fabric's on Forge)
  async runs(id, pack, loaders) {
    if (!pack.loader) return true;
    const mine = loadersRunning({ loader: pack.loader, mcVersion: pack.mcVersion });
    if (loaders.some((l) => mine.includes(l))) return true;
    if (!loaders.includes('fabric') || !['forge', 'neoforge'].includes(pack.loader.id)) return false;
    return (await this.list(id, 'mods')).items.some((i) => i.enabled && /^connector(mod)?$/i.test(i.modId));
  }

  // Mods just added that the profile has in another file too: two copies of a
  // mod stop the game
  async twice(id, out) {
    const names = new Set(out.added.filter((a) => a.kind === 'mods').map((a) => a.name));
    if (!names.size) return;
    const { items } = await this.list(id, 'mods');
    const seen = new Set();
    for (const it of items) {
      if (!names.has(it.fileName) || !it.enabled || !it.modId || seen.has(it.modId)) continue;
      const other = items.find((i) => i !== it && i.enabled && i.modId === it.modId);
      if (!other) continue;
      seen.add(it.modId);
      out.notes.push({ code: 'twice', name: it.name, file: it.fileName, other: other.fileName });
    }
  }

  // Lock a file so that update checks and "Actualizar todo" leave it as it is.
  // With metadata the lock goes in its .pw.toml, as Prism Launcher does (and
  // Prism honors it); without, in .index/havihub-locked.json.
  async setLocked(id, kind, fileName, locked, opts = {}) {
    return this.withFolder(
      id,
      kind,
      opts,
      async ({ folder, index }) => {
        await resolveInside(folder, fileName, { link: true }); // a name inside the folder
        const baseName = (fileName.toLowerCase().endsWith('.disabled') ? fileName.slice(0, -9) : fileName).toLowerCase();
        const m = (await readMetadata(index)).get(baseName);
        if (m) {
          const text = await gamefs.readText(index, m.metaFile, { max: 1024 * 1024 });
          if (text === null) throw new UserError('No se pudo leer la información de este archivo');
          const line = `x-prismlauncher-lock-update = ${locked ? 'true' : 'false'}`;
          const next = /^x-prismlauncher-lock-update\s*=.*$/m.test(text) ? text.replace(/^x-prismlauncher-lock-update\s*=.*$/m, line) : text.replace(/^(filename\s*=.*)$/m, `$1\n${line}`);
          await gamefs.writeFile(index, m.metaFile, next);
        }
        const want = locked && !m;
        if ((await readLocks(index)).has(baseName) !== want) await editLocks(index, (pinned) => (want ? pinned.add(baseName) : pinned.delete(baseName)) && undefined);
        return Boolean(locked);
      },
      { makeIndex: true },
    );
  }

  // before updating everything: an error when what is locked can't be known
  async checkPins(id, kind, opts = {}) {
    await readLocks(this.indexDirFor(await this.folderFor(id, kind, opts), kind), { strict: true });
  }

  async metadataFor(id, kind, opts = {}) {
    const folder = await this.folderFor(id, kind, opts);
    return { folder, indexDir: this.indexDirFor(folder, kind), meta: await readMetadata(this.indexDirFor(folder, kind)) };
  }
}

module.exports = { Content, isVanilla, KINDS, readMetadata, writeMetadata, readLocks, readModInfo, textFromComponent };
