// Content that came without metadata: a modpack's files (a .mrpack lists
// them by hash only; its overrides/ folder brings jars as they are) or a mod
// copied by hand. Which Modrinth or CurseForge project each file is, found by
// its hash, gets written as the same metadata Havi Hub writes for what it
// installs itself (Prism's .pw.toml): the catalog then shows the project as
// installed instead of offering it again, an install replaces the file
// instead of adding a second copy, and it can be updated.
const { modrinth } = require('./modrinth');
const { curseforge } = require('./curseforge');
const { hashFile, curseFingerprint } = require('../util/hash');
const { writeMetadata } = require('../prism/content');
const { isPlainFileName } = require('../util/safepath');
const { installedNameKeys } = require('../../shared/sameProject');

// what no platform knows is asked again after a day (a file just published
// may not be listed yet); key: "path|size|mtime"
const RECHECK_UNKNOWN = 24 * 60 * 60 * 1000;
const unknownSince = new Map();
// what was found, for when the metadata isn't written (Ajustes → no
// metadata): key → { source, projectId, versionId, versionNumber }
const known = new Map();
const MAX_CACHE = 20000;

const keyOf = (it) => `${it.path}|${it.size}|${Math.round(it.mtime)}`;

function remember(map, key, value) {
  if (map.size >= MAX_CACHE) map.delete(map.keys().next().value);
  map.set(key, value);
}

