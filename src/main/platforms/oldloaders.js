// Two loaders the engine's metadata doesn't have, put into the profile as
// components of its own (patches/), the way their makers publish them:
//   Legacy Fabric: Fabric for the old versions (1.3 to 1.13.2). Its launcher
//     profile (meta.legacyfabric.net) made into a component: Fabric's loader
//     with Legacy Fabric's mappings for that version.
//   Cleanroom: Forge for 1.12.2 on a modern Java. The profile zip of each
//     release (listed at download.cleanroommc.com), which brings its own Forge
//     and LWJGL 3 components and the empty libraries that stand in for the old
//     ones.
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('../util/http');
const zip = require('../util/zip');
const { readJson, writeJson } = require('../util/fsx');
const { renameOver } = require('../util/gamefs');
const { UserError } = require('../../shared/usertext');

const LF_META = 'https://meta.legacyfabric.net/v2/';
const CR_PAGE = 'https://download.cleanroommc.com/';
const CR_ZIP = (v) => `https://github.com/CleanroomMC/Cleanroom/releases/download/${encodeURIComponent(v)}/cleanroom-${encodeURIComponent(v)}.zip`;

const LF_UID = 'net.legacyfabric.fabric-loader';
const CR_UID = 'net.minecraftforge';
const CR_MC = '1.12.2';
// what a Cleanroom zip may put into the profile, and nothing else
const CR_PATCHES = ['net.minecraftforge.json', 'org.lwjgl.json'];
const CR_EMPTY = /^[\w.+-]+-empty\.jar$/;

// a version as a name in a path or an address: plain
const plain = (s) => typeof s === 'string' && /^[\w.+-]{1,64}$/.test(s) && !s.includes('..');

// A Cleanroom profile: its Forge component is Cleanroom's (named so, or a 0.x
// version on 1.12.2, which Forge never had)
function isCleanroom(component, mcVersion) {
  if (!component || component.uid !== CR_UID) return false;
  if (/cleanroom/i.test(String(component.cachedName || ''))) return true;
  return mcVersion === CR_MC && /^0\.\d+\.\d+/.test(String(component.version || component.cachedVersion || ''));
}

class OldLoaders {
  constructor(cacheDir) {
    this.cacheDir = cacheDir ? path.join(cacheDir, 'meta') : null;
    this.mem = new Map();
  }

  // a list from the web, kept a while, and on disk for when there is no connection
  async cached(key, load) {
    const hit = this.mem.get(key);
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.data;
    const file = this.cacheDir ? path.join(this.cacheDir, `${key}.json`) : null;
    let data;
    try {
      data = await load();
      if (file) await writeJson(file, data, 0).catch(() => {});
    } catch (e) {
      data = file ? await readJson(file, null) : null;
      if (!data) throw e;
    }
    this.mem.set(key, { at: Date.now(), data });
    return data;
  }

  async legacyFabricGames() {
    const list = await this.cached('legacyfabric-games', () => http.getJson(`${LF_META}versions/game`, { timeout: 20000 }));
    return (Array.isArray(list) ? list : []).map((g) => g && g.version).filter(plain);
  }

