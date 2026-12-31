// Content that came without metadata: a modpack's files (a .mrpack lists
// them by hash only; its overrides/ folder brings jars as they are) or a mod
// copied by hand. Which Modrinth or CurseForge project each file is, found by
// its hash, gets written as the same metadata Havi Hub writes for what it
// installs itself (Prism's .pw.toml): the catalog then shows the project as
// installed instead of offering it again, an install replaces the file
// instead of adding a second copy, and it can be updated.
const { modrinth } = require('./modrinth');
const { curseforge } = require('./curseforge');
const fsp = require('node:fs/promises');
const { hashFile, curseFingerprint } = require('../util/hash');
const { writeMetadata } = require('../prism/content');
const { isPlainFileName } = require('../util/safepath');
const { installedNameKeys } = require('../../shared/sameProject');
const { knownFiles } = require('../knownfiles');

// what no platform knows is asked again after a day (a file just published
// may not be listed yet); key: "path|size|mtime|ctime|inode" (a program that
// changes the file can set its mtime back, not its ctime)
const RECHECK_UNKNOWN = 24 * 60 * 60 * 1000;
const unknownSince = new Map();
// what was found, for when the metadata isn't written (Ajustes → no
// metadata): key → { source, projectId, versionId, versionNumber }
const known = new Map();
const MAX_CACHE = 20000;

async function keyOf(it) {
  const st = await fsp.stat(it.path).catch(() => null);
  return `${it.path}|${st ? `${st.size}|${st.mtimeMs}|${st.ctimeMs}|${st.ino}` : `${it.size}|${it.mtime}`}`;
}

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
// versionId, versionNumber, sha1 } for the files found now or before.
// check: the ones that have metadata are looked up too (it is written in the
// game folder: it proves nothing), and theirs is left as it is. What is found
// is kept in knownfiles.js. The Map's `answered`: both platforms told about
// all of them (an unknown one is on neither, as far as they say).
// deps: { content, appConfig }; services: { modrinth, curseforge } (tests)
async function adoptUnknown({ content, appConfig }, instanceId, kind, { world, items, services = {}, check = false } = {}) {
  const mr = services.modrinth || modrinth;
  const cf = services.curseforge || curseforge;
  const list = items || (await content.list(instanceId, kind, { world })).items;
  const out = new Map();
  out.answered = true;
  const todo = [];
  const keys = new Map(); // item → its key, from before it was read
  for (const it of list) {
    // (apart: one the list doesn't show, only looked up: security.js)
    if (it.isDir || (it.meta && !check) || !(it.apart || isPlainFileName(it.baseName))) continue;
    const k = await keyOf(it);
    keys.set(it, k);
    if (known.has(k)) {
      out.set(it.baseName, known.get(k));
      continue;
    }
    const no = unknownSince.get(k);
    if (no && Date.now() - no.at < RECHECK_UNKNOWN) {
      if (!no.both) out.answered = false;
      continue;
    }
    // (said by an earlier run of Havi Hub, of these very bytes)
    if (it.sha1 && Math.abs(Date.now() - (await knownFiles.askedAt(it.sha1))) < RECHECK_UNKNOWN) continue;
    todo.push(it);
  }
  if (!todo.length) return out;

  const found = new Map(); // item → { source, version, project }
  // Modrinth, by sha1
  const bySha1 = new Map(); // sha1 → items (the same file twice, under two names)
  const sums = new Map(); // item → sha1
  for (const it of todo) {
    const h = it.sha1 || (await hashFile(it.path, 'sha1').catch(() => null));
    if (!h) continue;
    sums.set(it, h);
    bySha1.set(h, [...(bySha1.get(h) || []), it]);
  }
  let modrinthAnswered = false;
  try {
    const hashes = [...bySha1.keys()];
    for (let i = 0; i < hashes.length; i += 500) {
      const res = await mr.versionsByHash(hashes.slice(i, i + 500), 'sha1');
      for (const [h, v] of Object.entries(res || {})) if (bySha1.has(h) && v && v.projectId) for (const it of bySha1.get(h)) found.set(it, { source: 'modrinth', version: v, hash: h });
    }
    modrinthAnswered = true;
  } catch {
    /* offline or Modrinth down: asked again next time */
  }
  // CurseForge, by fingerprint, for the rest (with a key or through the
  // mirror). Its fingerprint is 32 bits long, and a jar can be given another
  // file's: it is that file only if its SHA-1 is the one CurseForge gives too
  let curseAnswered = !cf.available();
  const rest = todo.filter((it) => !found.has(it));
  let both = rest.length === 0;
  if (rest.length && cf.available()) {
    try {
      const byFp = new Map();
      for (const it of rest) {
        const fp = await curseFingerprint(it.path).catch(() => null);
        if (fp !== null && fp !== undefined) byFp.set(fp, [...(byFp.get(fp) || []), it]);
      }
      const fps = [...byFp.keys()];
      for (let i = 0; i < fps.length; i += 500) {
        for (const m of await cf.fingerprints(fps.slice(i, i + 500))) {
          const f = (m.file && m.file.files && m.file.files[0]) || {};
          const sha1 = String((f.hashes && f.hashes.sha1) || '').toLowerCase();
          if (!sha1 || !m.projectId) continue;
          for (const it of byFp.get(f.fingerprint) || []) if (sums.get(it) === sha1) found.set(it, { source: 'curseforge', version: m.file, hash: sha1 });
        }
      }
      curseAnswered = true;
      both = modrinthAnswered;
    } catch {
      /* no answer */
    }
  }

  if (!both) out.answered = false;
  // (first of all: the game waiting to start may not wait for the names)
  for (const f of found.values()) await knownFiles.add(f.hash, { source: f.source, projectId: f.version.projectId });
  await knownFiles.save();

  // the projects' names and slugs, for the metadata
  const projects = new Map();
  const ids = (source) => [...new Set([...found].filter(([it, f]) => !it.meta && f.source === source).map(([, f]) => String(f.version.projectId)))];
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
  const note = (m) => content.withFolder(instanceId, kind, { world }, ({ index }) => writeMetadata(index, m), { makeIndex: true });
  for (const it of todo) {
    const f = found.get(it);
    if (!f) {
      // only "not on any platform" when both could answer
      if (modrinthAnswered && curseAnswered) remember(unknownSince, keys.get(it), { at: Date.now(), both });
      if (both && sums.has(it)) await knownFiles.noteAsked(sums.get(it));
      continue;
    }
    const v = f.version;
    const p = projects.get(`${f.source}:${v.projectId}`) || null;
    const id = { source: f.source, projectId: String(v.projectId), versionId: String(v.id), versionNumber: v.versionNumber || '', sha1: f.hash };
    if (write && !it.meta && !it.apart) {
      try {
        await note({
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
    remember(known, keys.get(it), id);
    out.set(it.baseName, id);
  }
  await knownFiles.save();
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
