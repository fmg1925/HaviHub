// Havi Hub's notes about mods (src/shared/mod-notes.json, written by hand:
// telemetry, ads, heavy on the processor or memory, incompatibilities…):
// checked here before use, as the list may come from the internet
// (main/modnotes.js), and looked up for a project of a search or a mod of a
// profile. CommonJS so the Node tests and the main process can load it.
const { cleanText } = require('./limits.js');

// What a note can be about, worst first
// (missingMods: a modpack that has to have mods downloaded apart, not in it;
// bloated: a modpack with many mods that aren't what it is for)
const KINDS = ['malware', 'corruption', 'telemetry', 'ads', 'incompatible', 'missingMods', 'bloated', 'cpu', 'memory', 'abandoned', 'needsConfig', 'other'];
const SEVERITIES = ['danger', 'warn', 'info'];
const SOURCES = ['modrinth', 'curseforge', 'modId'];
const MAX_MODS = 5000;
const MAX_NOTES = 10;
const MAX_KEYS = 20;

const key = (s) => cleanText(s, 128).toLowerCase();

function cleanUrl(u) {
  if (typeof u !== 'string' || u.length > 2048) return '';
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : '';
  } catch {
    return '';
  }
}

function cleanNote(n) {
  if (!n || typeof n !== 'object' || !KINDS.includes(n.kind)) return null;
  const text = {};
  for (const lang of ['es', 'en', 'pt']) {
    const s = n.text && typeof n.text === 'object' ? cleanText(n.text[lang], 600) : '';
    if (s) text[lang] = s;
  }
  if (!text.es && !text.en) return null;
  const out = { kind: n.kind, severity: SEVERITIES.includes(n.severity) ? n.severity : 'info', text };
  const evidence = cleanUrl(n.evidence);
  if (evidence) out.evidence = evidence;
  // the servers it explains (the mod's connections to them are not noted
  // again on this computer: main/modreview.js)
  if (Array.isArray(n.hosts)) {
    const h = n.hosts.map((x) => String(x || '').toLowerCase()).filter((x) => /^[a-z0-9.-]{3,253}$/.test(x)).slice(0, 20);
    if (h.length) out.hosts = h;
  }
  // incompatible: with these mods (names, as written)
  if (Array.isArray(n.with)) {
    const w = n.with.map((x) => cleanText(x, 64)).filter(Boolean).slice(0, 30);
    if (w.length) out.with = w;
  }
  return out;
}

// The list as it is used: only what is understood, nothing longer than it
// should be; null when it isn't a list of notes at all
function cleanNotes(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.mods)) return null;
  const version = Number.isInteger(data.version) && data.version > 0 ? data.version : 0;
  const mods = [];
  for (const m of data.mods.slice(0, MAX_MODS)) {
    if (!m || typeof m !== 'object' || !m.match || typeof m.match !== 'object') continue;
    const match = {};
    for (const s of SOURCES) {
      const v = m.match[s];
      const list = (Array.isArray(v) ? v : v !== undefined && v !== null ? [v] : []).map((x) => key(x)).filter(Boolean).slice(0, MAX_KEYS);
      if (list.length) match[s] = list;
    }
    if (!Object.keys(match).length) continue;
    const notes = (Array.isArray(m.notes) ? m.notes : []).slice(0, MAX_NOTES).map(cleanNote).filter(Boolean);
    if (!notes.length) continue;
    mods.push({ name: cleanText(m.name, 64), match, notes });
  }
  return { version, updated: cleanText(data.updated, 32), mods };
}

// source → key → the mod's entry, to look the notes up
function indexNotes(list) {
  const idx = { modrinth: new Map(), curseforge: new Map(), modId: new Map() };
  for (const m of (list && list.mods) || []) for (const s of SOURCES) for (const k of m.match[s] || []) if (!idx[s].has(k)) idx[s].set(k, m);
  return idx;
}

// The notes for a project of a search ({ source, id, slug, alsoOn }) or a
// mod of a profile ({ modId, meta: { provider, projectId, slug } }), worst
// first; [] when there are none
function notesFor(idx, item) {
  if (!idx || !item) return [];
  const found = new Set();
  const look = (source, value) => {
    const k = value === undefined || value === null ? '' : key(value);
    const m = k && idx[source] ? idx[source].get(k) : null;
    if (m) found.add(m);
  };
  const project = (source, id, slug) => {
    if (!SOURCES.includes(source) || source === 'modId') return;
    look(source, id);
    look(source, slug);
  };
  project(item.source, item.id, item.slug);
  if (item.alsoOn) project(item.alsoOn.source, item.alsoOn.id, item.alsoOn.slug);
  if (item.meta) project(item.meta.provider, item.meta.projectId, item.meta.slug);
  if (item.modId) look('modId', item.modId);
  const notes = [];
  for (const m of found) for (const n of m.notes) notes.push({ ...n, mod: m.name });
  const rank = (n) => SEVERITIES.indexOf(n.severity) * 100 + KINDS.indexOf(n.kind);
  return notes.sort((a, b) => rank(a) - rank(b));
}

module.exports = { KINDS, SEVERITIES, cleanNote, cleanNotes, indexNotes, notesFor, cleanUrl };

// A proposed entry for the list, as text to paste in mod-notes.json: a mod
// or a modpack of Modrinth or CurseForge (source, id, slug) or a mod id
function modEntry({ name, source, id, slug, modId, kind, severity, es, en, evidence }) {
  const match = {};
  const keys = [id, slug].map((x) => String(x || '').trim()).filter(Boolean);
  if ((source === 'modrinth' || source === 'curseforge') && keys.length) match[source] = keys;
  if (String(modId || '').trim()) match.modId = [String(modId).trim()];
  const text = { es: String(es || '').trim() };
  if (String(en || '').trim()) text.en = String(en).trim();
  const link = String(evidence || '').trim();
  return JSON.stringify({ name: String(name || ''), match, notes: [{ kind, severity, text, ...(link ? { evidence: link } : {}) }] }, null, 2);
}

module.exports.modEntry = modEntry;
