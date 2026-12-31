// What each profile's mods need from the computer, and what each profile's
// game gets (../modperms.js): kept in <userData>/sandbox (no game reaches it).
//   mods.json      a mod file's hashes and what its code uses (by its hash),
//                  and whether it is the official file of a verified mod
//   verified.json  profile id → what its verified mods got at its last start
//                  (each start looks at its own profile again)
const { app } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const modperms = require('../modperms');
const { curseFingerprintBuffer } = require('../util/hash');
const { fileSums } = require('../filesums');
const { readJson, writeJson } = require('../util/fsx');
const state = require('./state');
const { curseforgeKey } = require('./curseforge-key');

const dir = () => path.join(app.getPath('userData'), 'sandbox');
// a "no" from the platforms is asked again after a day (a file just published
// may not be listed yet); a verified file stays verified
const RECHECK_NO = 24 * 60 * 60 * 1000;

// (2: a CurseForge file is verified by its SHA-1 too, not by its fingerprint
// alone: the answers from before are asked again)
const VERSION = 2;
let cache = null; // { version, files: { "path|size|mtime|ctime|inode": sha1 }, jars: { sha1: { uses, fingerprint, verified, checkedAt } } }
let saveTimer = null;
async function load() {
  if (!cache) {
    const c = await readJson(path.join(dir(), 'mods.json'), {});
    if (c && c.version !== VERSION && c.jars && typeof c.jars === 'object') for (const j of Object.values(c.jars)) if (j && typeof j === 'object') delete j.verified;
    cache = { version: VERSION, files: c && typeof c.files === 'object' && c.files ? c.files : {}, jars: c && typeof c.jars === 'object' && c.jars ? c.jars : {} };
  }
  return cache;
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await fsp.mkdir(dir(), { recursive: true }).catch(() => {});
    await writeJson(path.join(dir(), 'mods.json'), cache, 0).catch(() => {});
  }, 800);
}

// A mod (Content.list item): its hashes and what it uses, read once per file
async function inspect(item) {
  const c = await load();
  // (ctime: a mod that changes its file can set its mtime back, not its ctime)
  const st = await fsp.stat(item.path).catch(() => null);
  if (!st) return null;
  const key = `${item.path}|${st.size}|${st.mtimeMs}|${st.ctimeMs}|${st.ino}`;
  const known = c.files[key];
  if (known && c.jars[known]) return { sha1: known, ...c.jars[known] };
  const r = await modperms.inspectJar(item.path, { curseFingerprintBuffer }).catch(() => null);
  if (!r) return null;
  for (const k of Object.keys(c.files)) if (k.startsWith(`${item.path}|`)) delete c.files[k];
  c.files[key] = r.sha1;
  // (the check before the game and the history want it too: not read again)
  const after = await fsp.stat(item.path).catch(() => null);
  if (after && after.size === st.size && after.mtimeMs === st.mtimeMs && after.ctimeMs === st.ctimeMs) await fileSums.note(item.path, st, r.sha1);
  c.jars[r.sha1] = { ...(c.jars[r.sha1] || {}), uses: r.uses, why: r.why, fingerprint: r.fingerprint };
  save();
  return { sha1: r.sha1, ...c.jars[r.sha1] };
}

// Which verified mod a file is, asked to Modrinth (by its sha1) and to
// CurseForge (by its fingerprint, with a key; it can be forged, so the SHA-1
// CurseForge gives for that file has to be this one's too): { name, perms, source,
// projectId } or null. Network errors: null, and asked again next time.
async function lookup(sha1, fingerprint) {
  const { modrinth } = require('../platforms/modrinth');
  try {
    const v = (await modrinth.versionsByHash([sha1], 'sha1'))[sha1];
    if (v && v.projectId) {
      let hit = modperms.verifiedProject('modrinth', { id: v.projectId });
      if (!hit) {
        const http = require('../util/http');
        const p = await http.getJson(`https://api.modrinth.com/v2/project/${encodeURIComponent(v.projectId)}`);
        hit = modperms.verifiedProject('modrinth', { id: p && p.id, slug: p && p.slug });
      }
      if (hit) return { result: { name: hit.name, perms: hit.perms, source: 'modrinth', projectId: String(v.projectId) } };
      return { result: null, answered: true };
    }
  } catch {
    /* Modrinth didn't answer: CurseForge may */
  }
  if (fingerprint !== null && fingerprint !== undefined && curseforgeKey()) {
    try {
      const { curseforge } = require('../platforms/curseforge');
      const m = (await curseforge.fingerprints([fingerprint]))[0];
      const theirs = m && m.file && m.file.files && m.file.files[0] && m.file.files[0].hashes;
      if (m && m.projectId && theirs && String(theirs.sha1 || '').toLowerCase() === sha1) {
        let hit = modperms.verifiedProject('curseforge', { id: m.projectId });
        if (!hit) {
          const p = await curseforge.project(m.projectId);
          hit = modperms.verifiedProject('curseforge', { id: p && p.id, slug: p && p.slug });
        }
        if (hit) return { result: { name: hit.name, perms: hit.perms, source: 'curseforge', projectId: String(m.projectId) } };
      }
      return { result: null, answered: true };
    } catch {
      /* no answer */
    }
  }
  return { result: null, answered: false };
}

