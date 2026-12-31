// CurseForge API v1 client, normalized to Havi Hub's common shapes. With an
// API key it talks to CurseForge itself; without one, and when the person
// allows it (Ajustes → Addons), its data comes from a mirror that answers the
// same requests with no key: Curse Tools, and MCIM when that one doesn't answer.
// (Measured on 2026-12-31: Curse Tools under a second, always; MCIM failed most
// searches, after ten seconds.) A mirror gives only data: the files themselves
// are still downloaded from CurseForge, which wants a key for that.
const http = require('../util/http');
const { envFromCurseVersions } = require('./env');
const { UserError } = require('../../shared/usertext');

const BASE = 'https://api.curseforge.com/v1';
const MIRRORS = ['https://api.curse.tools/v1', 'https://mod.mcimirror.top/curseforge/v1'];
const MIRROR_TIMEOUT = 8000; // for each one: then the next is asked
const MIRROR_REST = 5 * 60 * 1000; // one that failed is asked last for a while
const GAME_ID = 432;
const CLASS_IDS = { mod: 6, modpack: 4471, resourcepack: 12, shader: 6552, datapack: 6945, world: 17 };
const CLASS_TYPES = Object.fromEntries(Object.entries(CLASS_IDS).map(([k, v]) => [v, k]));
const LOADER_TYPES = { forge: 1, cauldron: 2, liteloader: 3, fabric: 4, quilt: 5, neoforge: 6 };
const RELEASE_TYPES = { 1: 'release', 2: 'beta', 3: 'alpha' };
const LOADER_NAMES = new Set(['forge', 'fabric', 'quilt', 'neoforge', 'liteloader', 'cauldron']);

let keyProvider = () => '';
function setKeyProvider(fn) {
  keyProvider = fn;
}
// whether the mirror may be used when there is no key (off until the app says)
let mirrorProvider = () => false;
function setMirrorProvider(fn) {
  mirrorProvider = fn;
}

function noKey() {
  const e = new UserError('Para usar CurseForge necesitas una API key de CurseForge (Ajustes → Addons).');
  e.code = 'CF_NO_KEY';
  return e;
}

// where a request goes: CurseForge with the key, or the mirror with no key
// (the mirror answers 500 to a key it does not know, so none is sent there)
function route() {
  const key = keyProvider();
  if (key) return { base: BASE, headers: { 'x-api-key': key, Accept: 'application/json' }, mirror: false };
  if (mirrorProvider()) return { headers: { Accept: 'application/json' }, mirror: true };
  throw noKey();
}

// The mirrors, one after another until one answers. A request it found wrong
// (400) is an answer; a project it doesn't have (404), only when no other has it
const failedAt = new Map();
async function throughMirrors(ask) {
  const resting = (m) => Date.now() - (failedAt.get(m) || -Infinity) < MIRROR_REST;
  const order = [...MIRRORS].sort((a, b) => resting(a) - resting(b));
  let missing = null;
  let last = null;
  for (const base of order) {
    try {
      const r = await ask(base, { timeout: MIRROR_TIMEOUT, retries: 0 });
      failedAt.delete(base);
      return r;
    } catch (e) {
      if (e && e.status === 400) throw e;
      if (e && e.status === 404) missing = missing || e;
      else {
        failedAt.set(base, Date.now());
        last = e;
      }
    }
  }
  throw missing || last;
}

function explain(e, mirror) {
  if (mirror) {
    // a mirror that fails is not the person's key: say what it is (a request
    // it found wrong, or a project it does not have, stays as it is)
    if (!e || (!e.status && e.code !== 'NETWORK') || e.status === 400 || e.status === 404) return e;
    const err = new UserError('No se puede buscar en CurseForge ahora. Con una API key (Ajustes → Addons) funciona siempre.');
    err.code = 'CF_MIRROR';
    err.status = e.status;
    return err;
  }
  if (e.status === 403 || e.status === 401) {
    const err = new UserError('CurseForge rechazó la API key. Revísala en Ajustes → Addons.');
    err.code = 'CF_BAD_KEY';
    return err;
  }
  return e;
}

async function get(path) {
  const r = route();
  try {
    if (r.mirror) return await throughMirrors((base, opts) => http.getJson(`${base}${path}`, { headers: r.headers, ...opts }));
    return await http.getJson(`${r.base}${path}`, { headers: r.headers });
  } catch (e) {
    throw explain(e, r.mirror);
  }
}

