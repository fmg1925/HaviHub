// Reading profiles of the FTB App: one folder per profile inside
// "<.ftba>/instances", named by its uuid, with instance.json describing it
// (name, Minecraft version, loader, memory, Java arguments). The profile
// folder itself is the game folder; folder.jpg is its picture.
const path = require('node:path');
const { exists, listDir } = require('../util/fsx');
const { when, seconds, loaderFromName, fromVersionJson, readJson, home, extraDirs } = require('./common');

function candidates() {
  const list = extraDirs('HAVIHUB_IMPORT_FTB_DIRS');
  if (process.env.HAVIHUB_MOCK_NET) return list;
  const h = home();
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local');
    list.push(path.join(local, '.ftba'));
  } else if (process.platform === 'darwin') {
    list.push(path.join(h, 'Library', 'Application Support', '.ftba'));
  } else {
    list.push(path.join(h, '.ftba'));
  }
  return list;
}

// Accepts the .ftba folder, its "instances" folder or one profile's folder
async function resolveRoot(dir) {
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (await exists(path.join(abs, 'instance.json'))) return path.dirname(abs);
  if (await exists(path.join(abs, 'instances'))) return path.join(abs, 'instances');
  return abs;
}

async function readProfile(root, folder) {
  const dir = path.join(root, folder);
  const j = await readJson(path.join(dir, 'instance.json'));
  let mcVersion = String(j.mcVersion || '');
  let loader = loaderFromName(j.modLoader, mcVersion);
  // the game's own description, when the loader isn't said (or the version)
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