// Whether a mod is worth asking about: what it uses could be granted by being
// verified, or it looks like one of them (the answer comes only from its hash)
function candidate(item, info) {
  const perms = new Set(modperms.VERIFIED.flatMap((v) => v.perms));
  if ((info.uses || []).some((p) => perms.has(p))) return true;
  const words = `${item.modId || ''} ${(item.meta && item.meta.slug) || ''} ${item.name || ''}`.toLowerCase();
  return /voice/.test(words);
}

async function verify(item, info, { network = true } = {}) {
  const c = await load();
  const jar = c.jars[info.sha1] || {};
  if (jar.verified) return jar.verified;
  if (!candidate(item, info)) return null;
  if (jar.verified === false && Date.now() - (jar.checkedAt || 0) < RECHECK_NO) return null;
  if (!network) return null;
  const r = await lookup(info.sha1, info.fingerprint);
  if (r.result || r.answered) {
    c.jars[info.sha1] = { ...jar, verified: r.result || false, checkedAt: Date.now() };
    save();
  }
  return r.result;
}

// A profile's mods with what each uses and whether it is verified
async function profileMods(id, { network = true } = {}) {
  const content = state.services && state.services.content;
  if (!content) return [];
  const { items } = await content.list(id, 'mods').catch(() => ({ items: [] }));
  const out = [];
  for (const m of items) {
    if (m.isDir || !/\.jar$/i.test(m.baseName)) continue;
    const info = await inspect(m);
    if (!info) continue;
    const verified = await verify(m, info, { network }).catch(() => null);
    out.push({ name: m.name, fileName: m.baseName, enabled: m.enabled, uses: info.uses || [], verified: verified ? { name: verified.name, perms: verified.perms } : null });
  }
  return out;
}

// The same, without waiting long on a slow network before a game starts: past
// `ms`, what is already known (the lookup goes on and is kept for next time)
async function modsSoon(id, ms = 8000) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    if (timer.unref) timer.unref();
  });
  try {
    const r = await Promise.race([profileMods(id), late]);
    return r || (await profileMods(id, { network: false }));
  } finally {
    clearTimeout(timer);
  }
}

const sandboxConfig = () => (state.config && state.config.get().sandbox) || {};

// What the profile's options show: for each permission the person can give,
// whether it is given, the mods that use it and the verified ones that get it
async function report(id) {
  const mods = await profileMods(id);
  const sb = sandboxConfig();
  const allow = modperms.allowOf(sb, id);
  const auto = new Set(modperms.grantsFor({ mods }));
  return {
    perms: modperms.permsFor().map((p) => ({
      id: p,
      allowed: allow[p],
      auto: auto.has(p) && !allow[p],
      mods: mods.filter((m) => (m.uses.includes(p) || (m.verified && m.verified.perms.includes(p))) && m.enabled !== false).map((m) => ({ name: m.name, fileName: m.fileName, verified: Boolean(m.verified && m.verified.perms.includes(p)) })),
    })),
  };
}

// The mods that won't work as they are: they use something this profile
// doesn't give and the person wasn't told yet. only: just these files
async function missing(id, { only = null } = {}) {
  const sb = sandboxConfig();
  if (sb.enabled === false && sb.optedOut === true) return [];
  if (Array.isArray(sb.off) && sb.off.includes(id)) return [];
  const mods = await modsSoon(id);
  const ack = sb.ack && typeof sb.ack === 'object' && sb.ack[id] && typeof sb.ack[id] === 'object' ? sb.ack[id] : {};
  return modperms.missing({ allow: modperms.allowOf(sb, id), mods, ack, only });
}

// What every profile's game gets, for the sandbox written before a start:
// the profile starting now is looked at again (its mods may have changed);
// the others keep what their verified mods got at their last start, so a
// game already open isn't changed by the next one
async function grantsByProfile(startingId) {
  const file = path.join(dir(), 'verified.json');
  const saved = await readJson(file, {});
  const auto = saved && typeof saved === 'object' ? saved : {};
  if (startingId) {
    const mods = await modsSoon(startingId).catch(() => null);
    if (mods) {
      const perms = modperms.grantsFor({ mods }).filter((p) => mods.some((m) => m.enabled !== false && m.verified && m.verified.perms.includes(p)));
      if (perms.length) auto[startingId] = perms;
      else delete auto[startingId];
      await fsp.mkdir(dir(), { recursive: true }).catch(() => {});
      await writeJson(file, auto, 0).catch(() => {});
    }
  }
  const sb = sandboxConfig();
  const out = {};
  const ids = new Set([...Object.keys(auto), ...Object.keys((sb.allow && typeof sb.allow === 'object' && sb.allow) || {})]);
  for (const id of ids) {
    const verifiedPerms = Array.isArray(auto[id]) ? auto[id] : [];
    const g = modperms.grantsFor({ allow: modperms.allowOf(sb, id), mods: [{ verified: { perms: verifiedPerms } }] });
    if (g.length) out[id] = g;
  }
  return out;
}

module.exports = { report, missing, grantsByProfile, profileMods };