async function post(path, body) {
  const r = route();
  try {
    if (r.mirror) return await throughMirrors((base, opts) => http.postJson(`${base}${path}`, body, { headers: r.headers, ...opts }));
    return await http.postJson(`${r.base}${path}`, body, { headers: r.headers });
  } catch (e) {
    throw explain(e, r.mirror);
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function normalizeMod(m) {
  const type = CLASS_TYPES[m.classId] || 'mod';
  const versions = new Set();
  const loaders = new Set();
  for (const idx of m.latestFilesIndexes || []) {
    if (idx.gameVersion) versions.add(idx.gameVersion);
    const l = Object.entries(LOADER_TYPES).find(([, v]) => v === idx.modLoader);
    if (l) loaders.add(l[0]);
  }
  // the newest files tell where the mod runs ("Client" / "Server")
  const latest = [...(m.latestFiles || [])].sort((a, b) => Date.parse(b.fileDate || 0) - Date.parse(a.fileDate || 0));
  let env = '';
  for (const f of latest) {
    env = envFromCurseVersions(f.gameVersions);
    if (env) break;
  }
  return {
    source: 'curseforge',
    id: String(m.id),
    slug: m.slug,
    title: m.name,
    author: (m.authors && m.authors[0] && m.authors[0].name) || '',
    description: m.summary || '',
    icon: (m.logo && (m.logo.thumbnailUrl || m.logo.url)) || null,
    downloads: m.downloadCount || 0,
    follows: m.thumbsUpCount || 0,
    updated: m.dateReleased || m.dateModified || null,
    created: m.dateCreated || null,
    categories: (m.categories || []).map((c) => c.name),
    gameVersions: [...versions],
    loaders: [...loaders],
    type,
    url: (m.links && m.links.websiteUrl) || `https://www.curseforge.com/minecraft/${type === 'mod' ? 'mc-mods' : type + 's'}/${m.slug}`,
    featuredImage: (m.screenshots && m.screenshots[0] && m.screenshots[0].url) || null,
    allowDistribution: m.allowModDistribution !== false,
    classId: m.classId,
    env: type === 'mod' ? env : '',
    _latestFilesIndexes: m.latestFilesIndexes || [],
  };
}

// CurseForge's own file servers and nothing else, whoever gave the data (with no
// key, a mirror)
function ownUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)forgecdn\.net$/i.test(u.hostname) ? url : null;
  } catch {
    return null;
  }
}

function normalizeFile(f) {
  const downloadUrl = ownUrl(f.downloadUrl);
  const gameVersions = [];
  const loaders = [];
  for (const g of f.gameVersions || []) {
    const lower = String(g).toLowerCase();
    if (LOADER_NAMES.has(lower)) loaders.push(lower);
    else if (/^\d/.test(g)) gameVersions.push(g);
  }
  const sha1 = (f.hashes || []).find((h) => h.algo === 1);
  const md5 = (f.hashes || []).find((h) => h.algo === 2);
  return {
    source: 'curseforge',
    projectId: String(f.modId),
    id: String(f.id),
    name: f.displayName || f.fileName,
    versionNumber: f.displayName || f.fileName,
    type: RELEASE_TYPES[f.releaseType] || 'release',
    gameVersions,
    loaders,
    date: f.fileDate,
    downloads: f.downloadCount || 0,
    changelog: '',
    files: [
      {
        filename: f.fileName,
        url: downloadUrl,
        size: f.fileLength,
        primary: true,
        hashes: { ...(sha1 ? { sha1: sha1.value } : {}), ...(md5 ? { md5: md5.value } : {}) },
        fingerprint: f.fileFingerprint,
      },
    ],
    dependencies: (f.dependencies || []).map((d) => ({
      projectId: String(d.modId),
      versionId: null,
      type: { 1: 'embedded', 2: 'optional', 3: 'required', 4: 'tool', 5: 'incompatible', 6: 'include' }[d.relationType] || 'unknown',
    })),
    blocked: !downloadUrl,
    env: envFromCurseVersions(f.gameVersions),
  };
}

