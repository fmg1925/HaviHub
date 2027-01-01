// Instances: listing, details, creation, cloning, deletion, renaming, images
// and per-instance settings. Works directly on Prism Launcher's folders.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { IniFile, asBool, asInt } = require('../util/ini');
const { globalDataPacks } = require('./launchsettings');
const { readJson, readJsonState, setAside, writeJson, writeFileAtomic, exists, listDir, statSafe, safeName, makeUniqueDir, isChildName, copyDir } = require('../util/fsx');
const { cleanText } = require('../../shared/limits.js');
const { fileUrl } = require('../urls');
const groups = require('./groups');
const unfinished = require('./unfinished');
const { keyForOptions, keyFromOptions, usesLegacyKeys } = require('../../shared/mckeys-legacy');
const { UserError } = require('../../shared/usertext');
const gamefs = require('../util/gamefs');
const { throwIfCancelled } = require('../util/cancel');
const { readImage } = require('../util/image');
const { baseOf } = require('../../shared/gamedefaults.js');
const oldLoaders = require('../platforms/oldloaders');
const { isCleanroom } = oldLoaders;

const OLD_LOADERS = new Set(['legacy-fabric', 'cleanroom']);
let oldLoaderSource = null;
// Legacy Fabric and Cleanroom go into the profile as its own components
const oldInstaller = () => (oldLoaderSource = oldLoaderSource || new oldLoaders.OldLoaders(null));

const ICON_EXTS = ['png', 'svg', 'jpg', 'jpeg', 'webp', 'gif', 'ico'];
// instance.cfg key with the recipe of a generated icon ("background/symbol")
const ICON_RECIPE_KEY = 'HaviHubIcon';

const LOADERS = {
  'net.fabricmc.fabric-loader': { id: 'fabric', name: 'Fabric' },
  'org.quiltmc.quilt-loader': { id: 'quilt', name: 'Quilt' },
  'net.minecraftforge': { id: 'forge', name: 'Forge' },
  'net.neoforged': { id: 'neoforge', name: 'NeoForge' },
  'com.mumfrey.liteloader': { id: 'liteloader', name: 'LiteLoader' },
  'net.legacyfabric.fabric-loader': { id: 'legacy-fabric', name: 'Legacy Fabric' },
  'net.ornithemc.ornithe-loader': { id: 'ornithe', name: 'Ornithe' },
};
const LOADER_UIDS = Object.fromEntries(Object.entries(LOADERS).map(([uid, l]) => [l.id, uid]));

// The name of a profile's picture among the engine's icons. Spaces are
// changed and long names cut, so "Mi Pack" and "Mi_Pack" (or a long name and
// its copy) would be the same file, and changing one's picture would change
// the other's: a name that had to be changed gets a mark of its own.
const legacyIconKeyOf = (id) => `havihub-${safeName(id, 'instance').replace(/\s+/g, '_')}`;
function iconKeyOf(id) {
  const key = legacyIconKeyOf(id);
  return key === `havihub-${id}` ? key : `${key}-${crypto.createHash('sha1').update(id).digest('hex').slice(0, 8)}`;
}

function gameDirOf(instanceRoot) {
  const mc = path.join(instanceRoot, 'minecraft');
  const dot = path.join(instanceRoot, '.minecraft');
  if (fs.existsSync(dot) && !fs.existsSync(mc)) return dot;
  return mc;
}

// (as text: the file can come from someone else, and the page shows it)
const versionText = (c) => [c.version, c.cachedVersion].map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')).find(Boolean) || '';

async function readPack(instanceRoot) {
  const pack = await readJson(path.join(instanceRoot, 'mmc-pack.json'), null);
  const components = (pack && Array.isArray(pack.components) ? pack.components : []).filter((c) => !c.disabled);
  const mc = components.find((c) => c.uid === 'net.minecraft');
  const mcVersion = mc ? versionText(mc) : '';
  let loader = null;
  for (const c of components) {
    if (LOADERS[c.uid]) {
      loader = { ...LOADERS[c.uid], uid: c.uid, version: versionText(c) };
      // Cleanroom comes as a Forge of its own
      if (isCleanroom(c, mcVersion)) Object.assign(loader, { id: 'cleanroom', name: 'Cleanroom' });
      break;
    }
  }
  return {
    mcVersion,
    loader,
    components,
  };
}

async function resolveIcon(iconsDir, key) {
  if (!key || key === 'default') return null;
  // key can be "name" or "subdir/name"; also allow full file names
  const base = path.join(iconsDir, key);
  for (const ext of ICON_EXTS) {
    const p = `${base}.${ext}`;
    const st = await statSafe(p);
    if (st) return fileUrl(p, st.mtimeMs);
  }
  const st = await statSafe(base);
  if (st && st.isFile()) return fileUrl(base, st.mtimeMs);
  return null;
}

