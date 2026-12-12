// Projects the person never wants to see again ("No mostrar más"): kept in
// config.hiddenProjects and left out of searches, Explore, Discover and the
// Home page, in both layouts. A project that is on CurseForge and on Modrinth
// is hidden on both. CommonJS so the Node tests and the main process can load it.
const { cleanText, LIMITS } = require('./limits.js');

const MAX_HIDDEN = 2000;
const SOURCES = new Set(['curseforge', 'modrinth']);

const keyOf = (source, id) => `${source}:${id}`;

// "curseforge:238222" for a project as the searches give it ({ source, id, alsoOn })
function projectKey(p) {
  return p && SOURCES.has(p.source) && p.id !== undefined && p.id !== null && String(p.id) ? keyOf(p.source, String(p.id)) : '';
}

function otherKey(p) {
  const o = p && p.alsoOn;
  return o && SOURCES.has(o.source) && o.id !== undefined && o.id !== null && String(o.id) ? keyOf(o.source, String(o.id)) : '';
}

// What is saved for a hidden project: its keys and enough to list it in Settings
function hiddenEntry(p, at = Date.now()) {
  const key = projectKey(p);
  if (!key) return null;
  const icon = typeof p.icon === 'string' && /^https:\/\//.test(p.icon) ? p.icon.slice(0, LIMITS.url) : '';
  return {
    key,
    alsoOn: otherKey(p),
    title: cleanText(p.title || p.slug || p.id, LIMITS.generic),
    type: cleanText(p.type || '', 32),
    icon,
    at,
  };
}

// Every key the list hides
function hiddenKeys(list) {
  const set = new Set();
  for (const h of Array.isArray(list) ? list : []) {
    if (!h || typeof h !== 'object') continue;
    if (h.key) set.add(String(h.key));
    if (h.alsoOn) set.add(String(h.alsoOn));
  }
  return set;
}

function isHidden(set, p) {
  if (!set || !set.size || !p) return false;
  const a = projectKey(p);
  const b = otherKey(p);
  return Boolean((a && set.has(a)) || (b && set.has(b)));
}

// The list with p added (once; the newest last, the oldest dropped past the limit)
function withHidden(list, p, at) {
  const entry = hiddenEntry(p, at);
  if (!entry) return Array.isArray(list) ? list : [];
  const rest = (Array.isArray(list) ? list : []).filter((h) => h && h.key !== entry.key && h.key !== entry.alsoOn && !(entry.alsoOn && h.alsoOn === entry.key));
  return [...rest, entry].slice(-MAX_HIDDEN);
}

// The list without the project of that key (or the one it is also on)
function withoutHidden(list, key) {
  return (Array.isArray(list) ? list : []).filter((h) => h && h.key !== key && h.alsoOn !== key);
}

module.exports = { projectKey, hiddenEntry, hiddenKeys, isHidden, withHidden, withoutHidden, MAX_HIDDEN };
