// Reading modpacks of the Technic Launcher: each one's game folder is
// "<.technic>/modpacks/<slug>", and bin/version.json in it says the
// Minecraft version and the loader (the pack's own modpack.jar brings it).
// The pack's name and picture are in the launcher's cache and assets.
// "installedPacks" lists the packs and where each went (a pack can be put
// in a folder of its own), and settings.json says when the whole launcher
// was moved to another folder ("directory"). Packs whose bin has no
// version.json yet keep it inside bin/modpack.jar.
const path = require('node:path');
const { exists, listDir } = require('../util/fsx');
const { readEntry } = require('../util/zip');
const { fromVersionJson, fromVersionText, readJson, home, extraDirs } = require('./common');

function candidates() {
  const list = extraDirs('HAVIHUB_IMPORT_TECHNIC_DIRS');
  if (process.env.HAVIHUB_MOCK_NET) return list;
  const h = home();
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(h, 'AppData', 'Roaming');
    list.push(path.join(appdata, '.technic'), path.join(h, '.technic'));
  } else if (process.platform === 'darwin') {
    list.push(path.join(h, 'Library', 'Application Support', 'technic'));
  } else {
    list.push(path.join(h, '.technic'));
  }
  return list;
}

// The folder the launcher was moved to, from its settings.json ("portable"
// and empty mean it stayed)
async function movedTo(dir) {
  try {
    const j = await readJson(path.join(dir, 'settings.json'));
    const d = j && typeof j.directory === 'string' ? j.directory.trim() : '';
    if (d && d.toLowerCase() !== 'portable' && path.resolve(d) !== dir && (await exists(d))) return path.resolve(d);
  } catch {
    /* no settings */
  }
  return null;
}

// Accepts the .technic folder, its "modpacks" folder or one pack's folder;
// returns the .technic folder (the name and picture are beside the packs)
async function resolveRoot(dir) {
  if (!dir) return null;
  const abs = path.resolve(dir);
  const moved = await movedTo(abs);
  if (moved) return moved;
  if ((await exists(path.join(abs, 'modpacks'))) || (await exists(path.join(abs, 'installedPacks')))) return abs;
  if (path.basename(abs).toLowerCase() === 'modpacks') return path.dirname(abs);
  if (await exists(path.join(abs, 'bin', 'version.json'))) return path.dirname(path.dirname(abs));
  return abs;
}

const pretty = (slug) =>
  slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

async function nameOf(root, slug) {
  for (const f of [path.join(root, 'cache', `${slug}.json`), path.join(root, 'assets', 'packs', slug, 'info.json')]) {
    try {
      const j = await readJson(f);
      if (j && (j.displayName || j.display_name)) return String(j.displayName || j.display_name);
    } catch {
      /* not there */
    }
  }
  return pretty(slug) || slug;
}

// The game's description: bin/version.json, or the one inside bin/modpack.jar
async function versionOf(dir) {
  const v = await fromVersionJson(path.join(dir, 'bin', 'version.json'));
  if (v && v.mcVersion) return v;
  const jar = path.join(dir, 'bin', 'modpack.jar');
  if (!(await exists(jar))) return v;
  let buf;
  try {
    buf = await readEntry(jar, 'version.json', { maxSize: 4 * 1024 * 1024 });
  } catch {
    return v;
  }
  return (buf && fromVersionText(buf.toString('utf8'))) || v;
}

// Where each installed pack is, from "installedPacks": "%MODPACKS%\\<slug>"
// is in modpacks, "launcher\\..." in the launcher's folder, anything else is
// a folder of its own
async function installedDirs(root) {
  const out = new Map();
  let j;
  try {
    j = await readJson(path.join(root, 'installedPacks'));
  } catch {
    return out;
  }
  const packs = (j && j.installedPacks) || {};
  for (const [slug, p] of Object.entries(packs)) {
    if (!slug || slug === 'addpack' || !p || typeof p !== 'object') continue;
    const raw = typeof p.directory === 'string' ? p.directory.trim() : '';
    const rest = (prefix) =>
      raw
        .slice(prefix.length)
        .split(/[\\/]+/)
        .filter(Boolean);
    let dir;
    if (!raw) dir = path.join(root, 'modpacks', slug);
    else if (raw.toUpperCase().startsWith('%MODPACKS%')) dir = path.join(root, 'modpacks', ...rest('%MODPACKS%'));
    else if (/^launcher[\\/]/i.test(raw)) dir = path.join(root, ...rest('launcher'));
    else if (path.isAbsolute(raw)) dir = path.resolve(raw);
    else continue;
    out.set(slug, dir);
  }
  return out;
}

async function readProfile(root, slug, at = null) {
  const dir = at || path.join(root, 'modpacks', slug);
  const v = await versionOf(dir);
  if (!v || !v.mcVersion) throw new Error('no version.json');
  const icon = path.join(root, 'assets', 'packs', slug, 'icon.png');
  return {
    id: slug,
    dir,
    name: await nameOf(root, slug),
    mcVersion: v.mcVersion,
    loader: v.loader,
    image: (await exists(icon)) ? icon : null,
    lastPlayed: 0,
    played: 0,
    memory: 0,
    jvmArgs: '',
  };
}

async function listProfiles(root) {
  const out = [];
  const seen = new Set();
  const add = async (slug, dir) => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key) || !(await exists(dir))) return;
    seen.add(key);
    try {
      const p = await readProfile(root, slug, dir);
      if (p.mcVersion) out.push(p);
    } catch {
      /* not installed, or unreadable */
    }
  };
  for (const [slug, dir] of await installedDirs(root)) await add(slug, dir);
  for (const e of await listDir(path.join(root, 'modpacks'))) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    await add(e.name, path.join(root, 'modpacks', e.name));
  }
  return out;
}

// (Technic keeps the game files inside each pack's bin)
const sharedDirs = () => [];

// bin: the pack's modpack.jar and Minecraft's own jar; the engine gets them again
const SKIP = new Set(['bin', 'logs']);

module.exports = { candidates, resolveRoot, listProfiles, readProfile, sharedDirs, SKIP };