// options.txt as an ordered map (key -> value). It is in the game folder,
// the game's: read through gamefs (a link there is not followed, and reads
// as no options at all; writeOptions then leaves it alone). One that is there
// and can't be read (an antivirus or a backup has it for a moment) is tried
// again, and then an error: taken as empty, it would be written over.
async function readOptions(file) {
  const lines = new Map();
  let text;
  for (let i = 0; ; i++) {
    text = await gamefs.readText(path.dirname(file), file, { max: 4 * 1024 * 1024 });
    if (text !== null || !(await gamefs.stillThere(path.dirname(file), file))) break;
    if (i >= 4) throw new UserError('No se pudo leer {name}', { name: path.basename(file) });
    await new Promise((r) => setTimeout(r, 40 * (i + 1)));
  }
  if (text) {
    for (const line of text.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i > 0) lines.set(line.slice(0, i), line.slice(i + 1));
    }
  }
  return lines;
}

// Minecraft upgrades an options.txt from the version it says it was saved
// in (its "version:" line). With none, it assumes the oldest one and runs
// every upgrade, among them the one for the numeric keys used before 1.13:
// it reads "key.keyboard.g" as a number, fails, and throws the whole file
// away ("Failed to load options"), so the profile starts with none of Havi
// Hub's options or keys, and with the game's welcome screen. Havi Hub
// writes options in the current format, so a file without that line says
// it is already current: a version no Minecraft has reached, so nothing is
// upgraded. The game writes its own version the next time it saves the file.
const OPTIONS_VERSION = '999999';

// Written as a new file renamed over the old one (gamefs): never through a
// link. An options.txt that is a link (someone's own setup, or a mod's
// doing) is left as it is: false.
async function writeOptions(file, lines) {
  const st = await fsp.lstat(file).catch(() => null);
  if (st && !st.isFile()) return false;
  const out = lines.has('version') ? lines : new Map([['version', OPTIONS_VERSION], ...lines]);
  await gamefs.writeFile(path.dirname(file), file, [...out].map(([k, v]) => `${k}:${v}`).join('\n') + '\n');
  return true;
}

// key bindings the user changed ('' = keep Minecraft's) in this version's format
// options.txt's mouseSensitivity for the percentage Minecraft shows: the game
// stores half of it (0.5 is "100%") and shows it truncated, (int)(value * 200),
// in doubles since 1.19 and in floats before. value = percent / 200 can fall a
// hair short (0.145 shows as 28%, not 29%): then the smallest step up that
// shows the right number in both.
function sensitivityOption(percent) {
  const pct = Math.max(0, Math.min(200, Math.round(Number(percent) || 0)));
  const shows = (v) => Math.trunc(2 * v * 100) === pct && Math.trunc(Math.fround(Math.fround(v) * 200)) === pct;
  let v = pct / 200;
  for (let i = 0; i < 1000 && !shows(v); i++) v = Number((pct / 200 + (i + 1) * 1e-7).toPrecision(12));
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}

// The options.txt lines of Havi Hub's game settings (Ajustes → Minecraft),
// without the key bindings. The same names and values in every version of
// the game: older ones skip the lines they do not know.
const num = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
// before 1.11 the game names its languages with a capital country ("es_ES")
function langFor(lang, mcVersion) {
  const v = String(mcVersion || '').toLowerCase();
  const rel = /^1\.(\d+)/.exec(v);
  const old = (rel && Number(rel[1]) < 11) || /^(a|b|c|rd|inf)[-\d.]|^(alpha|beta|classic|indev|infdev)/.test(v) || /^1[0-6]w\d\d[a-z]$/.test(v);
  const m = /^([a-z]{2,3})_([a-z]{2,3})$/i.exec(lang);
  return old && m ? `${m[1].toLowerCase()}_${m[2].toUpperCase()}` : String(lang).toLowerCase();
}
function defaultOptionLines(d, mcVersion) {
  const lines = new Map();
  lines.set('fullscreen', String(Boolean(d.fullscreen || d.forceFullscreen)));
  lines.set('bobView', String(Boolean(d.bobView)));
  lines.set('guiScale', String(d.guiScale | 0));
  lines.set('gamma', num(Number(d.gamma)));
  lines.set('renderDistance', String(d.renderDistance | 0));
  lines.set('fov', num(Math.max(-1, Math.min(1, (Number(d.fov) - 70) / 40))));
  lines.set('autoJump', String(Boolean(d.autoJump)));
  lines.set('invertYMouse', String(Boolean(d.invertYMouse)));
  // kept as half the percentage the game shows (50 is "100%"), like the game itself
  lines.set('mouseSensitivity', sensitivityOption(Number(d.mouseSensitivity) * 2));
  for (const [k, v] of Object.entries(d.sound || {})) lines.set(`soundCategory_${k}`, num(Number(v) / 100));
  if (d.lang) lines.set('lang', langFor(d.lang, mcVersion));
  return lines;
}
// what was last written into a profile's options.txt from those settings (instance.cfg)
const SYNC_KEY = 'HaviHubGameSettings';

function setKeyLines(lines, keys, mcVersion) {
  let n = 0;
  for (const [id, key] of Object.entries(keys || {})) {
    if (!key || !/^key\./.test(id)) continue;
    const v = keyForOptions(key, mcVersion);
    if (v === null) continue;
    lines.set(`key_${id}`, v);
    n++;
  }
  return n;
}

