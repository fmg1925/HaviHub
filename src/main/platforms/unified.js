// Unified content service over Modrinth + CurseForge:
//  - search with source "modrinth" | "curseforge" | "both" (duplicates merged,
//    keeping the most recently updated project)
//  - project pages, versions, installation with dependencies, update checks
const { parseProjectLink } = require('../../shared/projectLink');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { modrinth } = require('./modrinth');
const { curseforge, LOADER_TYPES } = require('./curseforge');
const http = require('../util/http');
const store = require('../contentStore');
const { knownFiles } = require('../knownfiles');
const { hashFile, hashFileMulti, curseFingerprint } = require('../util/hash');
const { writeMetadata, readMetadata } = require('../prism/content');
const { isPlainFileName, resolveInside } = require('../util/safepath');
const { exists, readJsonState, withFile, setAside, writeJson } = require('../util/fsx');
const { Worlds } = require('../prism/worlds');
const autodeps = require('../prism/deps');
const { throwIfCancelled } = require('../util/cancel');

const KIND_BY_TYPE = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks' };
const { modLoadersFor, versionCompatible, typeAllowed, TYPE_OF_KIND } = require('../../shared/compat.js');
const { alternativeUrl, blockedEntry, isCaptured } = require('./blocked');
const { adoptUnknown, installedKeys } = require('./adopt');
const { UserError, tr, textOf } = require('../../shared/usertext');
const RANK = { release: 0, beta: 1, alpha: 2 };
const { norm, isSameProject, installedNameKeys, projectNameKeys } = require('../../shared/sameProject');

// ---------- helpers ----------
function time(d) {
  const t = d ? Date.parse(d) : 0;
  return Number.isFinite(t) ? t : 0;
}

// Merge results from both platforms. When the same project exists on both,
// keep the one updated most recently and remember the other in `alsoOn`.
function mergeResults(mr, cf, sort) {
  const merged = [];
  const used = new Set();
  const cfByTitle = new Map();
  cf.forEach((p, i) => {
    const k = norm(p.title);
    if (!cfByTitle.has(k)) cfByTitle.set(k, []);
    cfByTitle.get(k).push(i);
  });
  const pairs = [];
  mr.forEach((m) => {
    const cands = cfByTitle.get(norm(m.title)) || [];
    const ci = cands.find((i) => !used.has(i) && isSameProject(m, cf[i]));
    if (ci !== undefined) {
      used.add(ci);
      const c = cf[ci];
      const winner = time(c.updated) > time(m.updated) ? c : m;
      const other = winner === c ? m : c;
      pairs.push({
        ...winner,
        env: m.env || c.env || '',
        downloads: Math.max(winner.downloads || 0, other.downloads || 0),
        alsoOn: { source: other.source, id: other.id, slug: other.slug, url: other.url, updated: other.updated },
        _rank: Math.min(mr.indexOf(m), ci),
      });
    } else pairs.push({ ...m, _rank: mr.indexOf(m) });
  });
  cf.forEach((c, i) => {
    if (!used.has(i)) pairs.push({ ...c, _rank: i });
  });
  if (sort === 'downloads') pairs.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
  else if (sort === 'updated') pairs.sort((a, b) => time(b.updated) - time(a.updated));
  else if (sort === 'newest') pairs.sort((a, b) => time(b.created) - time(a.created));
  else if (sort === 'follows') pairs.sort((a, b) => (b.follows || 0) - (a.follows || 0));
  else pairs.sort((a, b) => a._rank - b._rank || (b.downloads || 0) - (a.downloads || 0));
  for (const p of pairs) {
    delete p._rank;
    merged.push(p);
  }
  return merged;
}

// Map Modrinth category names to CurseForge category names (best effort)
const CATEGORY_HINTS = {
  adventure: ['adventure'],
  cursed: ['miscellaneous'],
  decoration: ['cosmetic', 'decoration'],
  economy: ['economy'],
  equipment: ['armor', 'weapons', 'tools'],
  food: ['food'],
  'game-mechanics': ['miscellaneous', 'mechanics'],
  library: ['library', 'api'],
  magic: ['magic'],
  management: ['map', 'information'],
  minigame: ['minigame', 'adventure'],
  mobs: ['mobs'],
  optimization: ['performance'],
  social: ['server utility', 'social'],
  storage: ['storage'],
  technology: ['technology'],
  transportation: ['transportation', 'player transport'],
  utility: ['utility', 'qol'],
  worldgen: ['world gen', 'biomes', 'structures', 'dimensions'],
};

function loadersFor(instance) {
  const l = instance && instance.loader ? instance.loader.id : null;
  if (!l) return [];
  if (l === 'quilt') return ['quilt', 'fabric'];
  // Legacy Fabric runs Fabric mods made for the old versions; Cleanroom, Forge's of 1.12.2
  if (l === 'legacy-fabric') return ['legacy-fabric', 'fabric'];
  if (l === 'cleanroom') return ['forge'];
  if (l === 'neoforge' && instance.mcVersion === '1.20.1') return ['neoforge', 'forge'];
  return [l];
}

