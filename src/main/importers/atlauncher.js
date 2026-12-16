// Reading profiles of ATLauncher: one folder per profile inside
// "<ATLauncher folder>/instances", with instance.json describing it (the
// Minecraft version is its "id"; the loader, the memory, the Java arguments
// and the modpack it came from are in "launcher"). The profile folder itself
// is the game folder; mods turned off are moved to "disabledmods".
const path = require('node:path');
const { exists, listDir } = require('../util/fsx');
const { when, seconds, bareVersion, loaderFromName, readJson, home, extraDirs } = require('./common');

const LOADER_TYPE = { forge: 'forge', neoforge: 'neoforge', fabric: 'fabric', quilt: 'quilt' };

function candidates() {
  const list = extraDirs('HAVIHUB_IMPORT_AT_DIRS');
  if (process.env.HAVIHUB_MOCK_NET) return list;
  const h = home();
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(h, 'AppData', 'Roaming');
    // (the installer puts it in AppData; the portable .exe, wherever it was opened)
    list.push(path.join(appdata, 'ATLauncher'), path.join(h, 'ATLauncher'), ...['Desktop', 'Downloads', 'Documents'].map((d) => path.join(h, d, 'ATLauncher')));
  } else if (process.platform === 'darwin') {
    list.push(path.join(h, 'Library', 'Application Support', 'ATLauncher'));
  } else {
    const data = process.env.XDG_DATA_HOME || path.join(h, '.local', 'share');
    list.push(path.join(data, 'atlauncher'), path.join(data, 'ATLauncher'), path.join(h, '.var', 'app', 'com.atlauncher.ATLauncher', 'data'), path.join(h, 'ATLauncher'));
  }
  return list;
}

// Accepts ATLauncher's folder, its "instances" folder or one profile's folder
async function resolveRoot(dir) {
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (await exists(path.join(abs, 'instance.json'))) return path.dirname(abs);
  if (await exists(path.join(abs, 'instances'))) return path.join(abs, 'instances');
  return abs;
}

function loaderOf(j, mc) {
  const lv = (j.launcher && j.launcher.loaderVersion) || null;
  if (lv && typeof lv === 'object') {
    const id = LOADER_TYPE[String(lv.type || '').toLowerCase()];
    const version = bareVersion(lv.version || lv.rawVersion, mc);
    if (id && version) return { id, version };
  }
  return null;
}

// The modpack it was installed from, where Prism can follow it
function modpackOf(l, name) {
  if (l.curseForgeProject && l.curseForgeProject.id && l.curseForgeFile && l.curseForgeFile.id) return { provider: 'flame', projectId: Number(l.curseForgeProject.id), fileId: Number(l.curseForgeFile.id), name: l.curseForgeProject.name || name, version: l.curseForgeFile.displayName || l.version || '' };
  if (l.modrinthProject && l.modrinthProject.id && l.modrinthVersion && l.modrinthVersion.id) return { provider: 'modrinth', projectId: String(l.modrinthProject.id), versionId: String(l.modrinthVersion.id), name: l.modrinthProject.title || name, version: l.modrinthVersion.version_number || l.version || '' };
  return null;
}

async function readProfile(root, folder) {
  const dir = path.join(root, folder);
  const j = await readJson(path.join(dir, 'instance.json'));
  const l = (j && j.launcher) || {};
  const mcVersion = String(j.id || j.inheritsFrom || '');
  const name = String(l.name || folder);
  const image = (await exists(path.join(dir, 'instance.png'))) ? path.join(dir, 'instance.png') : null;
  return {
    id: folder,
    dir,
    name,
    mcVersion,
    loader: loaderOf(j, mcVersion) || loaderFromName(l.loaderVersion && l.loaderVersion.rawVersion, mcVersion),
    image,
    lastPlayed: when(l.lastPlayed),
    played: seconds(l.totalPlayTime),
    memory: Number(l.maximumMemory) > 0 ? Math.round(Number(l.maximumMemory)) : 0,
    jvmArgs: typeof l.javaArguments === 'string' ? l.javaArguments : '',
    javaPath: typeof l.javaPath === 'string' && l.javaPath ? path.join(l.javaPath, 'bin', process.platform === 'win32' ? 'javaw.exe' : 'java') : '',
    modpack: modpackOf(l, name),
    // ATLauncher's turned-off mods: in Havi Hub, "<name>.disabled" in mods
    disabledDirs: [['disabledmods', 'mods']],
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

// Game files ATLauncher already downloaded (same layout as ours)
function sharedDirs(root) {
  const base = path.dirname(root);
  return [
    [path.join(base, 'assets'), 'assets'],
    [path.join(base, 'libraries'), 'libraries'],
  ];
}

const SKIP = new Set(['instance.json', 'instance.png', 'logs', 'disabledmods', 'natives', 'bin']);

module.exports = { candidates, resolveRoot, listProfiles, readProfile, sharedDirs, SKIP };