  async cleanroomReleases() {
    return this.cached('cleanroom-releases', async () => {
      const res = await http.request(CR_PAGE, { timeout: 20000 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = (await http.readBody(res, { max: 16 * 1024 * 1024, idle: 20000, url: CR_PAGE })).toString('utf8');
      const out = [];
      for (const m of html.matchAll(/releases\/download\/([\w.+-]+)\/cleanroom-\1\.zip/g)) if (plain(m[1]) && !out.includes(m[1])) out.push(m[1]);
      if (!out.length) throw new Error('no Cleanroom releases');
      return out;
    });
  }

  // the loaders of these two that run on a Minecraft version
  async loadersFor(mcVersion) {
    const out = [];
    if (mcVersion && (await this.legacyFabricGames().catch(() => [])).includes(mcVersion)) out.push('legacy-fabric');
    if (mcVersion === CR_MC) out.push('cleanroom');
    return out;
  }

  // [{ version, recommended, type }], newest first
  async versions(loader, mcVersion) {
    if (loader === 'legacy-fabric') {
      if (mcVersion && !(await this.legacyFabricGames()).includes(mcVersion)) return [];
      const list = await this.cached('legacyfabric-loaders', () => http.getJson(`${LF_META}versions/loader`, { timeout: 20000 }));
      const rows = (Array.isArray(list) ? list : []).filter((l) => l && plain(l.version));
      const rec = rows.find((l) => l.stable);
      return rows.map((l) => ({ version: l.version, recommended: l === rec, type: l.stable ? 'release' : 'beta' }));
    }
    if (loader === 'cleanroom') {
      if (mcVersion && mcVersion !== CR_MC) return [];
      const list = await this.cleanroomReleases();
      return list.map((v, i) => ({ version: v, recommended: i === 0, type: 'beta' }));
    }
    return [];
  }

  // Puts the loader into the profile (root): its files under patches/ (and
  // libraries/ for Cleanroom). Returns the components for mmc-pack.json.
  async install(root, loader, mcVersion, version) {
    if (!plain(version)) throw new Error(`Versión de ${loader} no válida`);
    if (loader === 'legacy-fabric') return [await this.installLegacyFabric(root, mcVersion, version)];
    if (loader === 'cleanroom') return this.installCleanroom(root, mcVersion, version);
    throw new Error(`Loader desconocido: ${loader}`);
  }

  async installLegacyFabric(root, mcVersion, version) {
    if (!plain(mcVersion)) throw new Error('Versión de Minecraft no válida');
    if (!(await this.legacyFabricGames()).includes(mcVersion)) throw new UserError('Legacy Fabric no funciona en Minecraft {mc}.', { mc: mcVersion });
    const profile = await http.getJson(`${LF_META}versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(version)}/profile/json`, { timeout: 30000 });
    if (!profile || typeof profile.mainClass !== 'string' || !Array.isArray(profile.libraries)) throw new UserError('Legacy Fabric no respondió bien. Prueba en un rato.');
    // the engine keeps its own LWJGL (with the natives of each system)
    const libraries = profile.libraries
      .filter((l) => l && typeof l.name === 'string' && !/^org\.lwjgl/.test(l.name))
      .map((l) => {
        const lib = { name: l.name };
        if (typeof l.url === 'string' && /^https:\/\//.test(l.url)) lib.url = l.url;
        return lib;
      });
    if (!libraries.some((l) => /^net\.fabricmc:fabric-loader:/.test(l.name))) throw new UserError('Legacy Fabric no respondió bien. Prueba en un rato.');
    const patch = {
      formatVersion: 1,
      uid: LF_UID,
      name: 'Legacy Fabric',
      version,
      type: 'release',
      mainClass: profile.mainClass,
      libraries,
      requires: [{ uid: 'net.minecraft', equals: mcVersion }],
    };
    await fsp.mkdir(path.join(root, 'patches'), { recursive: true });
    await writeJson(path.join(root, 'patches', `${LF_UID}.json`), patch, 4);
    return { uid: LF_UID, version, cachedName: 'Legacy Fabric', cachedVersion: version, cachedRequires: patch.requires };
  }

  async installCleanroom(root, mcVersion, version) {
    if (mcVersion && mcVersion !== CR_MC) throw new UserError('Cleanroom solo funciona en Minecraft {mc}.', { mc: CR_MC });
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-cleanroom-'));
    try {
      const file = path.join(tmp, 'cleanroom.zip');
      await fsp.writeFile(file, await http.getBuffer(CR_ZIP(version), { timeout: 60000 }));
      const pack = JSON.parse((await zip.readEntry(file, 'mmc-pack.json', { maxSize: 64 * 1024 })) || 'null');
      const forge = JSON.parse((await zip.readEntry(file, 'patches/net.minecraftforge.json', { maxSize: 1024 * 1024 })) || 'null');
      if (!pack || !Array.isArray(pack.components) || !forge || forge.uid !== CR_UID || !/cleanroom/i.test(String(forge.name || ''))) throw new UserError('La descarga de Cleanroom llegó dañada. Prueba en un rato.');
      const comps = pack.components.filter((c) => c && (c.uid === 'org.lwjgl' || c.uid === CR_UID) && plain(c.version)).map((c) => ({ uid: c.uid, version: c.version }));
      if (!comps.some((c) => c.uid === CR_UID)) throw new UserError('La descarga de Cleanroom llegó dañada. Prueba en un rato.');
      await fsp.mkdir(path.join(root, 'patches'), { recursive: true });
      await zip.extractPrefix(file, 'patches/', path.join(root, 'patches'), { accept: (rel) => CR_PATCHES.includes(rel) });
      await zip.extractPrefix(file, 'libraries/', path.join(root, 'libraries'), { accept: (rel) => CR_EMPTY.test(rel) });
      return comps.map((c) => (c.uid === CR_UID ? { ...c, cachedName: 'Cleanroom', cachedVersion: c.version } : c));
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }
}

// The loader's files made ready in a folder of their own inside the profile,
// which stays as it is until place(). { components, place() }
async function prepare(installer, root, loader, mcVersion, version) {
  const dir = await fsp.mkdtemp(path.join(root, '.havihub-loader-'));
  const drop = () => fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  let components;
  try {
    components = await installer.install(dir, loader, mcVersion, version);
  } catch (e) {
    await drop();
    throw e;
  }
  return {
    components,
    async place() {
      try {
        for (const sub of ['patches', 'libraries']) {
          for (const f of await fsp.readdir(path.join(dir, sub)).catch(() => [])) {
            await fsp.mkdir(path.join(root, sub), { recursive: true });
            await renameOver(path.join(dir, sub, f), path.join(root, sub, f));
          }
        }
      } finally {
        await drop();
      }
    },
  };
}

// Takes out what these two loaders put into a profile (before another loader
// goes in): their components' files, and the LWJGL 3 Cleanroom brought.
// comps: the profile's components; returns those left.
async function removeFrom(root, comps, mcVersion) {
  const cleanroom = comps.some((c) => isCleanroom(c, mcVersion));
  const rm = (...p) => fsp.rm(path.join(root, ...p), { force: true }).catch(() => {});
  await rm('patches', `${LF_UID}.json`);
  if (!cleanroom) return comps.filter((c) => c.uid !== LF_UID);
  for (const f of CR_PATCHES) await rm('patches', f);
  const libs = await fsp.readdir(path.join(root, 'libraries')).catch(() => []);
  for (const f of libs) if (CR_EMPTY.test(f)) await rm('libraries', f);
  return comps.filter((c) => c.uid !== LF_UID && c.uid !== 'org.lwjgl' && c.uid !== CR_UID);
}

module.exports = { OldLoaders, isCleanroom, prepare, removeFrom, LF_UID, CR_MC };