// A profile's folder, or something in it, deleted for good. Windows can hold a
// file a moment (an antivirus, the indexer, a game that just closed): a few
// tries, and read-only files are made writable first; what still can't go is reported.
async function removeTree(dir) {
  const inUse = () => new UserError('Otro programa está usando la carpeta del perfil: ciérralo e inténtalo de nuevo');
  const rm = () => fsp.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  const busy = (e) => ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(e.code);
  try {
    await rm().catch(async (e) => {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(e.code)) throw e;
      await fsp.chmod(dir, 0o666).catch(() => {});
      await makeWritable(dir);
      await rm();
    });
  } catch (e) {
    throw busy(e) ? inUse() : e;
  }
  if (await fsp.lstat(dir).catch(() => null)) throw inUse();
}
async function makeWritable(dir) {
  for (const ent of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) await makeWritable(p);
    if (!ent.isSymbolicLink()) await fsp.chmod(p, 0o666).catch(() => {});
  }
}

// a loader Havi Hub knows, with its version: a profile without it doesn't start
function checkLoader(loader, version) {
  if (!loader || loader === 'vanilla') return;
  if (!OLD_LOADERS.has(loader) && !LOADER_UIDS[loader]) throw new Error(`Loader desconocido: ${loader}`);
  if (!version) throw new UserError('Falta la versión del cargador de mods');
}

class Instances {
  static onNew = null; // (id): what is kept of a profile outside its folder is forgotten

  constructor(ctx, appConfig) {
    this.ctx = ctx;
    this.appConfig = appConfig;
  }

  async locate(id) {
    const { instanceDirs } = await this.ctx.dirs();
    for (const d of instanceDirs) {
      if (!isChildName(id)) break; // (a path would lead out of the profiles' folder)
      const root = path.join(d, id);
      if (await exists(path.join(root, 'instance.cfg'))) return root;
    }
    const err = new UserError('No se encontró el perfil "{id}"', { id });
    err.code = 'NOT_FOUND';
    throw err;
  }

  async summary(id, root, groupMap, iconsDir) {
    const cfg = await IniFile.load(path.join(root, 'instance.cfg'));
    const type = cfg.get('InstanceType', '');
    if (type && type !== 'OneSix') return null;
    const pack = await readPack(root);
    const st = await statSafe(root);
    const iconKey = cfg.get('iconKey', 'default') || 'default';
    const managed = asBool(cfg.get('ManagedPack'));
    return {
      id,
      root,
      gameDir: gameDirOf(root),
      // names typed in other launchers can be any length: show the first 128 characters
      name: cleanText(cfg.get('name', id) || id, 128) || id,
      iconKey,
      icon: await resolveIcon(iconsDir, iconKey),
      // generated icon (background/symbol) the image was made from, if any
      iconRecipe: cfg.get(ICON_RECIPE_KEY, '') || '',
      // the server (Modrinth project) this instance plays on, if it was set up for one
      linkedServer: cfg.get('HaviHubServer', '') || '',
      group: groupMap.get(id) || '',
      mcVersion: pack.mcVersion,
      loader: pack.loader,
      lastLaunch: asInt(cfg.get('lastLaunchTime'), 0),
      totalPlayed: asInt(cfg.get('totalTimePlayed'), 0),
      lastPlayed: asInt(cfg.get('lastTimePlayed'), 0),
      created: st ? st.birthtimeMs || st.ctimeMs : 0,
      notes: cfg.get('notes', ''),
      uuid: cfg.get('uuid', ''),
      managed: managed
        ? {
            type: cfg.get('ManagedPackType', ''),
            id: cfg.get('ManagedPackID', ''),
            name: cfg.get('ManagedPackName', ''),
            versionId: cfg.get('ManagedPackVersionID', ''),
            versionName: cfg.get('ManagedPackVersionName', ''),
          }
        : null,
    };
  }

  async list() {
    const { instanceDirs, iconsDir } = await this.ctx.dirs();
    const g = await groups.loadGroupsSafe(this.ctx);
    const seen = new Set();
    const out = [];
    for (const dir of instanceDirs) {
      for (const ent of await listDir(dir)) {
        if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
        if (seen.has(ent.name)) continue;
        const root = path.join(dir, ent.name);
        if (!(await exists(path.join(root, 'instance.cfg')))) continue;
        seen.add(ent.name);
        try {
          const s = await this.summary(ent.name, root, g.map, iconsDir);
          if (s) out.push(s);
        } catch (e) {
          out.push({ id: ent.name, root, name: ent.name, broken: String(e.message || e), group: g.map.get(ent.name) || '' });
        }
      }
    }
    // groups present in Prism + empty groups created in Havi Hub
    const cfg = this.appConfig.get();
    const groupNames = new Set(g.order);
    for (const name of g.map.values()) groupNames.add(name);
    for (const name of cfg.extraGroups || []) groupNames.add(name);
    const names = [...groupNames].filter(Boolean);
    return { instances: out, groups: names, groupImages: await this.groupImages(names) };
  }

  // ---- group pictures (Havi Hub's own: Prism's groups file has no place for them) ----
  groupPicturesDir() {
    return path.join(this.ctx.dataDir, 'group-pictures');
  }

