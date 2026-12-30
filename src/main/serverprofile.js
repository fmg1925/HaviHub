// A profile made for a modded server, from what the server says of itself
// (serverping.js forgeMods): its Minecraft version, its loader and the mods a
// player needs, each found on Modrinth or CurseForge by its id, in the
// version closest to the server's. The person sees the list (what was found,
// what wasn't) before anything is made.
//
// Only what the server tells: Forge servers list their mods (1.7 to 1.20.x);
// NeoForge from 20.4 and Fabric servers don't, and then there is nothing to
// build from (a server on Modrinth's list with its modpack installs that
// modpack instead: the Servers page).
const { ping, parseAddress } = require('./serverping');
const { LIMITS, cleanText } = require('../shared/limits');

// ids that are the game or the loader, never something to install
const SKIP = new Set(['minecraft', 'forge', 'neoforge', 'fml', 'mcp', 'fabricloader', 'java']);

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// "1.20.1", "Paper 1.20.1", "26.2"… → the version, or ''
function mcVersionOf(name) {
  const m = /\b(1\.\d{1,2}(?:\.\d{1,2})?|[2-9]\d\.\d{1,2}(?:\.\d{1,2})?)\b/.exec(String(name || ''));
  return m ? m[1] : '';
}

// The name proposed for the profile: the first line of what the server says
// of itself. Never its address: the profile's name shows everywhere, and on
// the person's Discord ("Jugando …"). '' when that line has it too.
function profileName(motd, address) {
  const line = String(motd || '')
    .split('\n')
    .map((l) => cleanText(l, LIMITS.serverName))
    .find((l) => /[\p{L}\p{N}]/u.test(l));
  if (!line || /\d{1,3}(\.\d{1,3}){3}/.test(line)) return '';
  const host = ((parseAddress(address) || {}).host || String(address || '')).toLowerCase().replace(/\.$/, '');
  const domain = host.split('.').slice(-2).join('.');
  return domain && line.toLowerCase().includes(domain) ? '' : line;
}

// a project whose slug or title is the mod's id (ignoring case, spaces, dashes)
function sameMod(hit, id) {
  const n = norm(id);
  return n.length >= 2 && (norm(hit.slug) === n || norm(hit.title) === n);
}

// The project for a mod id among the search's hits. The list comes from the
// server, so a name alone is weak: a project whose slug is the id comes
// before one that only has it as its title (anyone can title a project so),
// and among equals, the most downloaded. byTitle: found by its title only
function pickHit(hits, id) {
  const n = norm(id);
  const list = (hits || []).filter((h) => sameMod(h, id));
  if (!list.length) return null;
  const rank = (h) => (norm(h.slug) === n ? 0 : 1);
  const hit = [...list].sort((a, b) => rank(a) - rank(b) || (b.downloads || 0) - (a.downloads || 0))[0];
  return { hit, byTitle: rank(hit) === 1 };
}

// a server can list up to 65535 mods: two searches each would be hours, and
// against the sites' limits
const MAX_MODS = 400;

// the version of a project closest to the server's: the one with the
// server's version in its name, or the newest
function closest(list, version) {
  if (!list.length) return null;
  const v = String(version || '').trim();
  if (v && v !== 'ANY' && !v.includes('$')) {
    const nameOf = (x) => String(x.versionNumber || x.name || '');
    // the very name first; else the version as a whole word of it: 1.2.0 in
    // "mc1.20.1-1.2.0", not in "11.2.0" or "1.2.0.4"
    const word = new RegExp(`(?<![0-9])(?<![0-9]\\.)${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z])(?!\\.[0-9])`, 'i');
    const exact = list.find((x) => nameOf(x) === v) || list.find((x) => word.test(nameOf(x)));
    if (exact) return { version: exact, exact: true };
  }
  return { version: list[0], exact: false };
}

// One mod: { source, projectId, versionId, title, versionNumber, exact }, or
// null when neither site has it, or { unreachable: true } when one of them
// could not be asked (that is not "it doesn't exist")
async function findMod({ id, version }, { mc, loader }, { modrinth, curseforge }) {
  let unreachable = false;
  try {
    const r = await modrinth.search({ query: id, type: 'mod', gameVersion: mc, loaders: [loader], limit: 10 });
    const p = pickHit(r.hits, id);
    if (p) {
      const { hit } = p;
      const list = await modrinth.versions(hit.id, { loaders: [loader], gameVersions: [mc] });
      const c = closest(list, version);
      if (c) return { source: 'modrinth', projectId: hit.id, versionId: c.version.id, title: hit.title, icon: hit.icon || null, author: hit.author || '', downloads: hit.downloads || 0, byTitle: p.byTitle, versionNumber: c.version.versionNumber || '', exact: c.exact };
    }
  } catch {
    unreachable = true; // CurseForge next
  }
  try {
    const r = await curseforge.search({ query: id, type: 'mod', gameVersion: mc, loaders: [loader], limit: 10 });
    const p = pickHit(r.hits, id);
    if (p) {
      const { hit } = p;
      const list = await curseforge.files(hit.id, { gameVersion: mc, loader });
      const c = closest(list, version);
      if (c) return { source: 'curseforge', projectId: hit.id, versionId: c.version.id, title: hit.title, icon: hit.icon || null, author: hit.author || '', downloads: hit.downloads || 0, byTitle: p.byTitle, versionNumber: c.version.versionNumber || '', exact: c.exact };
    }
  } catch (e) {
    if (!(e && e.code === 'CF_NO_KEY')) unreachable = true; // (with no key there is only Modrinth to ask)
  }
  return unreachable ? { unreachable: true } : null;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

// What a profile for this server would be: { address, name, motd, mcVersion,
// loader, loaderVersion, truncated, mods: [{ id, version, found, unreachable }], why }
async function plan(address, { modrinth, curseforge, meta, pingFn = ping }) {
  const st = await pingFn(address, { timeout: 6000 });
  const m = st.modded || { mods: [], loader: null };
  const mcVersion = mcVersionOf(st.version);
  const base = { address, name: profileName(st.motd, address), motd: st.motd || '', favicon: st.favicon || null, mcVersion, loader: m.loader, loaderVersion: m.loaderVersion || '', truncated: Boolean(m.truncated), mods: [] };
  if (!m.loader) return { ...base, why: 'vanilla' };
  if (!m.mods.length) return { ...base, why: 'no-list' };
  if (!mcVersion) return { ...base, why: 'no-version' };
  // the loader's version: the server's own, or the newest for this Minecraft
  // (Forge from 1.13 says "ANY", and the text is the server's: only one of the list counts)
  if (meta) {
    const list = await meta.loaderVersions(m.loader, mcVersion).catch(() => []);
    if (!list.some((v) => v.version === base.loaderVersion)) {
      // newest first
      const pick = list.find((v) => v.recommended) || list.find((v) => v.type === 'release') || list[0];
      base.loaderVersion = pick ? pick.version : '';
    }
  }
  const all = m.mods.filter((x) => !SKIP.has(x.id) && !x.serverOnly);
  const wanted = all.slice(0, MAX_MODS);
  if (wanted.length < all.length) base.capped = MAX_MODS;
  const found = await pool(wanted, 6, (x) => findMod(x, { mc: mcVersion, loader: m.loader }, { modrinth, curseforge }));
  base.mods = wanted.map((x, i) => {
    const f = found[i];
    return f && f.unreachable ? { id: x.id, version: x.version, found: null, unreachable: true } : { id: x.id, version: x.version, found: f };
  });
  return base;
}

module.exports = { plan, profileName, findMod, pickHit, mcVersionOf, sameMod, closest, SKIP, MAX_MODS };