const client = {
  // a key of its own: needed to download CurseForge's files
  hasKey: () => Boolean(keyProvider()),
  // its data can be asked for: with a key, or through the mirror
  available: () => Boolean(keyProvider()) || Boolean(mirrorProvider()),
  viaMirror: () => !keyProvider() && Boolean(mirrorProvider()),

  async search({ query = '', type = 'mod', gameVersion, loaders, categoryIds = [], sort = 'relevance', offset = 0, limit = 20 } = {}) {
    const sortField = { relevance: 2, downloads: 6, follows: 2, newest: 11, updated: 3, featured: 1, name: 4 }[sort] || 2;
    const params = new URLSearchParams({ gameId: String(GAME_ID), classId: String(CLASS_IDS[type] || 6), index: String(offset), pageSize: String(Math.min(limit, 50)), sortField: String(sortField), sortOrder: sortField === 4 ? 'asc' : 'desc' });
    if (query) params.set('searchFilter', query);
    if (gameVersion) params.set('gameVersion', gameVersion);
    const lt = (loaders || []).map((l) => LOADER_TYPES[l]).filter(Boolean);
    if (lt.length && (type === 'mod' || type === 'modpack')) params.set('modLoaderTypes', `[${lt.join(',')}]`);
    if (categoryIds.length) params.set('categoryIds', `[${categoryIds.join(',')}]`);
    let res;
    try {
      res = await get(`/mods/search?${params}`);
    } catch (e) {
      if (e.status === 400 && sortField === 11) {
        params.set('sortField', '3');
        res = await get(`/mods/search?${params}`);
      } else throw e;
    }
    return { total: (res.pagination && res.pagination.totalCount) || 0, hits: (res.data || []).map(normalizeMod) };
  },

  // the project a page address names (…/minecraft/texture-packs/<slug>): its id, or null
  async idBySlug(slug, type) {
    const params = new URLSearchParams({ gameId: String(GAME_ID), slug: String(slug), pageSize: '10' });
    if (CLASS_IDS[type]) params.set('classId', String(CLASS_IDS[type]));
    const res = await get(`/mods/search?${params}`);
    const hit = (res.data || []).find((m) => String(m.slug).toLowerCase() === String(slug).toLowerCase());
    return hit ? String(hit.id) : null;
  },

  async project(id) {
    const [{ data: m }, desc] = await Promise.all([get(`/mods/${id}`), get(`/mods/${id}/description`).catch(() => ({ data: '' }))]);
    const base = normalizeMod(m);
    return {
      ...base,
      // (MCIM has no descriptions: then its summary)
      body: desc.data || (base.description ? `<p>${escapeHtml(base.description)}</p>` : ''),
      bodyFormat: 'html',
      gallery: (m.screenshots || []).map((s) => ({ url: s.url, thumb: s.thumbnailUrl || s.url, title: s.title || '', description: s.description || '' })),
      links: {
        source: (m.links && m.links.sourceUrl) || null,
        issues: (m.links && m.links.issuesUrl) || null,
        wiki: (m.links && m.links.wikiUrl) || null,
        discord: null,
        donations: [],
      },
      license: '',
    };
  },

  async mods(ids) {
    if (!ids.length) return [];
    const res = await post('/mods', { modIds: ids.map(Number), filterPcOnly: true });
    return (res.data || []).map(normalizeMod);
  },

  async files(id, { gameVersion, loader, pageSize = 50, index = 0 } = {}) {
    const params = new URLSearchParams({ pageSize: String(pageSize), index: String(index) });
    if (gameVersion) params.set('gameVersion', gameVersion);
    if (loader && LOADER_TYPES[loader]) params.set('modLoaderType', String(LOADER_TYPES[loader]));
    const res = await get(`/mods/${id}/files?${params}`);
    return (res.data || []).map(normalizeFile);
  },

  async file(modId, fileId) {
    const res = await get(`/mods/${modId}/files/${fileId}`);
    return normalizeFile(res.data);
  },

  // the changelog of one file (HTML)
  async changelog(modId, fileId) {
    const res = await get(`/mods/${modId}/files/${fileId}/changelog`);
    return (res && res.data) || '';
  },

  async filesByIds(fileIds) {
    if (!fileIds.length) return [];
    const res = await post('/mods/files', { fileIds: fileIds.map(Number) });
    return (res.data || []).map(normalizeFile);
  },

  async fingerprints(fps) {
    if (!fps.length) return [];
    const res = await post(`/fingerprints/${GAME_ID}`, { fingerprints: fps });
    const matches = (res.data && res.data.exactMatches) || [];
    return matches.map((m) => ({ projectId: String(m.id), file: normalizeFile(m.file), latest: (m.latestFiles || []).map(normalizeFile) }));
  },

  async categories(type = 'mod') {
    const res = await get(`/categories?gameId=${GAME_ID}&classId=${CLASS_IDS[type] || 6}`);
    return (res.data || []).filter((c) => !c.isClass).map((c) => ({ id: String(c.id), name: c.name, slug: c.slug, icon: c.iconUrl }));
  },

  async featured() {
    const res = await post('/mods/featured', { gameId: GAME_ID, excludedModIds: [] });
    const d = res.data || {};
    return { featured: (d.featured || []).map(normalizeMod), popular: (d.popular || []).map(normalizeMod), recentlyUpdated: (d.recentlyUpdated || []).map(normalizeMod) };
  },
};

module.exports = { curseforge: client, setKeyProvider, setMirrorProvider, MIRRORS, forgetFailed: () => failedAt.clear(), normalizeMod, normalizeFile, CLASS_IDS, CLASS_TYPES, LOADER_TYPES };
