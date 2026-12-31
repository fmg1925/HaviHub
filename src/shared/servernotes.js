// Havi Hub's notes about multiplayer servers (src/shared/server-notes.json,
// written by hand: pay to win, scams, gambling, data they ask for…): checked
// here before use, as the list may come from the internet (main/modnotes.js),
// and looked up for a server of the directory or one saved in a profile.
// CommonJS so the Node tests and the main process can load it.
const { cleanText } = require('./limits.js');
const { cleanUrl } = require('./modnotes.js');

// What a note can be about, worst first
const KINDS = ['scam', 'payToWin', 'gambling', 'privacy', 'noAuth', 'cheating', 'moderation', 'ads', 'needsMod', 'closed', 'other'];
const SEVERITIES = ['danger', 'warn', 'info'];
const MAX_SERVERS = 5000;
const MAX_NOTES = 10;
const MAX_KEYS = 20;

// a server's host as it is compared: lower case, no port, no final dot
function hostOf(address) {
  let s = String(address || '').trim().toLowerCase();
  if (s.startsWith('[')) return s.slice(1, s.indexOf(']') > 0 ? s.indexOf(']') : undefined);
  s = s.replace(/:\d+$/, '').replace(/\.$/, '');
  return /^[a-z0-9.-]{1,253}$/.test(s) ? s : '';
}
const isIp = (h) => /^\d+(\.\d+){3}$/.test(h);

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
  return out;
}

const list = (v) => (Array.isArray(v) ? v : v !== undefined && v !== null ? [v] : []);

// The list as it is used: only what is understood; null when it isn't a list
// of notes at all
function cleanServerNotes(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.servers)) return null;
  const version = Number.isInteger(data.version) && data.version > 0 ? data.version : 0;
  const servers = [];
  for (const s of data.servers.slice(0, MAX_SERVERS)) {
    if (!s || typeof s !== 'object' || !s.match || typeof s.match !== 'object') continue;
    const match = {};
    // a domain covers its subdomains (hypixel.net: mc.hypixel.net); an IP, only itself
    const address = list(s.match.address).map(hostOf).filter((h) => h.length >= 3 && h.includes('.')).slice(0, MAX_KEYS);
    if (address.length) match.address = address;
    const modrinth = list(s.match.modrinth).map((x) => cleanText(x, 128).toLowerCase()).filter(Boolean).slice(0, MAX_KEYS);
    if (modrinth.length) match.modrinth = modrinth;
    if (!Object.keys(match).length) continue;
    const notes = list(s.notes).slice(0, MAX_NOTES).map(cleanNote).filter(Boolean);
    if (!notes.length) continue;
    servers.push({ name: cleanText(s.name, 64), match, notes });
  }
  return { version, updated: cleanText(data.updated, 32), servers };
}

// to look the notes up: host → entry, Modrinth id or slug → entry
function indexServerNotes(data) {
  const idx = { address: new Map(), modrinth: new Map() };
  for (const s of (data && data.servers) || []) {
    for (const k of s.match.address || []) if (!idx.address.has(k)) idx.address.set(k, s);
    for (const k of s.match.modrinth || []) if (!idx.modrinth.has(k)) idx.modrinth.set(k, s);
  }
  return idx;
}

// What a server of the directory says of itself, as a note (its page is the
// source): offline mode, no premium accounts checked
function ownNotes(server) {
  const url = cleanUrl(server.url);
  if (!url || !Array.isArray(server.categories) || !server.categories.includes('offline-mode')) return [];
  return [
    {
      kind: 'noAuth',
      severity: 'warn',
      text: {
        es: 'El propio servidor dice en Modrinth que no comprueba las cuentas premium: cualquiera puede entrar con cualquier nombre, también con el tuyo. No uses ahí la misma contraseña que en otros sitios.',
        en: "The server itself says on Modrinth that it doesn't check premium accounts: anyone can join under any name, yours too. Don't use the same password there as elsewhere.",
      },
      evidence: url,
      own: true,
    },
  ];
}

// The notes for a server ({ address } or { ip }, and the directory's { id,
// slug, url, categories }), worst first; [] when there are none
function serverNotesFor(idx, server) {
  if (!server) return [];
  idx = idx || { address: new Map(), modrinth: new Map() };
  const found = new Set();
  const host = hostOf(server.address || server.ip);
  if (host) {
    // the host and each domain it is under: play.x.net, x.net (not net alone)
    const parts = host.split('.');
    const tries = isIp(host) ? [host] : parts.slice(0, -1).map((_, i) => parts.slice(i).join('.')).filter((h) => !isIp(h));
    for (const h of tries) if (idx.address.has(h)) found.add(idx.address.get(h));
  }
  for (const k of [server.id, server.slug]) {
    const m = k ? idx.modrinth.get(String(k).toLowerCase()) : null;
    if (m) found.add(m);
  }
  const notes = [];
  for (const s of found) for (const n of s.notes) notes.push({ ...n, server: s.name });
  for (const n of ownNotes(server)) if (!notes.some((x) => x.kind === n.kind)) notes.push(n);
  const rank = (n) => SEVERITIES.indexOf(n.severity) * 100 + KINDS.indexOf(n.kind);
  return notes.sort((a, b) => rank(a) - rank(b));
}

// A proposed entry for the list, as text to paste in server-notes.json
function serverEntry({ name, address, slug, kind, severity, es, en, evidence }) {
  const match = {};
  const host = hostOf(address);
  if (host) match.address = [host];
  if (slug) match.modrinth = [String(slug)];
  const text = { es: String(es || '').trim() };
  if (String(en || '').trim()) text.en = String(en).trim();
  const note = { kind, severity, text, evidence: String(evidence || '').trim() };
  return JSON.stringify({ name: String(name || host || ''), match, notes: [note] }, null, 2);
}

module.exports = { KINDS, SEVERITIES, hostOf, cleanServerNotes, indexServerNotes, serverNotesFor, serverEntry };