const capitalize = (s) => {
  const t = String(s || 'release');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const LOADER_ONLY = ['minecraft', 'datapack', 'iris', 'optifine', 'canvas', 'vanilla'];

// items: Content.list items. Returns Map baseName → { source, projectId,
// versionId, versionNumber } for the files found now or before.
// deps: { content, appConfig }; services: { modrinth, curseforge } (tests)
async function adoptUnknown({ content, appConfig }, instanceId, kind, { world, items, services = {} } = {}) {
  const mr = services.modrinth || modrinth;
  const cf = services.curseforge || curseforge;
  const list = items || (await content.list(instanceId, kind, { world })).items;
  const out = new Map();
  const todo = [];
  for (const it of list) {
    if (it.isDir || it.meta || !isPlainFileName(it.baseName)) continue;
    const k = keyOf(it);
    if (known.has(k)) {
      out.set(it.baseName, known.get(k));
      continue;
    }
    if (unknownSince.has(k) && Date.now() - unknownSince.get(k) < RECHECK_UNKNOWN) continue;
    todo.push(it);
  }
  if (!todo.length) return out;

  const found = new Map(); // item → { source, version, project }
  // Modrinth, by sha1
  const bySha1 = new Map();
  for (const it of todo) {
    const h = await hashFile(it.path, 'sha1').catch(() => null);
    if (h) bySha1.set(h, it);
  }
  let modrinthAnswered = false;
  try {
    const hashes = [...bySha1.keys()];
    for (let i = 0; i < hashes.length; i += 500) {
      const res = await mr.versionsByHash(hashes.slice(i, i + 500), 'sha1');
      for (const [h, v] of Object.entries(res || {})) if (bySha1.has(h) && v && v.projectId) found.set(bySha1.get(h), { source: 'modrinth', version: v, hash: h });
    }
    modrinthAnswered = true;
  } catch {
    /* offline or Modrinth down: asked again next time */
  }
  // CurseForge, by fingerprint, for the rest (with a key or through the mirror)
  let curseAnswered = !cf.available();
  const rest = todo.filter((it) => !found.has(it));
  if (rest.length && cf.available()) {
    try {
      const byFp = new Map();
      for (const it of rest) {
        const fp = await curseFingerprint(it.path).catch(() => null);
        if (fp !== null && fp !== undefined) byFp.set(fp, it);
      }
      const fps = [...byFp.keys()];
      for (let i = 0; i < fps.length; i += 500) {
        for (const m of await cf.fingerprints(fps.slice(i, i + 500))) {
          const fileFp = m.file && m.file.files && m.file.files[0] ? m.file.files[0].fingerprint : undefined;
          const it = byFp.get(fileFp);
          if (it && m.projectId) found.set(it, { source: 'curseforge', version: m.file, hash: [...bySha1.entries()].find(([, x]) => x === it)?.[0] || '' });
        }
      }
      curseAnswered = true;
    } catch {
      /* no answer */
    }
  }

  // the projects' names and slugs, for the metadata
  const projects = new Map();
  const ids = (source) => [...new Set([...found.values()].filter((f) => f.source === source).map((f) => String(f.version.projectId)))];
  try {
    const mrIds = ids('modrinth');
    for (let i = 0; i < mrIds.length; i += 200) for (const p of await mr.projects(mrIds.slice(i, i + 200))) projects.set(`modrinth:${p.id}`, p);
  } catch {
    /* the file names stay */
  }
  try {
    const cfIds = ids('curseforge');
    if (cfIds.length) for (const p of await cf.mods(cfIds)) projects.set(`curseforge:${p.id}`, p);
  } catch {
    /* the file names stay */
  }

  const write = appConfig && appConfig.get().writePrismMetadata !== false;
  // (nothing is written where the profile's folder leads somewhere else: the files are still known)
  const own = write && (await content.ownFolder(instanceId, kind, { world }).then(() => true, () => false));
  const indexDir = own ? (await content.metadataFor(instanceId, kind, { world })).indexDir : null;
  for (const it of todo) {
    const f = found.get(it);
    if (!f) {
      // only "not on any platform" when both could answer
      if (modrinthAnswered && curseAnswered) remember(unknownSince, keyOf(it), Date.now());
      continue;
    }
    const v = f.version;
    const p = projects.get(`${f.source}:${v.projectId}`) || null;
    const id = { source: f.source, projectId: String(v.projectId), versionId: String(v.id), versionNumber: v.versionNumber || '' };
    if (own) {
      try {
        await writeMetadata(indexDir, {
          slug: (p && p.slug) || it.baseName.replace(/\.[^.]+$/, ''),
          name: (p && p.title) || it.name || it.baseName,
          filename: it.baseName,
          side: p ? sideOf(p) : 'both',
          loaders: (v.loaders || []).filter((l) => !LOADER_ONLY.includes(l)),
          mcVersions: v.gameVersions || [],
          releaseType: capitalize(v.type),
          versionNumber: v.versionNumber || '',
          hash: f.hash,
          hashFormat: 'sha1',
          provider: f.source,
          url: f.source === 'modrinth' ? ((v.files || []).find((x) => x.hashes && x.hashes.sha1 === f.hash) || {}).url || '' : '',
          projectId: id.projectId,
          fileId: id.versionId,
          dependencies: (v.dependencies || []).filter((d) => d.projectId).map((d) => ({ addonId: d.projectId, type: String(d.type || '').toUpperCase(), version: d.versionId || '' })),
        });
      } catch {
        /* (a file whose metadata can't be written is still known below) */
      }
    }
    remember(known, keyOf(it), id);
    out.set(it.baseName, id);
  }
  return out;
}

function sideOf(p) {
  if (p.env) return p.env;
  const c = p.clientSide !== 'unsupported';
  const s = p.serverSide !== 'unsupported';
  if (c && !s) return 'client';
  if (s && !c) return 'server';
  return 'both';
}

// "provider:projectId" of everything installed: with metadata, and found by hash
async function installedKeys(deps, instanceId, kind, opts = {}) {
  const { items } = await deps.content.list(instanceId, kind, { world: opts.world });
  const keys = new Set(items.filter((i) => i.meta && i.meta.provider && i.meta.projectId).map((i) => `${i.meta.provider}:${i.meta.projectId}`));
  const found = await adoptUnknown(deps, instanceId, kind, { ...opts, items }).catch(() => new Map());
  for (const id of found.values()) keys.add(`${id.source}:${id.projectId}`);
  // and by name, for the same mod from the other service (shared/sameProject.js)
  for (const i of items) for (const k of installedNameKeys(i)) keys.add(k);
  return [...keys];
}

function forgetCache() {
  known.clear();
  unknownSince.clear();
}

module.exports = { adoptUnknown, installedKeys, forgetCache };