  async groupImages(names) {
    const saved = this.appConfig.get().groupImages || {};
    const out = {};
    for (const name of names) {
      const g = Object.hasOwn(saved, name) && saved[name];
      if (!g || !g.file) continue;
      const file = path.join(this.groupPicturesDir(), path.basename(g.file));
      const st = await statSafe(file);
      if (st) out[name] = { url: fileUrl(file, st.mtimeMs), recipe: g.recipe || undefined };
    }
    return out;
  }

  async setGroupImage(name, imageBuffer, { recipe } = {}) {
    const { data: buf, ext } = readImage(imageBuffer);
    const dir = this.groupPicturesDir();
    await fsp.mkdir(dir, { recursive: true });
    const file = `${crypto.createHash('sha1').update(name).digest('hex').slice(0, 16)}-${Date.now().toString(36)}.${ext}`;
    await writeFileAtomic(path.join(dir, file), buf);
    const r = typeof recipe === 'string' && /^[a-z-]+\/[a-z0-9-]+$/.test(recipe) ? recipe : undefined;
    // (read now: another group's picture may have been set while this one was written)
    const saved = { ...(this.appConfig.get().groupImages || {}) };
    const before = Object.hasOwn(saved, name) && saved[name] && saved[name].file;
    saved[name] = r ? { file, recipe: r } : { file };
    await this.appConfig.replaceKey('groupImages', saved);
    if (before && path.basename(before) !== file) await fsp.rm(path.join(dir, path.basename(before)), { force: true }).catch(() => {});
  }

  async resetGroupImage(name) {
    const saved = { ...(this.appConfig.get().groupImages || {}) };
    const g = Object.hasOwn(saved, name) && saved[name];
    if (!g) return;
    delete saved[name];
    await this.appConfig.replaceKey('groupImages', saved);
    if (g.file) await fsp.rm(path.join(this.groupPicturesDir(), path.basename(g.file)), { force: true }).catch(() => {});
  }

  async renameGroupImage(from, to) {
    const saved = { ...(this.appConfig.get().groupImages || {}) };
    if (!Object.hasOwn(saved, from) || from === to) return;
    saved[to] = saved[from];
    delete saved[from];
    await this.appConfig.replaceKey('groupImages', saved);
  }

  async get(id) {
    const root = await this.locate(id);
    const { iconsDir } = await this.ctx.dirs();
    const g = await groups.loadGroupsSafe(this.ctx);
    return this.summary(id, root, g.map, iconsDir);
  }

  // ---- settings (instance.cfg) ----
  async getSettings(id) {
    const root = await this.locate(id);
    const cfg = await IniFile.load(path.join(root, 'instance.cfg'));
    return cfg.toObject();
  }

