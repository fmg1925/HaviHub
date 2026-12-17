// Favorite projects (a star on a mod, pack or shader): kept in
// config.favoriteProjects so they are at hand in every profile, in both
// layouts. A project that is on CurseForge and on Modrinth is the same
// favorite. CommonJS so the Node tests and the main process can load it.
const { cleanText, LIMITS } = require('./limits.js');
const { projectKey } = require('./hiddenProjects.js');

const MAX_FAVORITES = 500;
const TYPES = new Set(['mod', 'modpack', 'resourcepack', 'shader', 'datapack', 'world']);
const SOURCES = new Set(['curseforge', 'modrinth']);

const httpsOr = (u, max) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, max) : '');

function otherKey(p) {
  const o = p && p.alsoOn;
  return o && SOURCES.has(o.source) && o.id !== undefined && o.id !== null && String(o.id) ? `${o.source}:${o.id}` : '';
}

// What is saved: enough to show it in a list and install it without asking the site first
function favoriteEntry(p, at = Date.now()) {
  const key = projectKey(p);
  if (!key) return null;
  const alsoOn = otherKey(p);
  return {
    key,
    alsoOn,
    source: p.source,
    id: String(p.id),
    slug: cleanText(p.slug || '', LIMITS.generic),
    title: cleanText(p.title || p.slug || p.id, LIMITS.generic),
    author: cleanText(p.author || '', LIMITS.generic),
    description: cleanText(p.description || '', 300),
    type: TYPES.has(p.type) ? p.type : 'mod',
    icon: httpsOr(p.icon, LIMITS.url),
    url: httpsOr(p.url, LIMITS.url),
    at,
  };
}

function favoriteKeys(list) {
  const set = new Set();
  for (const f of Array.isArray(list) ? list : []) {
    if (!f || typeof f !== 'object') continue;
    if (f.key) set.add(String(f.key));
    if (f.alsoOn) set.add(String(f.alsoOn));
  }
  return set;
}

function isFavorite(set, p) {
  if (!set || !set.size || !p) return false;
  const a = projectKey(p);
  const b = otherKey(p);
  return Boolean((a && set.has(a)) || (b && set.has(b)));
}

// The list with p added (once, the newest first)
function withFavorite(list, p, at) {
  const entry = favoriteEntry(p, at);
  if (!entry) return Array.isArray(list) ? list : [];
  const rest = (Array.isArray(list) ? list : []).filter((f) => f && f.key !== entry.key && f.key !== entry.alsoOn && !(entry.alsoOn && f.alsoOn === entry.key));
  return [entry, ...rest].slice(0, MAX_FAVORITES);
}

// The list without the project of that key (or the one it is also on)
function withoutFavorite(list, key) {
  return (Array.isArray(list) ? list : []).filter((f) => f && f.key !== key && f.alsoOn !== key);
}

module.exports = { favoriteEntry, favoriteKeys, isFavorite, withFavorite, withoutFavorite, MAX_FAVORITES };