// A service that is down or very slow must not hold up the other one: after
// `ms` its part is given up (it keeps loading in the background) and the
// caller shows what the other service returned, with a discreet notice.
const SEARCH_DEADLINE = 12000;
const UPDATE_DEADLINE = 25000;
function withDeadline(p, ms) {
  let timer;
  return Promise.race([
    p,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new UserError('No responde. Prueba en unos minutos.', null, { code: 'SLOW' })), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
// What an update check depends on besides the files: the game version and the
// loader. A check made before they changed (a clone moved to another version,
// or a change made from Prism) no longer counts.
const profileKey = (instance) => `${(instance && instance.mcVersion) || ''}|${(instance && instance.loader && instance.loader.id) || ''}`;

// a version made for this Minecraft and one of these loaders
const runsOn = (v, mc, loaders) => (!mc.length || (v.gameVersions || []).includes(mc[0])) && (!loaders || !loaders.length || !(v.loaders || []).length || v.loaders.some((l) => loaders.includes(l)));

// one file, as this system compares names
const sameName = (a, b) => (process.platform === 'win32' || process.platform === 'darwin' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

const serviceError = (e) => ({ code: (e && e.code) || 'ERROR', message: (e && e.message) || String(e), i18n: textOf(e) });


// The first picture of a project's description (Markdown or HTML) that is a
// real picture: HTTPS, not a badge, a button or a tiny icon.
function firstBodyImage(body) {
  if (!body || typeof body !== 'string') return null;
  const urls = [];
  for (const m of body.matchAll(/!\[[^\]]*\]\(\s*<?(https:\/\/[^)\s>]+)/g)) urls.push({ at: m.index, url: m[1] });
  for (const m of body.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["'](https:\/\/[^"']+)["'][^>]*>/gi)) {
    const w = /\bwidth\s*=\s*["']?(\d+)/i.exec(m[0]);
    const h = /\bheight\s*=\s*["']?(\d+)/i.exec(m[0]);
    if ((w && Number(w[1]) < 200) || (h && Number(h[1]) < 100)) continue;
    urls.push({ at: m.index, url: m[1] });
  }
  urls.sort((a, b) => a.at - b.at);
  const skip = /shields\.io|badge|\/badges?\/|button|ko-?fi|patreon|paypal|buymeacoffee|discord(app)?\.com\/api|bstats|cf\.way2muchnoise|modrinth\.com\/(badge|api)|github-readme|\.svg(\?|$)|emoji|avatar|icon/i;
  const hit = urls.find((u) => !skip.test(u.url));
  return hit ? hit.url : null;
}

class Platforms {
  constructor({ instances, content, tasks, appConfig, emit, isRunning }) {
    this.isRunning = isRunning; // (a profile's game is open)
    this.instances = instances;
    this.content = content;
    this.tasks = tasks;
    this.appConfig = appConfig;
    this.emit = emit;
    this.cfCategoryCache = new Map();
    this.updateCache = new Map();
    this.changing = new Set(); // profiles moving to another Minecraft or loader now
    this.coming = new Set(); // files being put in a profile now (installOne)
    this.arrived = new Map(); // "profile|kind|world" → how many were
  }

  prefRank() {
    return RANK[this.appConfig.get().preferredRelease] ?? 0;
  }

  // ---------- search ----------
  async cfCategoryIds(type, mrCategories) {
    if (!mrCategories || !mrCategories.length) return [];
    let cats = this.cfCategoryCache.get(type);
    if (!cats) {
      cats = await curseforge.categories(type);
      this.cfCategoryCache.set(type, cats);
    }
    const ids = [];
    for (const c of mrCategories) {
      const hints = CATEGORY_HINTS[c] || [c];
      const match = cats.find((x) => hints.some((h) => x.name.toLowerCase().includes(h)));
      if (!match) return null; // no equivalent: skip CurseForge for this filter
      ids.push(match.id);
    }
    return ids;
  }

  async search(opts) {
    const { source = 'both', type = 'mod', limit = 20 } = opts;
    const offset = opts.offset || { modrinth: 0, curseforge: 0 };
    const errors = {};
    const wantMr = source === 'modrinth' || source === 'both';
    const wantCf = (source === 'curseforge' || source === 'both') && type !== 'world';
    const per = source === 'both' ? Math.ceil(limit / 2) + 4 : limit;

    const mrP = wantMr && type !== 'world'
      ? withDeadline(modrinth.search({ ...opts, offset: offset.modrinth || 0, limit: per }), SEARCH_DEADLINE)
          .catch((e) => {
            errors.modrinth = serviceError(e);
            return { total: 0, hits: [] };
          })
      : Promise.resolve({ total: 0, hits: [] });

    const cfP = (async () => {
      if (!wantCf && !(type === 'world' && source !== 'modrinth')) return { total: 0, hits: [] };
      if (!curseforge.available()) {
        errors.curseforge = { code: 'CF_NO_KEY', message: 'Necesitas una API key de CurseForge (Ajustes → Addons)' };
        return { total: 0, hits: [] };
      }
      try {
        let categoryIds = [];
        if (opts.categories && opts.categories.length) {
          categoryIds = opts.cfCategoryIds || (await this.cfCategoryIds(type, opts.categories));
          if (categoryIds === null) return { total: 0, hits: [] };
        }
        return await withDeadline(curseforge.search({ ...opts, categoryIds, offset: offset.curseforge || 0, limit: per }), SEARCH_DEADLINE);
      } catch (e) {
        errors.curseforge = serviceError(e);
        return { total: 0, hits: [] };
      }
    })();

    const [mr, cf] = await Promise.all([mrP, cfP]);
    let hits;
    if (source === 'both') hits = mergeResults(mr.hits, cf.hits, opts.sort);
    else hits = source === 'curseforge' ? cf.hits : mr.hits;
    for (const h of hits) delete h._latestFilesIndexes;
    return {
      hits,
      total: (mr.total || 0) + (cf.total || 0),
      nextOffset: { modrinth: (offset.modrinth || 0) + mr.hits.length, curseforge: (offset.curseforge || 0) + cf.hits.length },
      hasMore: (offset.modrinth || 0) + mr.hits.length < mr.total || (offset.curseforge || 0) + cf.hits.length < cf.total,
      errors,
    };
  }

  // The same project on the other site (Modrinth ↔ CurseForge), for a page
  // opened without it (from a profile, a link…): searched by its name and
  // matched as the lists match them (shared/sameProject.js); null if none
  async counterpart(source, id) {
    const key = `${source}:${id}`;
    this.counterparts = this.counterparts || new Map();
    if (this.counterparts.has(key)) return this.counterparts.get(key);
    const other = source === 'curseforge' ? 'modrinth' : 'curseforge';
    let found = null;
    try {
      const p = await this.project(source, id);
      if (p && p.title && (other === 'modrinth' || curseforge.available())) {
        const api = other === 'modrinth' ? modrinth : curseforge;
        const r = await withDeadline(api.search({ query: p.title, type: p.type, limit: 10, offset: 0 }), SEARCH_DEADLINE);
        const h = (r.hits || []).find((x) => isSameProject(x, p));
        if (h) found = { source: other, id: String(h.id), slug: h.slug, url: h.url };
      }
    } catch {
      return null; // not remembered: maybe the service is back later
    }
    this.counterparts.set(key, found);
    return found;
  }

  // Sections for the Discover page
  async discover({ source = 'both', type = 'modpack' } = {}) {
    const [featured, popular, updated, newest] = await Promise.all([
      this.search({ source, type, sort: 'follows', limit: 10 }),
      this.search({ source, type, sort: 'downloads', limit: 16 }),
      this.search({ source, type, sort: 'updated', limit: 16 }),
      this.search({ source, type, sort: 'newest', limit: 16 }),
    ]);
    const errors = { ...featured.errors, ...popular.errors };
    let big = featured.hits.slice(0, 8);
    // the big pictures in full (Modrinth's search gives them small)
    const ids = big.filter((h) => h.source === 'modrinth').map((h) => h.id);
    if (ids.length) {
      const full = await modrinth.largeImages(ids).catch(() => ({}));
      big = big.map((h) => (h.source === 'modrinth' && full[h.id] ? { ...h, featuredImage: full[h.id] } : h));
    }
    // still no picture: the first real one of its description (not a badge or a button)
    big = await Promise.all(
      big.map(async (h) => {
        if (h.featuredImage) return h;
        const p = await withDeadline(h.source === 'curseforge' ? curseforge.project(h.id) : modrinth.project(h.id), 8000).catch(() => null);
        const img = p && ((p.gallery && p.gallery[0] && p.gallery[0].url) || firstBodyImage(p.body));
        return img ? { ...h, featuredImage: img } : h;
      }),
    );
    return { featured: big, popular: popular.hits, updated: updated.hits, newest: newest.hits, errors };
  }

  async categories(source, type) {
    if (source === 'curseforge') return curseforge.categories(type);
    const all = await modrinth.categories();
    const t = type === 'shader' ? 'shader' : type === 'datapack' ? 'mod' : type;
    return all.filter((c) => c.type === t && c.header !== 'resolutions' && c.header !== 'performance impact' && c.header !== 'features').map((c) => ({ id: c.name, name: c.name, icon: c.icon, header: c.header }));
  }

  async project(source, id) {
    return source === 'curseforge' ? curseforge.project(id) : modrinth.project(id);
  }

  // Modpacks that bring a project (Modrinth knows what each modpack carries;
  // a CurseForge project is looked for through its Modrinth twin)
  async modpacksWith(source, id, { title = '', loaders = [] } = {}) {
    let mr = source === 'modrinth' ? String(id) : null;
    if (!mr) {
      const twin = await this.counterpart('curseforge', String(id)).catch(() => null);
      mr = twin && twin.source === 'modrinth' ? String(twin.id) : null;
    }
    if (!mr) return { searched: false, checked: 0, packs: [] };
    this.withCache = this.withCache || new Map();
    const key = `${mr}|${(loaders || []).join(',')}`;
    const hit = this.withCache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.value;
    const value = { searched: true, ...(await modrinth.modpacksWith(mr, { title, loaders: (loaders || []).filter((l) => ['fabric', 'quilt', 'forge', 'neoforge'].includes(l)) })) };
    this.withCache.set(key, { at: Date.now(), value });
    return value;
  }

  // Several projects at once, as a search lists them (the favorites): [{ source, id }] → the ones found
  async projectsByIds(list) {
    const ids = (source) => [...new Set((Array.isArray(list) ? list : []).filter((x) => x && x.source === source && x.id !== undefined && x.id !== null).map((x) => String(x.id)))].slice(0, 200);
    const mr = ids('modrinth');
    const cf = ids('curseforge');
    const [a, b] = await Promise.all([mr.length ? modrinth.projects(mr).catch(() => []) : [], cf.length && curseforge.available() ? curseforge.mods(cf).catch(() => []) : []]);
    return [...a, ...b];
  }

  // A link to a project page → { source, id } to open it here, or null (not a
  // project link, the project is not found, or CurseForge has no key set)
  async resolveLink(link) {
    const p = parseProjectLink(link);
    if (!p) return null;
    try {
      if (p.source === 'modrinth') {
        const project = await modrinth.project(p.slug);
        return project && project.id ? { source: 'modrinth', id: String(project.id), type: p.type } : null;
      }
      const id = await curseforge.idBySlug(p.slug, p.type);
      return id ? { source: 'curseforge', id, type: p.type } : null;
    } catch {
      return null;
    }
  }

  async versions(source, id, { gameVersion, loaders } = {}) {
    if (source === 'curseforge') {
      const loader = loaders && loaders.length === 1 ? loaders[0] : undefined;
      const list = await curseforge.files(id, { gameVersion, loader, pageSize: 50 });
      return list.sort((a, b) => time(b.date) - time(a.date));
    }
    const list = await modrinth.versions(id, { loaders, gameVersions: gameVersion ? [gameVersion] : undefined });
    return list.sort((a, b) => time(b.date) - time(a.date));
  }

  pickBest(list) {
    if (!list.length) return null;
    const pref = this.prefRank();
    const sorted = [...list].sort((a, b) => time(b.date) - time(a.date));
    return sorted.find((v) => (RANK[v.type] ?? 0) <= pref) || sorted[0];
  }

  // current: the version it has. If that one runs there too and is newer than
  // the best (a beta, with stable ones preferred), `keeps` says so
  async bestVersion(source, projectId, instance, kind, current) {
    const mc = instance.mcVersion;
    const loaders = kind === 'mods' ? loadersFor(instance) : kind === 'datapacks' && source === 'modrinth' ? ['datapack'] : undefined;
    let list;
    if (source === 'curseforge') {
      list = [];
      for (const l of loaders || [undefined]) {
        const some = await curseforge.files(projectId, { gameVersion: mc, loader: l });
        // (a loader CurseForge can't filter by, like Legacy Fabric: it sends those of every loader)
        list.push(...(l && !LOADER_TYPES[l] ? some.filter((v) => !v.loaders.length || v.loaders.includes(l)) : some));
      }
      // resource packs and shaders work across versions; data packs and mods don't
      if (!list.length && (kind === 'shaderpacks' || kind === 'resourcepacks')) list = await curseforge.files(projectId, {});
    } else {
      list = await modrinth.versions(projectId, { loaders, gameVersions: mc ? [mc] : undefined });
      if (!list.length && (kind === 'shaderpacks' || kind === 'resourcepacks')) list = await modrinth.versions(projectId, {});
    }
    const best = this.pickBest(list);
    const cur = best && current ? list.find((v) => String(v.id) === String(current)) : null;
    return cur && time(cur.date) >= time(best.date) ? { ...best, keeps: String(cur.id) } : best;
  }

  // ---------- install ----------
  async install({ source, projectId, versionId, instanceId, type = 'mod', world, title }) {
    if (type === 'world') return this.installWorld({ source, projectId, versionId, instanceId, title });
    const kind = KIND_BY_TYPE[type];
    if (!kind) throw new Error(`No se puede instalar este tipo de contenido en una instancia: ${type}`);
    const instance = await this.instances.get(instanceId);
    // a vanilla profile can't run mods or shaders: installing them would do nothing
    if (!typeAllowed(instance, type)) {
      throw Object.assign(new Error(type === 'shader' ? 'Este perfil es vanilla: los shaders necesitan un cargador de mods con Iris u OptiFine.' : 'Este perfil es vanilla: para usar mods, ponle Fabric, Forge, NeoForge o Quilt.'), { code: 'VANILLA' });
    }
    return this.tasks.run(tr('Instalando {name}', { name: title || projectId }), { kind: 'install', instanceId }, async (task) => {
      const result = { installed: [], skipped: [], blocked: [], failed: [] };
      const seen = new Set();
      await this.installOne({ source, projectId, versionId, instance, kind, world, title, result, seen, task, isDep: false });
      this.emit('content:changed', { instanceId, kind });
      return result;
    });
  }

  // CurseForge "Worlds": the file is a zip with the world; it goes to saves/
  async installWorld({ source, projectId, versionId, instanceId, title }) {
    if (source !== 'curseforge') throw new UserError('Los mundos solo están en CurseForge.');
    const instance = await this.instances.get(instanceId);
    const worlds = new Worlds(this.instances, { isRunning: this.isRunning });
    return this.tasks.run(tr('Instalando {name}', { name: title || projectId }), { kind: 'install', instanceId }, async (task) => {
      const result = { installed: [], skipped: [], blocked: [], failed: [] };
      let version;
      if (versionId) version = await curseforge.file(projectId, versionId);
      else {
        let list = instance.mcVersion ? await curseforge.files(projectId, { gameVersion: instance.mcVersion }) : [];
        if (!list.length) list = await curseforge.files(projectId, {});
        version = this.pickBest(list);
      }
      const file = version && (version.files.find((f) => f.primary) || version.files[0]);
      if (!file) {
        result.failed.push({ title: title || projectId, reason: tr('No hay un archivo para descargar') });
        return result;
      }
      let proj = null;
      try {
        proj = (await curseforge.mods([projectId]))[0];
      } catch {
        proj = null;
      }
      const projTitle = (proj && proj.title) || title || file.filename;
      // its author doesn't let other apps download it: another allowed source, or it's fetched from CurseForge's own page (blocked.js)
      const fileUrl = file.url || (await alternativeUrl(version, file));
      if (!fileUrl) {
        result.blocked.push(blockedEntry({ version, file, mod: proj, title: projTitle, folder: await worlds.savesDir(instance.id), resume: { kind: 'world', args: { source, projectId, versionId: version.id, instanceId, title: projTitle } } }));
        return result;
      }
      const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-world-'));
      try {
        // (what the platform calls it only names a world that has no folder of its own)
        const zipPath = path.join(tmp, 'world.zip');
        task.progress(0, tr('Descargando {file}', { file: file.filename }));
        await http.download(fileUrl, zipPath, {
          hash: file.hashes.sha1 || file.hashes.md5 || undefined,
          hashAlgo: file.hashes.sha1 ? 'sha1' : 'md5',
          allowFile: isCaptured(fileUrl),
          onProgress: (r, t) => task.progress(t ? r / t : 0, `${file.filename} (${Math.round(r / 1024)} KB)`),
        });
        task.progress(1, tr('Descomprimiendo el mundo…'));
        const folder = await worlds.importZip(instance.id, zipPath, String(file.filename || '').replace(/\.zip$/i, ''));
        result.installed.push({ title: projTitle, fileName: folder, version: version.versionNumber, isDep: false });
      } catch (e) {
        result.failed.push({ title: projTitle, reason: textOf(e) });
      } finally {
        await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
      this.emit('content:changed', { instanceId, kind: 'worlds' });
      return result;
    });
  }

  async installedIndex(instance, kind, world) {
    // files without metadata (a modpack's) that are on a platform: found by
    // their hash first, so they are replaced instead of installed twice
    const found = await withDeadline(adoptUnknown({ content: this.content, appConfig: this.appConfig }, instance.id, kind, { world }), SEARCH_DEADLINE).catch(() => new Map());
    const { meta, folder, indexDir } = await this.content.metadataFor(instance.id, kind, { world });
    const byProject = new Map();
    // metadata whose file is gone (deleted by hand, taken by an antivirus) is
    // not something installed; a new install takes its place
    const orphans = new Map();
    for (const m of meta.values()) {
      const there = folder && ((await exists(path.join(folder, m.filename))) || (await exists(path.join(folder, `${m.filename}.disabled`))));
      (there ? byProject : orphans).set(`${m.provider}:${m.projectId}`, m);
    }
    // (no metadata written: Ajustes → without Prism's metadata)
    for (const [file, id] of found) {
      const key = `${id.source}:${id.projectId}`;
      if (!byProject.has(key)) byProject.set(key, { provider: id.source, projectId: id.projectId, fileId: id.versionId, filename: file, name: file, metaFile: null });
    }
    let names = [];
    // what is installed, by name (shared/sameProject.js): key → the file
    const byName = new Map();
    const files = new Set();
    try {
      const { items } = await this.content.list(instance.id, kind, { world });
      if (kind === 'mods') names = items.map((i) => ({ modId: norm(i.modId), name: norm(i.name), fileName: i.fileName, baseName: i.baseName }));
      for (const i of items) {
        files.add(String(i.baseName).toLowerCase());
        for (const k of installedNameKeys(i)) if (!byName.has(k)) byName.set(k, i);
      }
    } catch {
      names = [];
    }
    return { byProject, orphans, names, byName, files, folder, indexDir };
  }

  async installOne(what) {
    let over = () => {};
    // said to the other installs of that profile: `is`, the names of the one that is coming
    const coming = (place, is) => {
      const me = { place, is };
      me.over = new Promise((r) => (over = () => void (this.coming.delete(me), r())));
      this.coming.add(me);
      return over;
    };
    try {
      await this.installNow(what, coming);
    } finally {
      over();
    }
  }

  async installNow({ source, projectId, versionId, instance, kind, world, title, result, seen, task, isDep, replaceFile, forName }, coming) {
    const key = `${source}:${projectId}`;
    if (seen.has(key)) return;
    seen.add(key);
    // (looked at again below if another install put something in meanwhile)
    const place = `${instance.id}|${kind}|${world || ''}`;
    let idx;
    let existing;
    let seenSoFar;
    const look = async () => {
      seenSoFar = this.arrived.get(place);
      idx = await this.installedIndex(instance, kind, world);
      existing = idx.byProject.get(key);
    };
    await look();

    let version;
    if (versionId) version = source === 'curseforge' ? await curseforge.file(projectId, versionId) : await modrinth.version(versionId);
    else version = await this.bestVersion(source, projectId, instance, kind);
    if (!version) {
      result.failed.push({ title: title || projectId, reason: tr('No hay una versión compatible con {version}', { version: `${instance.mcVersion}${instance.loader ? ' / ' + instance.loader.name : ''}` }) });
      return;
    }
    const isThere = () => Boolean(existing && existing.fileId === String(version.id) && !replaceFile);
    const alreadyThere = async () => {
      result.skipped.push({ title: title || existing.name, reason: tr('Ya está instalado') });
      // asked for by the person: from now on theirs, not one that came with another
      if (!isDep && kind === 'mods' && idx.folder) await autodeps.forgetAuto(path.dirname(idx.folder), [key]).catch(() => {});
    };
    if (isThere()) return alreadyThere();

    const file = version.files.find((f) => f.primary) || version.files[0];
    if (!file) {
      result.failed.push({ title: title || projectId, reason: tr('Esa versión no trae archivos. Elige otra.') });
      return;
    }
    if (!isPlainFileName(file.filename)) {
      result.failed.push({ title: title || projectId, reason: tr('Ese nombre de archivo no se puede usar') });
      return;
    }

    // project info (name/slug) for metadata
    let proj = null;
    try {
      proj = source === 'curseforge' ? (await curseforge.mods([projectId]))[0] : (await modrinth.projects([projectId]))[0];
    } catch {
      proj = null;
    }
    const projTitle = (proj && proj.title) || title || file.filename;
    if (version.projectId && proj && String(version.projectId) !== String(proj.id)) {
      result.failed.push({ title: projTitle, reason: tr('No se encontró esa versión') });
      return;
    }

    // Two installs at once can bring the same mod (Fabric API, say, for two
    // mods that need it): the second one waits, and finds it there
    const is = [key, `file:${file.filename.toLowerCase()}`, ...projectNameKeys({ title: projTitle, slug: proj && proj.slug })];
    const same = () => [...this.coming].find((c) => c.place === place && c.is.some((x) => is.includes(x)));
    let waited = false;
    for (let other = same(); other || this.arrived.get(place) !== seenSoFar; other = same()) {
      waited = true;
      if (other) await other.over;
      throwIfCancelled();
      await look();
    }
    if (waited && existing && isDep && !replaceFile) return;
    if (waited && isThere()) return alreadyThere();
    const over = coming(place, is);

    // the same mod already here from the other service (or a modpack), or
    // its very file: not a second copy (two copies of a mod stop the game,
    // and two metadata files for one file made it change service each time)
    if (!existing && !replaceFile) {
      const twin = projectNameKeys({ title: projTitle, slug: proj && proj.slug }).map((k) => idx.byName.get(k)).find(Boolean);
      const sameFile = idx.files.has(file.filename.toLowerCase());
      if (twin || sameFile) {
        const from = twin && twin.meta ? (twin.meta.provider === 'curseforge' ? 'CurseForge' : twin.meta.provider === 'modrinth' ? 'Modrinth' : '') : '';
        result.skipped.push({ title: projTitle, reason: from ? tr('Ya está instalado (desde {source})', { source: from }) : tr('Ya está instalado') });
        return;
      }
    }

    // its author doesn't let other apps download it: another allowed source, or it's fetched from CurseForge's own page (blocked.js)
    const fileUrl = file.url || (source === 'curseforge' ? await alternativeUrl(version, file) : null);
    if (!fileUrl) {
      result.blocked.push(
        blockedEntry({ version, file, mod: proj, title: projTitle, folder: idx.folder, resume: { kind: 'content', args: { source, projectId, versionId: version.id, instanceId: instance.id, type: TYPE_OF_KIND[kind] || 'mod', world, title: projTitle } } }),
      );
      return;
    }

    // In the folder as it is now, held open until the end (gamefs.js hold): the
    // game may be open, and its mods could put a link in its place while the
    // file is downloaded. Never through one that leads out of the profile.
    const put = async ({ folder, index, real }) => {
      // the old version(s) of this project: taken out only once the new one is here
      const old = [];
      for (const f of new Set([existing && existing.filename, replaceFile].filter(Boolean))) {
        if (!isPlainFileName(f)) continue; // never delete outside the folder
        for (const name of [f, `${f}.disabled`]) {
          const p = await resolveInside(folder, name).catch(() => null);
          if (p && (await exists(p))) old.push({ p, off: name !== f });
        }
      }
      const wasDisabled = old.length > 0 && old.every((o) => o.off);

      const dest = await resolveInside(folder, file.filename + (wasDisabled ? '.disabled' : ''));
      task.progress(0, tr('Descargando {file}', { file: file.filename }));
      // (some CurseForge files only have an MD5: it still tells a broken download)
      const hashAlgo = ['sha512', 'sha1', 'md5'].find((a) => file.hashes[a]) || null;
      // mods, resource packs and shaders: from the shared store when another profile has the file
      const get = kind === 'datapacks' ? http.download : store.download;
      // (put in place in one step, checked: a failure or Cancel leaves the old one as it is)
      await get(fileUrl, dest, {
        as: real(path.basename(dest)),
        sha1: file.hashes.sha1,
        hash: hashAlgo ? file.hashes[hashAlgo] : undefined,
        hashAlgo: hashAlgo || 'sha1',
        allowFile: isCaptured(fileUrl),
        onProgress: (r, t) => task.progress(t ? r / t : 0, `${file.filename} (${Math.round(r / 1024)} KB)`),
      });
      // (outside the game folder: the check before playing goes by it, not by the metadata)
      if (kind === 'mods' && file.hashes.sha1) await knownFiles.add(file.hashes.sha1, { source, projectId }).then(() => knownFiles.save());
      for (const o of old) {
        if (sameName(o.p, dest)) continue;
        try {
          await fsp.rm(o.p, { recursive: true, force: true });
        } catch (e) {
          // in use (the game is open, on Windows): two copies of a mod stop the game
          if (!old.some((x) => sameName(x.p, dest))) await fsp.rm(dest, { force: true }).catch(() => {});
          throw new UserError('No se pudo reemplazar {file}: cierra el juego y prueba otra vez.', { file: path.basename(o.p) }, { code: e.code });
        }
      }
      const oldMeta = existing || (idx.orphans && idx.orphans.get(key));

      let written = null;
      if (this.appConfig.get().writePrismMetadata) {
        const known = hashAlgo && hashAlgo !== 'md5';
        written = await writeMetadata(index, {
          slug: (proj && proj.slug) || file.filename.replace(/\.[^.]+$/, ''),
          name: projTitle,
          filename: file.filename,
          side: proj && (proj.env || (proj.clientSide && proj.serverSide)) ? sideOf(proj) : 'both',
          loaders: version.loaders.filter((l) => !['minecraft', 'datapack', 'iris', 'optifine', 'canvas', 'vanilla'].includes(l)),
          mcVersions: version.gameVersions,
          releaseType: capitalize(version.type),
          versionNumber: version.versionNumber,
          hash: known ? file.hashes[hashAlgo] : await hashFile(dest, 'sha1'),
          hashFormat: known ? hashAlgo : 'sha1',
          provider: source,
          url: file.url,
          projectId: String(projectId),
          fileId: String(version.id),
          lockUpdate: Boolean(existing && existing.lockUpdate), // locked: another version of it is too
          dependencies: version.dependencies
            .filter((d) => d.projectId)
            .map((d) => ({ addonId: d.projectId, type: d.type.toUpperCase(), version: d.versionId || '' })),
        });
      }
      const oldFile = oldMeta && oldMeta.metaFile && path.join(index, path.basename(oldMeta.metaFile));
      if (oldFile && !(written && sameName(written, oldFile))) await fsp.rm(oldFile, { force: true }).catch(() => {});
    };
    await this.content.withFolder(instance.id, kind, { world }, put, { make: true, makeIndex: Boolean(this.appConfig.get().writePrismMetadata) });
    this.arrived.set(place, (this.arrived.get(place) || 0) + 1);
    over(); // (before its own dependencies: another one may be waiting to bring this)
    result.installed.push({ title: projTitle, fileName: file.filename, version: version.versionNumber, isDep });
    // a mod that came with another is written down as such, so the profile
    // can say so and offer to remove it when nothing needs it; one the person
    // installs (or updates) themselves is theirs
    if (kind === 'mods' && idx.folder) {
      const game = path.dirname(idx.folder);
      if (isDep) await autodeps.markAuto(game, key, { name: projTitle, forName }).catch(() => {});
      else if (!replaceFile) await autodeps.forgetAuto(game, [key]).catch(() => {});
    }

    // required dependencies
    if (!this.appConfig.get().autoInstallDependencies) return;
    const deps = version.dependencies.filter((d) => d.type === 'required' && d.projectId);
    if (!deps.length) return;
    let depProjects = [];
    try {
      depProjects = source === 'curseforge' ? await curseforge.mods(deps.map((d) => d.projectId)) : await modrinth.projects(deps.map((d) => d.projectId));
    } catch {
      depProjects = [];
    }
    for (const d of deps) {
      const p = depProjects.find((x) => String(x.id) === String(d.projectId));
      const fresh = await this.installedIndex(instance, kind, world);
      if (fresh.byProject.has(`${source}:${d.projectId}`)) continue;
      if (p && fresh.names.some((n) => (n.modId && (n.modId === norm(p.slug) || n.modId === norm(p.title))) || (n.name && n.name === norm(p.title)))) continue;
      try {
        await this.installOne({ source, projectId: d.projectId, versionId: source === 'modrinth' ? d.versionId : undefined, instance, kind, world, title: p ? p.title : d.projectId, result, seen, task, isDep: true, forName: projTitle });
      } catch (e) {
        result.failed.push({ title: p ? p.title : d.projectId, reason: textOf(e) });
      }
    }
  }

  // ---------- updates ----------
  async checkUpdates(instanceId, kind = 'mods', { world } = {}) {
    const instance = await this.instances.get(instanceId);
    const { items } = await this.content.list(instanceId, kind, { world });
    const pref = this.prefRank();
    const mc = instance.mcVersion ? [instance.mcVersion] : [];
    const loaders = kind === 'mods' ? loadersFor(instance) : undefined;
    const updates = {};
    const identified = {};
    const errors = {}; // service -> { code, message }: what it couldn't check

    // a locked file is never updated
    const files = items.filter((i) => !i.isDir && !i.locked);
    // 1) Modrinth entries with metadata
    const mrByAlgo = { sha1: [], sha512: [] };
    const hashToItem = new Map();
    for (const it of files) {
      if (it.meta && it.meta.provider === 'modrinth' && it.meta.hash && mrByAlgo[it.meta.hashFormat]) {
        mrByAlgo[it.meta.hashFormat].push(it.meta.hash);
        hashToItem.set(it.meta.hash, it);
      }
    }
    // 2) unknown files: identify by sha1 on Modrinth
    const unknown = files.filter((i) => !i.meta);
    const sha1Map = new Map();
    for (const it of unknown) {
      try {
        const h = await hashFile(it.path, 'sha1');
        sha1Map.set(h, it);
      } catch {
        /* unreadable */
      }
    }
    if (sha1Map.size) {
      try {
        const found = await withDeadline(modrinth.versionsByHash([...sha1Map.keys()], 'sha1'), UPDATE_DEADLINE);
        for (const [h, v] of Object.entries(found)) {
          const it = sha1Map.get(h);
          identified[it.fileName] = { source: 'modrinth', projectId: v.projectId, versionId: v.id };
          mrByAlgo.sha1.push(h);
          hashToItem.set(h, it);
          sha1Map.delete(h);
        }
      } catch (e) {
        errors.modrinth = serviceError(e);
      }
    }
    for (const algo of ['sha1', 'sha512']) {
      const list = mrByAlgo[algo];
      if (!list.length || errors.modrinth) continue;
      try {
        const latest = await withDeadline(modrinth.latestByHash(list, algo, { loaders, gameVersions: mc }), UPDATE_DEADLINE);
        for (const [h, v] of Object.entries(latest)) {
          const it = hashToItem.get(h);
          if (!it) continue;
          const currentId = String((it.meta ? it.meta.fileId : identified[it.fileName] && identified[it.fileName].versionId) || '');
          // the newest there is for this game is the one it has
          if (String(v.id) === currentId) continue;
          let target = v;
          if ((RANK[v.type] ?? 0) > pref) {
            const all = await modrinth.versions(v.projectId, { loaders, gameVersions: mc }).catch(() => []);
            target = this.pickBest(all.filter((x) => (RANK[x.type] ?? 0) <= pref)) || null;
            // the one it has may be a beta newer than the newest stable one: never back,
            // unless what it has is for another Minecraft or loader
            if (target) {
              const cur = all.find((x) => String(x.id) === currentId) || (await modrinth.version(currentId).catch(() => null));
              if (!cur) target = null;
              else if (runsOn(cur, mc, loaders) && time(cur.date) >= time(target.date)) target = null;
            }
          }
          if (target && String(target.id) !== currentId) {
            // (many mods name every version's file the same: the file is told by its hash)
            const fileNow = target.files.find((f) => f.primary) || target.files[0];
            if (fileNow && Object.values(fileNow.hashes || {}).some((x) => String(x).toLowerCase() === h.toLowerCase())) continue;
            updates[it.fileName] = { source: 'modrinth', projectId: v.projectId, versionId: target.id, versionNumber: target.versionNumber, type: target.type, date: target.date };
          }
        }
      } catch (e) {
        errors.modrinth = serviceError(e);
      }
    }

    // 3) CurseForge entries
    if (curseforge.available()) {
      const cfItems = files.filter((i) => i.meta && i.meta.provider === 'curseforge');
      // identify still-unknown files by fingerprint
      if (sha1Map.size) {
        try {
          const fps = new Map();
          for (const it of sha1Map.values()) fps.set(await curseFingerprint(it.path), it);
          const matches = await withDeadline(curseforge.fingerprints([...fps.keys()]), UPDATE_DEADLINE);
          for (const m of matches) {
            const it = fps.get(m.file.files[0].fingerprint);
            if (!it) continue;
            identified[it.fileName] = { source: 'curseforge', projectId: m.projectId, versionId: m.file.id };
            cfItems.push({ ...it, meta: { provider: 'curseforge', projectId: m.projectId, fileId: m.file.id, loaders: m.file.loaders } });
          }
        } catch (e) {
          errors.curseforge = serviceError(e);
        }
      }
      if (cfItems.length && !errors.curseforge) {
        try {
          const mods = await withDeadline(curseforge.mods(cfItems.map((i) => i.meta.projectId)), UPDATE_DEADLINE);
          const accepted = (loaders || []).filter((l) => LOADER_TYPES[l]);
          for (const it of cfItems) {
            const mod = mods.find((m) => String(m.id) === String(it.meta.projectId));
            if (!mod) continue;
            // the newest file for this game, of the loader the installed one is for;
            // else of the first of the profile's loaders that has one (Quilt: its own, then Fabric)
            const files = (mod._latestFilesIndexes || []).filter((x) => (!mc.length || x.gameVersion === mc[0]) && x.releaseType - 1 <= pref);
            const newest = (list) => list.sort((a, b) => b.fileId - a.fileId)[0];
            let best;
            if (kind !== 'mods' || !(loaders || []).length) best = newest(files);
            else {
              const own = accepted.filter((l) => ((it.meta && it.meta.loaders) || []).map((x) => String(x).toLowerCase()).includes(l));
              for (const l of new Set([...own, ...accepted])) {
                best = newest(files.filter((x) => x.modLoader === LOADER_TYPES[l]));
                if (best) break;
              }
              // (0 or nothing: it says no loader)
              const any = newest(files.filter((x) => !x.modLoader));
              if (any && (!best || any.fileId > best.fileId)) best = any;
            }
            // a lower file id is only "older" for the same game version: after moving
            // the profile to an older Minecraft, its file is the one to go to
            const forOtherVersion = mc.length && it.meta.mcVersions && it.meta.mcVersions.length && !it.meta.mcVersions.includes(mc[0]);
            if (best && String(best.fileId) !== String(it.meta.fileId) && (best.fileId > Number(it.meta.fileId) || forOtherVersion)) {
              updates[it.fileName] = { source: 'curseforge', projectId: String(mod.id), versionId: String(best.fileId), versionNumber: best.filename, type: ['', 'release', 'beta', 'alpha'][best.releaseType] || 'release' };
            }
          }
        } catch (e) {
          errors.curseforge = serviceError(e);
        }
      }
    }

    const res = { updates, identified, errors, checkedAt: Date.now(), profile: profileKey(instance) };
    // with a service down, check again next time instead of keeping a partial answer
    if (!Object.keys(errors).length) this.updateCache.set(`${instanceId}|${kind}|${world || ''}`, res);
    return res;
  }

  async cachedUpdates(instanceId, kind = 'mods', world) {
    const key = `${instanceId}|${kind}|${world || ''}`;
    const res = this.updateCache.get(key);
    if (!res) return null;
    const instance = await this.instances.get(instanceId).catch(() => null);
    if (!instance || res.profile !== profileKey(instance)) {
      this.updateCache.delete(key);
      return null;
    }
    return res;
  }

  // A file turned on or off has another name: what was found out about it stays
  async fileRenamed(instanceId, kind, from, to, world) {
    const res = await this.cachedUpdates(instanceId, kind, world);
    if (!res || from === to) return;
    for (const known of [res.updates, res.identified]) {
      if (!known || !Object.hasOwn(known, from)) continue;
      known[to] = known[from];
      delete known[from];
    }
  }

  async applyUpdate(instanceId, kind, fileName, upd, { world, reason = 'update' } = {}) {
    const instance = await this.instances.get(instanceId);
    const baseName = fileName.toLowerCase().endsWith('.disabled') ? fileName.slice(0, -9) : fileName;
    // remember what was installed, to show it as "previous" and go back to it
    try {
      const was = await this.identify(instanceId, kind, fileName, { world });
      if (was && was.versionId && String(was.versionId) !== String(upd.versionId)) {
        await this.rememberPrevious(instanceId, `${was.source}:${was.projectId}`, { versionId: was.versionId, versionNumber: was.versionNumber || '', fileName: baseName, at: Date.now(), reason });
      }
    } catch {
      /* only a convenience */
    }
    return this.tasks.run(tr('Actualizando {name}', { name: baseName }), { kind: 'update', instanceId }, async (task) => {
      const result = { installed: [], skipped: [], blocked: [], failed: [] };
      // keep disabled state: rename back after install if it was disabled
      const wasDisabled = fileName.toLowerCase().endsWith('.disabled');
      // a locked file changed by hand (another version chosen) stays locked
      const wasLocked = Boolean(((await this.content.list(instanceId, kind, { world }).catch(() => ({ items: [] }))).items.find((i) => i.fileName === fileName) || {}).locked);
      await this.installOne({ source: upd.source, projectId: upd.projectId, versionId: upd.versionId, instance, kind, world, result, seen: new Set(), task, isDep: false, replaceFile: baseName });
      if (wasLocked) for (const i of result.installed) if (i.fileName && !i.isDep) await this.content.setLocked(instanceId, kind, i.fileName, true, { world }).catch(() => {});
      if (wasDisabled) {
        for (const i of result.installed) {
          await this.content
            .withFolder(instanceId, kind, { world }, async ({ folder }) => {
              const p = await resolveInside(folder, i.fileName);
              await fsp.rename(p, `${p}.disabled`);
            })
            .catch(() => {});
        }
      }
      const cache = await this.cachedUpdates(instanceId, kind, world);
      if (cache) delete cache.updates[fileName];
      this.emit('content:changed', { instanceId, kind });
      return result;
    });
  }

  // ---------- versions of installed content ----------
  // Which project and version an installed file is: its metadata, the last
  // update check, or a lookup of its hash on Modrinth and CurseForge.
  // sure: null only when both were asked; one that didn't answer is an error
  async identify(instanceId, kind, fileName, { world, sure = false } = {}) {
    const { items } = await this.content.list(instanceId, kind, { world });
    const it = items.find((i) => i.fileName === fileName);
    if (!it) throw new UserError('Ese archivo ya no está en el perfil');
    if (it.meta && it.meta.provider && it.meta.projectId) return { source: it.meta.provider, projectId: String(it.meta.projectId), versionId: String(it.meta.fileId || ''), versionNumber: it.meta.versionNumber || it.version || '', item: it };
    const cached = await this.cachedUpdates(instanceId, kind, world);
    if (cached && cached.identified && cached.identified[fileName]) return { ...cached.identified[fileName], projectId: String(cached.identified[fileName].projectId), versionId: String(cached.identified[fileName].versionId), item: it };
    if (it.isDir) return null;
    let down = null;
    try {
      const h = await hashFile(it.path, 'sha1');
      const v = (await modrinth.versionsByHash([h], 'sha1'))[h];
      if (v) return { source: 'modrinth', projectId: String(v.projectId), versionId: String(v.id), versionNumber: v.versionNumber, item: it };
    } catch (e) {
      down = e; // offline
    }
    if (curseforge.available()) {
      try {
        const m = (await curseforge.fingerprints([await curseFingerprint(it.path)]))[0];
        if (m) return { source: 'curseforge', projectId: String(m.projectId), versionId: String(m.file.id), versionNumber: m.file.versionNumber, item: it };
      } catch (e) {
        down = down || e;
      }
    }
    if (sure && down) throw down;
    return null;
  }

  // The project an installed file belongs to (for opening its page)
  async projectOf(instanceId, kind, fileName, opts = {}) {
    const id = await this.identify(instanceId, kind, fileName, { ...opts, sure: true });
    return id ? { source: id.source, projectId: id.projectId } : null;
  }

  // Versions of a project, newest first, each marked compatible or not with
  // the instance (see shared/compat.js). `all`: include incompatible ones.
  async projectVersions(source, projectId, instance, kind, { all = false } = {}) {
    const type = TYPE_OF_KIND[kind] || 'mod';
    let list = [];
    if (source === 'curseforge') {
      if (!all && (type === 'mod' || type === 'datapack')) {
        const loaders = type === 'mod' ? modLoadersFor(instance) : [undefined];
        for (const l of loaders.length ? loaders : [undefined]) list.push(...(await curseforge.files(projectId, { gameVersion: instance.mcVersion, loader: l, pageSize: 50 })));
      } else {
        for (let i = 0; i < 4; i++) {
          const page = await curseforge.files(projectId, { pageSize: 50, index: i * 50 });
          list.push(...page);
          if (page.length < 50) break;
        }
      }
    } else {
      list = await modrinth.versions(projectId, {});
    }
    const seen = new Set();
    list = list.filter((v) => !seen.has(v.id) && seen.add(v.id));
    return list
      .map((v) => ({ ...v, compatible: versionCompatible(v, instance, type) }))
      .filter((v) => all || v.compatible)
      .sort((a, b) => time(b.date) - time(a.date));
  }

  // For the "Switch version" dialog
  async versionsFor(instanceId, kind, fileName, { world, all = false } = {}) {
    const instance = await this.instances.get(instanceId);
    const id = await this.identify(instanceId, kind, fileName, { world, sure: true });
    if (!id) throw Object.assign(new UserError('Este archivo se agregó a mano y no está en CurseForge ni Modrinth: no hay otras versiones.'), { code: 'UNKNOWN_FILE' });
    let versions = await this.projectVersions(id.source, id.projectId, instance, kind, { all });
    // the installed version is always in the list, compatible or not
    if (id.versionId && !versions.some((v) => String(v.id) === id.versionId)) {
      try {
        const cur = id.source === 'curseforge' ? await curseforge.file(id.projectId, id.versionId) : await modrinth.version(id.versionId);
        versions = [...versions, { ...cur, compatible: versionCompatible(cur, instance, TYPE_OF_KIND[kind]) }].sort((a, b) => time(b.date) - time(a.date));
      } catch {
        /* not available any more */
      }
    }
    const previous = (await this.previousVersions(instanceId))[`${id.source}:${id.projectId}`] || null;
    return { source: id.source, projectId: id.projectId, current: id.versionId, currentNumber: id.versionNumber, previous, versions };
  }

  async changelog(source, projectId, versionId) {
    if (source === 'curseforge') return { format: 'html', text: await curseforge.changelog(projectId, versionId).catch(() => '') };
    const v = await modrinth.version(versionId);
    return { format: 'markdown', text: v.changelog || '' };
  }

  // The version each project had before its last update or switch, kept in
  // the instance folder (.havihub-versions.json) so it travels with it.
  async previousVersions(instanceId) {
    const root = await this.instances.locate(instanceId).catch(() => null);
    if (!root) return {};
    const { value } = await readJsonState(path.join(root, '.havihub-versions.json')).catch(() => ({}));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  async rememberPrevious(instanceId, key, entry) {
    const root = await this.instances.locate(instanceId);
    const file = path.join(root, '.havihub-versions.json');
    await withFile(file, async () => {
      const { state } = await readJsonState(file);
      const all = await this.previousVersions(instanceId);
      all[key] = entry;
      if (state === 'damaged') await setAside(file);
      await writeJson(file, all, 2);
    });
  }

  async switchVersion(instanceId, kind, fileName, target, { world } = {}) {
    return this.applyUpdate(instanceId, kind, fileName, target, { world, reason: 'switch' });
  }

  async updateAll(instanceId, kind = 'mods', { world } = {}) {
    const cache = (await this.cachedUpdates(instanceId, kind, world)) || (await this.checkUpdates(instanceId, kind, { world }));
    await this.content.checkPins(instanceId, kind, { world });
    const out = { installed: [], skipped: [], blocked: [], failed: [] };
    for (const [fileName, upd] of Object.entries(cache.updates)) {
      try {
        const r = await this.applyUpdate(instanceId, kind, fileName, upd, { world });
        for (const k of Object.keys(out)) out[k].push(...r[k]);
      } catch (e) {
        if (e && e.code === 'CANCELLED') break;
        out.failed.push({ title: fileName, reason: textOf(e) });
      }
    }
    return out;
  }

  // ---------- moving a profile to another Minecraft or loader ----------
  // What would happen to its mods: the ones that have a version for the new
  // game (they move to it), the ones that don't (left off), and the ones no
  // service knows (left as they are). Nothing changes here.
  async planVersionChange(instanceId, { mcVersion, loader } = {}) {
    const instance = await this.instances.get(instanceId);
    const loaderId = loader === undefined ? (instance.loader && instance.loader.id) || null : loader && loader !== 'vanilla' ? loader : null;
    const target = { ...instance, mcVersion: mcVersion || instance.mcVersion, loader: loaderId ? { id: loaderId } : null };
    const plan = { mcVersion: target.mcVersion, loader: loaderId, updates: [], missing: [], unknown: [], same: 0, errors: {} };
    // without a loader the game loads no mods: nothing to move
    if (!loaderId) return plan;
    const { items } = await this.content.list(instanceId, 'mods');
    const files = items.filter((i) => !i.isDir);
    if (!files.length) return plan;
    const brief = (it) => ({ fileName: it.fileName, name: it.name, version: it.version || '', enabled: it.enabled });

    // which project each file is: its metadata, or its hash on Modrinth / CurseForge
    const ids = new Map(); // fileName → { source, projectId, versionId }
    const unknown = [];
    for (const it of files) {
      if (it.meta && it.meta.provider && it.meta.projectId) ids.set(it.fileName, { source: it.meta.provider, projectId: String(it.meta.projectId), versionId: String(it.meta.fileId || '') });
      else unknown.push(it);
    }
    if (unknown.length) {
      const bySha = new Map();
      for (const it of unknown) {
        const h = await hashFile(it.path, 'sha1').catch(() => null);
        if (h) bySha.set(h, it);
      }
      try {
        const found = bySha.size ? await withDeadline(modrinth.versionsByHash([...bySha.keys()], 'sha1'), UPDATE_DEADLINE) : {};
        for (const [h, v] of Object.entries(found)) {
          ids.set(bySha.get(h).fileName, { source: 'modrinth', projectId: String(v.projectId), versionId: String(v.id) });
          bySha.delete(h);
        }
      } catch (e) {
        plan.errors.modrinth = serviceError(e);
      }
      if (bySha.size && curseforge.available()) {
        try {
          const fps = new Map();
          for (const it of bySha.values()) fps.set(await curseFingerprint(it.path), it);
          for (const m of await withDeadline(curseforge.fingerprints([...fps.keys()]), UPDATE_DEADLINE)) {
            const it = fps.get(m.file.files[0].fingerprint);
            if (it) ids.set(it.fileName, { source: 'curseforge', projectId: String(m.projectId), versionId: String(m.file.id) });
          }
        } catch (e) {
          plan.errors.curseforge = serviceError(e);
        }
      }
    }

    // the version each one would move to, a few at a time
    const queue = files.slice();
    const work = async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        const id = ids.get(it.fileName);
        if (!id) {
          plan.unknown.push(brief(it));
          continue;
        }
        if (id.source === 'curseforge' && !curseforge.available()) {
          plan.unknown.push(brief(it));
          continue;
        }
        let best = null;
        try {
          best = await withDeadline(this.bestVersion(id.source, id.projectId, target, 'mods', id.versionId), UPDATE_DEADLINE);
        } catch (e) {
          // a project the site no longer has is not a connection problem
          if (!(e && (e.status === 404 || e.status === 410))) plan.errors[id.source] = serviceError(e);
          plan.unknown.push(brief(it));
          continue;
        }
        if (!best) plan.missing.push(brief(it));
        else if (String(best.id) === id.versionId || best.keeps === id.versionId) plan.same++;
        else plan.updates.push({ ...brief(it), to: best.versionNumber || '', upd: { source: id.source, projectId: id.projectId, versionId: String(best.id), versionNumber: best.versionNumber, type: best.type } });
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, work));
    const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    plan.updates.sort(byName);
    plan.missing.sort(byName);
    plan.unknown.sort(byName);
    return plan;
  }

  // Moves the profile (its history keeps a point first) and its mods: each
  // one to its version for the new game; the ones without one are turned off
  // (back on with a click once their version comes out).
  async applyVersionChange(instanceId, target, opts) {
    if (this.changing.has(instanceId)) throw new UserError('Este perfil ya está cambiando de versión. Espera a que termine.');
    this.changing.add(instanceId);
    try {
      return await this.changeVersion(instanceId, target, opts);
    } finally {
      this.changing.delete(instanceId);
    }
  }

  async changeVersion(instanceId, { mcVersion, loader, loaderVersion, plan }, { setVersion, snapshot } = {}) {
    const out = { installed: [], skipped: [], blocked: [], failed: [], disabled: [] };
    if (snapshot) await snapshot().catch(() => {});
    await setVersion({ mcVersion, loader, loaderVersion });
    this.updateCache.clear();
    if (!plan) return out;
    const off = new Set((plan.missing || []).filter((m) => m.enabled).map((m) => m.fileName));
    let stopped = false;
    for (const u of plan.updates || []) {
      // cancelled: no more downloads, but what is for the old game goes off
      if (stopped) {
        if (u.enabled) off.add(u.fileName);
        continue;
      }
      try {
        const r = await this.applyUpdate(instanceId, 'mods', u.fileName, u.upd, { reason: 'version' });
        for (const k of ['installed', 'skipped', 'blocked', 'failed']) out[k].push(...(r[k] || []));
        // its new file didn't come: the old one, for the other game, stays off
        if (!(r.installed || []).length && u.enabled) off.add(u.fileName);
      } catch (e) {
        stopped = Boolean(e && e.code === 'CANCELLED');
        out.failed.push({ title: u.name, reason: textOf(e) });
        if (u.enabled) off.add(u.fileName);
      }
    }
    for (const fileName of off) {
      try {
        await this.content.setEnabled(instanceId, 'mods', fileName, false);
        out.disabled.push(((plan.missing || []).concat(plan.updates || []).find((m) => m.fileName === fileName) || { name: fileName }).name);
      } catch {
        /* already gone */
      }
    }
    this.emit('content:changed', { instanceId, kind: 'mods' });
    return out;
  }

  // "provider:projectId" of what a profile has, metadata or not (adopt.js)
  async installedKeys(instanceId, kind, { world } = {}) {
    return withDeadline(installedKeys({ content: this.content, appConfig: this.appConfig }, instanceId, kind, { world }), UPDATE_DEADLINE);
  }

  // Look up platform info (author, env) for installed files that only have metadata
  async enrich(items) {
    const mrIds = [...new Set(items.filter((i) => i.meta && i.meta.provider === 'modrinth').map((i) => i.meta.projectId))];
    const cfIds = [...new Set(items.filter((i) => i.meta && i.meta.provider === 'curseforge').map((i) => i.meta.projectId))];
    const out = {};
    try {
      for (const p of await modrinth.projects(mrIds)) out[`modrinth:${p.id}`] = { title: p.title, icon: p.icon, author: p.author, clientSide: p.clientSide, serverSide: p.serverSide, env: p.env, url: p.url, categories: p.categories || [] };
    } catch {
      /* offline */
    }
    if (curseforge.available()) {
      try {
        for (const p of await curseforge.mods(cfIds)) out[`curseforge:${p.id}`] = { title: p.title, icon: p.icon, author: p.author, env: p.env, url: p.url, categories: p.categories || [] };
      } catch {
        /* ignore */
      }
    }
    return out;
  }
}

function sideOf(p) {
  if (p.env) return p.env;
  const c = p.clientSide !== 'unsupported';
  const s = p.serverSide !== 'unsupported';
  if (c && !s) return 'client';
  if (s && !c) return 'server';
  return 'both';
}

function capitalize(s) {
  s = String(s || 'release');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

module.exports = { firstBodyImage, withDeadline, Platforms, mergeResults, isSameProject, norm, loadersFor, KIND_BY_TYPE, readMetadata, hashFileMulti };
