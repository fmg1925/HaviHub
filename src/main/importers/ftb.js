// Reading profiles of the FTB App: one folder per profile inside
// "<.ftba>/instances" (or the folder chosen in the app's settings, its
// "instanceLocation"), named by its uuid, with instance.json describing it
// (name, Minecraft version, loader, memory, Java arguments). The profile
// folder itself is the game folder; folder.jpg is its picture. The app
// keeps .ftba in the person's home folder (on Windows too); older versions
// used AppData.
const path = require('node:path');
const { exists, listDir } = require('../util/fsx');
const { when, seconds, loaderFromName, fromVersionJson, readJson, home, extraDirs } = require('./common');

const LOADERS = new Set(['neoforge', 'forge', 'fabric', 'quilt']);

function candidates() {
  const list = extraDirs('HAVIHUB_IMPORT_FTB_DIRS');
  if (process.env.HAVIHUB_MOCK_NET) return list;
  const h = home();
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(h, 'AppData', 'Roaming');
    list.push(path.join(h, '.ftba'), path.join(local, '.ftba'), path.join(roaming, '.ftba'), path.join(roaming, 'ftba'));
  } else if (process.platform === 'darwin') {
    list.push(path.join(h, 'Library', 'Application Support', '.ftba'));
  } else {
    list.push(path.join(h, '.ftba'));
  }
  return list;
}

// Where the app's settings say the profiles are ("instanceLocation", in
// storage/settings.json or, in older versions, bin/settings.json)
async function instanceLocation(ftba) {
  for (const f of [path.join(ftba, 'storage', 'settings.json'), path.join(ftba, 'bin', 'settings.json')]) {
    let j;
    try {
      j = await readJson(f);
    } catch {
      continue;
    }
    const found = [j, ...Object.values(j || {}).filter((v) => v && typeof v === 'object')].map((o) => o && o.instanceLocation).find((v) => typeof v === 'string' && v.trim());
    if (found && (await exists(found.trim()))) return path.resolve(found.trim());
  }
  return null;
}

// Accepts the .ftba folder, its "instances" folder (wherever the app keeps
// it) or one profile's folder
async function resolveRoot(dir) {
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (await exists(path.join(abs, 'instance.json'))) return path.dirname(abs);
  const chosen = await instanceLocation(abs);
  if (chosen) return chosen;
  if (await exists(path.join(abs, 'instances'))) return path.join(abs, 'instances');
  return abs;
}

// The FTB App's own version.json (.ftbapp/version.json, or version.json in
// older profiles): a list of "targets", the game and its loader
async function fromTargets(file, mc) {
  let j;
  try {
    j = await readJson(file);
  } catch {
    return null;
  }
  if (!j || !Array.isArray(j.targets)) return null;
  let mcVersion = mc;
  let loader = null;
  for (const t of j.targets) {
    const name = String((t && t.name) || '').toLowerCase();
    const version = String((t && t.version) || '').trim();
    if (!version) continue;
    if (name === 'minecraft' && !mcVersion) mcVersion = version;
    else if (LOADERS.has(name) && !loader) loader = { id: name, version };
  }
  return { mcVersion, loader };
}

async function readProfile(root, folder) {
  const dir = path.join(root, folder);
  const j = await readJson(path.join(dir, 'instance.json'));
  let mcVersion = String(j.mcVersion || '');
  let loader = loaderFromName(j.modLoader, mcVersion);
  // the game's own description, when the loader isn't said (or the version)
  if (!loader || !mcVersion) {
    for (const f of [path.join('.ftbapp', 'version.json'), 'version.json']) {
      const v = await fromTargets(path.join(dir, f), mcVersion);
      if (!v) continue;
      mcVersion = mcVersion || v.mcVersion;
      loader = loader || v.loader;
      break;
    }
  }
  if (!loader || !mcVersion) {
    for (const f of ['version.json', `${folder}.json`]) {
      const v = await fromVersionJson(path.join(dir, f));
      if (!v) continue;
      mcVersion = mcVersion || v.mcVersion;
      loader = loader || v.loader;
      break;
    }
  }
  const image = (await exists(path.join(dir, 'folder.jpg'))) ? path.join(dir, 'folder.jpg') : null;
  const name = String(j.name || folder);
  const res = Number(j.width) > 0 && Number(j.height) > 0 ? [Math.round(Number(j.width)), Math.round(Number(j.height))] : null;
  return {
    id: folder,
    dir,
    name,
    mcVersion,
    loader,
    image,
    group: typeof j.category === 'string' && j.category !== 'Default' ? j.category : '',
    lastPlayed: when(j.lastPlayed),
    // (milliseconds, in the FTB App)
    played: seconds(j.totalPlayTime, 'ms'),
    memory: Number(j.memory) > 0 ? Math.round(Number(j.memory)) : 0,
    jvmArgs: typeof j.jvmArgs === 'string' ? j.jvmArgs : '',
    javaPath: j.embeddedJre === false && typeof j.jrePath === 'string' ? j.jrePath : '',
    resolution: res,
    fullscreen: j.fullscreen === true,
    // a CurseForge modpack (packType 1) can be followed; FTB's own can't (yet)
    modpack: Number(j.packType) === 1 && Number(j.id) > 0 ? { provider: 'flame', projectId: Number(j.id), fileId: Number(j.versionId) || 0, name, version: String(j.version || '') } : null,
  };
}

async function listProfiles(root) {
  const out = [];
  for (const e of await listDir(root)) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    if (!(await exists(path.join(root, e.name, 'instance.json')))) continue;
    try {
      const p = await readProfile(root, e.name);
      if (p.mcVersion) out.push(p);
    } catch {
      /* unreadable profile */
    }
  }
  return out;
}

// (the FTB App keeps the game files in a layout of its own)
const sharedDirs = () => [];

const SKIP = new Set(['instance.json', 'folder.jpg', 'logs', 'version.json', '.ftbapp']);

module.exports = { candidates, resolveRoot, listProfiles, readProfile, sharedDirs, SKIP };
