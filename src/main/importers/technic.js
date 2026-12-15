// Reading modpacks of the Technic Launcher: each one's game folder is
// "<.technic>/modpacks/<slug>", and bin/version.json in it says the
// Minecraft version and the loader (the pack's own modpack.jar brings it).
// The pack's name and picture are in the launcher's cache and assets.
const path = require('node:path');
const { exists, listDir } = require('../util/fsx');
const { fromVersionJson, readJson, home, extraDirs } = require('./common');

function candidates() {
  const list = extraDirs('HAVIHUB_IMPORT_TECHNIC_DIRS');
  if (process.env.HAVIHUB_MOCK_NET) return list;
  const h = home();
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(h, 'AppData', 'Roaming');
    list.push(path.join(appdata, '.technic'));
  } else if (process.platform === 'darwin') {
    list.push(path.join(h, 'Library', 'Application Support', 'technic'));
  } else {
    list.push(path.join(h, '.technic'));
  }
  return list;
}

// Accepts the .technic folder, its "modpacks" folder or one pack's folder;
// returns the .technic folder (the name and picture are beside the packs)
async function resolveRoot(dir) {
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (await exists(path.join(abs, 'modpacks'))) return abs;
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

async function readProfile(root, slug) {
  const dir = path.join(root, 'modpacks', slug);
  const v = await fromVersionJson(path.join(dir, 'bin', 'version.json'));
  if (!v) throw new Error('no version.json');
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
  for (const e of await listDir(path.join(root, 'modpacks'))) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    try {
      const p = await readProfile(root, e.name);
      if (p.mcVersion) out.push(p);
    } catch {
      /* not installed, or unreadable */
    }
  }
  return out;
}

// (Technic keeps the game files inside each pack's bin)
const sharedDirs = () => [];

// bin: the pack's modpack.jar and Minecraft's own jar; the engine gets them again
const SKIP = new Set(['bin', 'logs']);

module.exports = { candidates, resolveRoot, listProfiles, readProfile, sharedDirs, SKIP };