  async setSettings(id, patch) {
    const root = await this.locate(id);
    const cfg = await IniFile.edit(path.join(root, 'instance.cfg'), (c) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) c.remove(k);
        else c.set(k, v);
      }
    });
    return cfg.toObject();
  }

  async rename(id, name) {
    const clean = cleanText(name, 64);
    if (!clean) throw new UserError('El nombre no puede estar vacío');
    await this.setSettings(id, { name: clean });
  }

  async setGroup(id, group) {
    await groups.setInstanceGroup(this.ctx, id, group || '');
    if (group) {
      const extra = (this.appConfig.get().extraGroups || []).filter((g) => g !== group);
      await this.appConfig.replaceKey('extraGroups', extra);
    }
  }

  // ---- components (mmc-pack.json) ----
  async setVersion(id, { mcVersion, loader, loaderVersion }) {
    checkLoader(loader, loaderVersion);
    const root = await this.locate(id);
    const file = path.join(root, 'mmc-pack.json');
    // one that is there and can't be read, or understood, is not an empty one:
    // written again from what was asked it would lose its Minecraft
    const was = await readJsonState(file);
    const known = was.value && typeof was.value === 'object' && !Array.isArray(was.value) ? was.value : null;
    if (was.state === 'damaged' && !known && !mcVersion) throw new UserError('No se pudo leer {name}', { name: 'mmc-pack.json' });
    const pack = known || { formatVersion: 1, components: [] };
    let comps = Array.isArray(pack.components) ? pack.components : [];
    const mcBefore = (comps.find((c) => c.uid === 'net.minecraft') || {}).version || '';
    const mcChanged = mcVersion && !comps.some((c) => c.uid === 'net.minecraft' && c.version === mcVersion);
    if (mcVersion) {
      const mc = comps.find((c) => c.uid === 'net.minecraft');
      if (mc) {
        mc.version = mcVersion;
        delete mc.cachedVersion;
        delete mc.cachedRequires;
      } else comps.unshift({ uid: 'net.minecraft', version: mcVersion, important: true });
    }
    const mcNow = (comps.find((c) => c.uid === 'net.minecraft') || {}).version || '';
    // another Minecraft, same loader: Legacy Fabric's mappings are per version
    // (made again for the new one), Cleanroom is for 1.12.2 alone
    if (loader === undefined && mcChanged) {
      const lf = comps.find((c) => c.uid === oldLoaders.LF_UID);
      const cr = comps.find((c) => isCleanroom(c, mcBefore));
      if (cr) throw new UserError('Cleanroom solo funciona en Minecraft {mc}.', { mc: oldLoaders.CR_MC });
      if (lf) {
        const fresh = await oldInstaller().install(root, 'legacy-fabric', mcNow, lf.version);
        comps = comps.map((c) => (c.uid === oldLoaders.LF_UID ? fresh[0] : c));
      }
    }
    if (loader !== undefined) {
      // (its own files first, ready in a folder aside: with no internet the
      // profile stays as it was)
      const fresh = OLD_LOADERS.has(loader) ? await oldLoaders.prepare(oldInstaller(), root, loader, mcNow, loaderVersion) : null;
      // remove existing loaders (with the files Legacy Fabric or Cleanroom put
      // in) and dependency-only components that depend on the MC version
      comps = await oldLoaders.removeFrom(root, comps, mcBefore);
      comps = comps.filter((c) => !LOADERS[c.uid]);
      if (fresh) {
        // Cleanroom brings its own LWJGL (3)
        if (loader === 'cleanroom') comps = comps.filter((c) => c.uid !== 'org.lwjgl');
        await fresh.place();
        comps.push(...fresh.components);
      } else if (loader && loader !== 'vanilla') comps.push({ uid: LOADER_UIDS[loader], version: loaderVersion });
    }
    if (mcChanged || loader !== undefined) {
      // let Prism re-resolve dependency-only components (LWJGL, intermediary...)
      comps = comps.filter((c) => !c.dependencyOnly);
    }
    pack.components = comps;
    pack.formatVersion = 1;
    if (was.state === 'damaged') await setAside(file);
    await writeJson(file, pack, 4, { durable: true });
  }

  // ---- creation ----
  // making: its files are still to come (unfinished.js); whoever asks for it ends it
  async create({ name, group, mcVersion, loader, loaderVersion, imagePng, iconRecipe, iconKey, extraSettings, making } = {}) {
    if (!mcVersion) throw new UserError('Falta la versión de Minecraft');
    checkLoader(loader, loaderVersion);
    const { primaryInstanceDir } = await this.ctx.dirs();
    await fsp.mkdir(primaryInstanceDir, { recursive: true });
    const displayName = String(name || '').trim() || `Minecraft ${mcVersion}`;
    const id = await makeUniqueDir(primaryInstanceDir, safeName(displayName));
    await this.newId(id);
    const root = path.join(primaryInstanceDir, id);
    try {
      if (making) await unfinished.begin(root, making);
      await this.fillNew(root, displayName, { mcVersion, loader, loaderVersion, iconKey, extraSettings });
    } catch (e) {
      // half a profile doesn't stay in the list
      await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
      throw e;
    }

    // (a picture that can't be read, from the web or a pack, doesn't stop the profile)
    if (imagePng) await this.setImage(id, imagePng, { recipe: iconRecipe }).catch((e) => console.warn('profile picture:', e.message));
    // (nor a groups file that can't be read)
    if (group) await this.setGroup(id, group).catch((e) => console.warn('group:', e.message));
    return id;
  }

  // what a new profile's folder has
  async fillNew(root, displayName, { mcVersion, loader, loaderVersion, iconKey, extraSettings }) {

    // copy Prism's instance template if the user configured one
    const { templateDir } = await this.ctx.dirs();
    if (await exists(templateDir)) {
      await copyDir(templateDir, root).catch(() => {});
    }

    const cfg = await IniFile.load(path.join(root, 'instance.cfg'));
    cfg.set('ConfigVersion', '1.3');
    cfg.set('InstanceType', 'OneSix');
    cfg.set('name', displayName);
    cfg.set('iconKey', iconKey || 'default');
    for (const [k, v] of Object.entries(extraSettings || {})) cfg.set(k, v);
    await cfg.save();

    const components = [{ uid: 'net.minecraft', version: mcVersion, important: true }];
    if (OLD_LOADERS.has(loader)) components.push(...(await oldInstaller().install(root, loader, mcVersion, loaderVersion)));
    else if (loader && loader !== 'vanilla') components.push({ uid: LOADER_UIDS[loader], version: loaderVersion });
    await writeJson(path.join(root, 'mmc-pack.json'), { components, formatVersion: 1 }, 4);

    const gameDir = path.join(root, 'minecraft');
    await fsp.mkdir(gameDir, { recursive: true });
    await this.writeDefaultOptions(gameDir, { mcVersion });
  }

  // options.txt defaults (CurseForge-style "in-game default settings")
  async writeDefaultOptions(gameDir, { force = false, mcVersion } = {}) {
    const d = this.appConfig.get().inGameDefaults;
    if (!d || !d.enabled) return;
    const file = path.join(gameDir, 'options.txt');
    if (!force && (await exists(file))) return;
    const mc = mcVersion || (await readPack(path.dirname(gameDir)).catch(() => ({}))).mcVersion || '';
    const lines = await readOptions(file);
    const mine = defaultOptionLines(d, mc);
    // Minecraft's own values are left for the game to write: some change from
    // one version to another, and a modpack brings the ones it was made with
    const base = this.optionsBase(mc);
    let n = 0;
    for (const [k, v] of mine) {
      if (this.appConfig.get().inGameBase === 'minecraft' && base[k] === v) continue;
      lines.set(k, v);
      n++;
    }
    n += setKeyLines(lines, d.keys, mc);
    if (n) await writeOptions(file, lines);
    await this.rememberSettings(path.dirname(gameDir), mine).catch(() => {});
  }

  // what a profile with nothing noted yet is compared with
  optionsBase(mcVersion) {
    return Object.fromEntries(defaultOptionLines(baseOf(this.appConfig.get().inGameBase), mcVersion));
  }

  async rememberSettings(root, lines) {
    const file = path.join(root, 'instance.cfg');
    if (!(await exists(file))) return;
    const text = JSON.stringify(Object.fromEntries(lines));
    await IniFile.edit(file, (cfg) => {
      if (cfg.get(SYNC_KEY) === text) return false;
      cfg.set(SYNC_KEY, text);
      return true;
    });
  }

  // Before a profile starts: the game settings changed in Havi Hub since they
  // were last written into its options.txt get written now (a profile from
  // before, or a modpack that brings its own options.txt, gets the ones that
  // differ from the ones it started with). What was changed in the game itself
  // and not in Havi Hub stays as it is.
  async syncGameSettings(id) {
    const d = this.appConfig.get().inGameDefaults;
    if (!d || !d.enabled) return false;
    const inst = await this.get(id);
    const gameDir = gameDirOf(inst.root);
    const file = path.join(gameDir, 'options.txt');
    if (!(await exists(file))) {
      await this.writeDefaultOptions(gameDir, { mcVersion: inst.mcVersion });
      return true;
    }
    const cfg = await IniFile.load(path.join(inst.root, 'instance.cfg'));
    let before = null;
    try {
      before = JSON.parse(cfg.get(SYNC_KEY) || 'null');
    } catch {
      before = null;
    }
    if (!before || typeof before !== 'object') before = this.optionsBase(inst.mcVersion);
    const mine = defaultOptionLines(d, inst.mcVersion);
    const lines = await readOptions(file);
    let changed = false;
    for (const [k, v] of mine) {
      if (before[k] === v || lines.get(k) === v) continue;
      lines.set(k, v);
      changed = true;
    }
    // "Siempre en pantalla completa": at every start, even if it was turned
    // off in the game (a window's size depends on the desktop: a tiling
    // Wayland compositor gives it a tile, not the screen)
    if (d.forceFullscreen && lines.get('fullscreen') !== 'true') {
      lines.set('fullscreen', 'true');
      changed = true;
    }
    if (changed) await writeOptions(file, lines);
    await this.rememberSettings(inst.root, mine);
    return changed;
  }

  // Writes only the customized key bindings into every profile's options.txt
  async applyKeys(isRunning = () => false) {
    const keys = (this.appConfig.get().inGameDefaults || {}).keys || {};
    let count = 0;
    const skipped = [];
    for (const inst of (await this.list()).instances) {
      if (inst.broken) continue;
      if (isRunning(inst.id)) {
        skipped.push(inst.name);
        continue;
      }
      try {
        if (await this.writeKeys(inst, keys)) count++;
      } catch (e) {
        console.error('keys', inst.id, e.message);
        skipped.push(inst.name);
      }
    }
    return { count, skipped };
  }

  // The customized key bindings into one profile's options.txt (the rest of
  // its options stay). False when there was nothing to change.
  async applyKeysTo(id) {
    const keys = (this.appConfig.get().inGameDefaults || {}).keys || {};
    return this.writeKeys(await this.get(id), keys);
  }

  async writeKeys(inst, keys) {
    const gameDir = gameDirOf(inst.root);
    const file = path.join(gameDir, 'options.txt');
    const lines = await readOptions(file);
    if (!setKeyLines(lines, keys, inst.mcVersion)) return false;
    await fsp.mkdir(gameDir, { recursive: true });
    return writeOptions(file, lines);
  }

  // ---- the game's own options (options.txt), for Opciones del perfil → Opciones del juego ----
  // Every line as it is, but key bindings always by name ("key.keyboard.g"),
  // also in versions that keep numbers. Forge's ":SHIFT" after a key stays.
  async gameOptions(id) {
    const inst = await this.get(id);
    const lines = await readOptions(path.join(gameDirOf(inst.root), 'options.txt'));
    const legacy = usesLegacyKeys(inst.mcVersion);
    const options = [];
    for (const [k, v] of lines) {
      if (legacy && k.startsWith('key_')) {
        const [key, ...mod] = v.split(':');
        options.push([k, [keyFromOptions(key), ...mod].join(':')]);
      } else options.push([k, v]);
    }
    return { exists: lines.size > 0, mcVersion: inst.mcVersion, options };
  }

  // patch: option -> new value, or null to take the line out. The others stay
  // as they are, in their order.
  async setGameOptions(id, patch) {
    const inst = await this.get(id);
    const file = path.join(gameDirOf(inst.root), 'options.txt');
    const lines = await readOptions(file);
    let n = 0;
    for (const [k, raw] of Object.entries(patch || {})) {
      if (!/^[^:\r\n]{1,200}$/.test(k) || k === 'version') continue;
      if (raw === null) {
        n += lines.delete(k) ? 1 : 0;
        continue;
      }
      let v = String(raw).replace(/[\r\n]+/g, ' ').slice(0, 8192);
      if (k === 'mouseSensitivity') v = sensitivityOption(Number(v) * 200);
      else if (k.startsWith('key_')) {
        const [key, ...mod] = v.split(':');
        const named = keyForOptions(key, inst.mcVersion);
        if (named === null) continue; // a key this version has no number for
        v = [named, ...mod].join(':');
      }
      lines.set(k, v);
      n++;
    }
    if (n && !(await writeOptions(file, lines))) throw new UserError('El options.txt de este perfil es un enlace: no se cambia');
    return { changed: n };
  }

  // Whether the person has key bindings of their own (Ajustes → Minecraft → Teclas)
  hasCustomKeys() {
    const d = this.appConfig.get().inGameDefaults || {};
    return Boolean(d.enabled) && Object.entries(d.keys || {}).some(([id, key]) => key && /^key\./.test(id));
  }

  // ---- image ----
  // recipe: the generated icon the image comes from ("background/symbol"), or
  // nothing for a picture of the user's
  async setImage(id, imageBuffer, { recipe } = {}) {
    // first of all: one that is no good leaves the picture there was
    const { data, ext } = readImage(imageBuffer);
    const { iconsDir } = await this.ctx.dirs();
    await fsp.mkdir(iconsDir, { recursive: true });
    const before = (await this.getSettings(id)).iconKey;
    const key = iconKeyOf(id);
    await writeFileAtomic(path.join(iconsDir, `${key}.${ext}`), data);
    // remove older variants with other extensions
    for (const other of ICON_EXTS) if (other !== ext) await fsp.rm(path.join(iconsDir, `${key}.${other}`), { force: true });
    const r = typeof recipe === 'string' && /^[a-z-]+\/[a-z0-9-]+$/.test(recipe) ? recipe : undefined;
    await this.setSettings(id, { iconKey: key, [ICON_RECIPE_KEY]: r });
    // the picture it had under a name from before (see iconKeyOf), unless another profile shows it
    if (before !== key && before === legacyIconKeyOf(id) && !(await this.iconInUse(before))) {
      for (const other of ICON_EXTS) await fsp.rm(path.join(iconsDir, `${before}.${other}`), { force: true });
    }
    return key;
  }

  async iconInUse(key) {
    const { instanceDirs } = await this.ctx.dirs();
    for (const dir of instanceDirs) {
      for (const ent of await listDir(dir)) {
        const cfg = await IniFile.load(path.join(dir, ent.name, 'instance.cfg'));
        if (cfg.get('iconKey') === key) return true;
      }
    }
    return false;
  }

  async resetImage(id) {
    await this.setSettings(id, { iconKey: 'default', [ICON_RECIPE_KEY]: undefined });
  }

  // ---- clone ----
  // A profile that is new here: nothing an earlier one of the same name was
  // given (appconfig.js forgetProfile) is its own. That one may have been
  // deleted outside Havi Hub, and left its history too (Instances.onNew,
  // app/services.js). Its worlds' points stay: they are the way to get them back.
  async newId(id) {
    if (this.appConfig && this.appConfig.forgetProfile) await this.appConfig.forgetProfile(id);
    if (Instances.onNew) await Instances.onNew(id);
  }

  async clone(id, { name, copyWorlds = true, copyScreenshots = false, keepPlaytime = false, group } = {}) {
    const src = await this.locate(id);
    const parent = path.dirname(src);
    const srcCfg = await IniFile.load(path.join(src, 'instance.cfg'));
    const displayName = String(name || '').trim() || `${srcCfg.get('name', id)} (copia)`;
    const newId = await makeUniqueDir(parent, safeName(displayName));
    await this.newId(newId);
    const dest = path.join(parent, newId);
    try {
      // (closed half way, what was copied would look like the whole profile)
      await unfinished.begin(dest, { copy: true });
      await this.copyInto(src, dest, { from: srcCfg.get('name', id), displayName, copyWorlds, copyScreenshots, keepPlaytime });
    } catch (e) {
      // (a synced profile's game folder would be a link: rm takes the link, not where it leads)
      await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    // keep the same image: copy the icon file under a new key if it was ours
    const iconKey = srcCfg.get('iconKey', 'default');
    if (iconKey && iconKey.startsWith('havihub-')) {
      const { iconsDir } = await this.ctx.dirs();
      for (const ext of ICON_EXTS) {
        const file = path.join(iconsDir, `${iconKey}.${ext}`);
        if (await exists(file)) {
          await this.setImage(newId, await fsp.readFile(file), { recipe: srcCfg.get(ICON_RECIPE_KEY, '') || undefined }).catch((e) => console.warn('profile picture:', e.message));
          break;
        }
      }
    }
    const g = group !== undefined ? group : (await groups.loadGroupsSafe(this.ctx)).map.get(id);
    await unfinished.end(dest);
    if (g) await this.setGroup(newId, g);
    return newId;
  }

  // a profile's files into the folder of its copy, and the copy's own settings
  async copyInto(src, dest, { from, displayName, copyWorlds, copyScreenshots, keepPlaytime }) {
    const gameRel = path.relative(src, gameDirOf(src));
    const skip = new Set([
      path.join(src, gameRel, 'logs'),
      path.join(src, gameRel, 'crash-reports'),
      path.join(src, 'natives'),
      path.join(src, unfinished.NOTE),
      ...(copyWorlds ? [] : [path.join(src, gameRel, 'saves')]),
      ...(copyScreenshots ? [] : [path.join(src, gameRel, 'screenshots')]),
    ]);
    // a synced profile's game folder is a link to the one it shares: the copy
    // gets a folder of its own, or what changes in it would change in all
    const game = path.join(src, gameRel);
    let linked = null;
    if ((await fsp.lstat(game).catch(() => null))?.isSymbolicLink()) {
      linked = await fsp.realpath(game).catch(() => null);
      if (!linked) throw new UserError('No se encontró la carpeta compartida de "{name}".', { name: from });
    }
    await copyDir(src, dest, (p) => !skip.has(p) && p !== game);
    // (the game folder as the game sees it: its mods may be changing it now)
    const copyGame = (from, leave) => gamefs.copyTree(from, from, path.join(dest, gameRel), { skip: leave, check: throwIfCancelled });
    if (!linked) await copyGame(game, (p) => skip.has(p));
    else {
      const inGame = [...skip].filter((p) => p.startsWith(game + path.sep)).map((p) => path.join(linked, path.relative(game, p)));
      const out = new Set(inGame);
      // (.havihub/respaldo-…: what the sync put aside when the profiles were joined)
      const aside = path.join(linked, '.havihub', 'respaldo-');
      await copyGame(linked, (p) => out.has(p) || p.startsWith(aside));
    }
    const cfg = await IniFile.load(path.join(dest, 'instance.cfg'));
    cfg.set('name', displayName);
    cfg.remove('uuid');
    cfg.remove('shortcuts');
    if (!keepPlaytime) {
      cfg.set('totalTimePlayed', 0);
      cfg.set('lastTimePlayed', 0);
      cfg.set('lastLaunchTime', 0);
    }
    await cfg.save();
  }

  // ---- deletion ----
  // Its settings go last: with a file of it open in another program, it is still
  // in the list to be deleted again. If Havi Hub closes meanwhile, what is left
  // goes at the next start (unfinished.js), or it would look like a whole one.
  async removeForGood(root) {
    await unfinished.begin(root, { copy: true }).catch(() => {}); // (a full disk: it goes all the same)
    try {
      for (const e of await listDir(root)) if (e.name !== 'instance.cfg' && e.name !== unfinished.NOTE) await removeTree(path.join(root, e.name));
      await removeTree(root);
    } catch (e) {
      await unfinished.end(root).catch(() => {});
      throw e;
    }
  }

  async remove(id, trashFn) {
    const root = await this.locate(id);
    // a linked game folder (synced profile) is only unlinked, never emptied
    const game = gameDirOf(root);
    const st = await fsp.lstat(game).catch(() => null);
    if (st && st.isSymbolicLink()) await fsp.unlink(game).catch(() => fsp.rmdir(game).catch(() => {}));
    if (trashFn) {
      try {
        await trashFn(root);
      } catch {
        await removeTree(root);
      }
    } else await this.removeForGood(root);
    // (the profile is gone already: its place in a group doesn't undo that)
    await groups.removeInstance(this.ctx, id).catch((e) => console.error('groups', e.message));
  }

  async ensureUuid(id) {
    const root = await this.locate(id);
    const cfg = await IniFile.edit(path.join(root, 'instance.cfg'), (c) => {
      if (c.get('uuid', '')) return false;
      c.set('uuid', crypto.randomUUID());
      return true;
    });
    return cfg.get('uuid');
  }

  async counts(id) {
    const root = await this.locate(id);
    const game = gameDirOf(root);
    const count = async (dir, filter) => (await listDir(path.join(game, dir))).filter(filter).length;
    const isRes = (e) => !e.name.startsWith('.') && !e.name.endsWith('.pw.toml') && (e.isDirectory() || /\.(jar|zip|litemod|disabled)$/i.test(e.name));
    const settings = await IniFile.load(path.join(root, 'instance.cfg'));
    const dpRel = globalDataPacks(settings);
    const worlds = (await listDir(path.join(game, 'saves'))).filter((e) => e.isDirectory()).length;
    return {
      mods: await count('mods', (e) => e.isFile() && /\.(jar|litemod|zip)(\.disabled)?$/i.test(e.name)),
      resourcepacks: await count('resourcepacks', isRes),
      shaderpacks: await count('shaderpacks', (e) => e.isDirectory() || /\.zip(\.disabled)?$/i.test(e.name)),
      datapacks: (await listDir(path.join(game, dpRel))).filter(isRes).length,
      worlds,
      screenshots: await count('screenshots', (e) => e.isFile() && /\.(png|jpe?g)$/i.test(e.name)),
    };
  }
}

module.exports = { Instances, gameDirOf, readPack, LOADERS, LOADER_UIDS, resolveIcon, sensitivityOption, defaultOptionLines, readOptions, writeOptions };
