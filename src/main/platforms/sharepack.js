// What goes in a shared profile: the share dialog lists the profile's parts
// (mods, resource packs, shaders, the game's settings, the mods' settings,
// saved servers, worlds) and the person picks; every format (CurseForge,
// Modrinth, Prism, ATLauncher, the FTB App, Technic) packs the same choice.
// Paths are relative to the game folder ("mods/x.jar", "saves/World/...").
const path = require('node:path');
const fsp = require('node:fs/promises');
const { listDir, exists, isCrashDump } = require('../util/fsx');
const { readMetadata } = require('../prism/content');

// never shared: what the game writes as it runs, and Havi Hub's own
const NEVER = ['logs', 'crash-reports', 'screenshots', 'backups', '.cache', '.havihub', 'natives', 'options.txt.bak', 'downloads', '.fabric', '.quilt', 'debug'];
const OPTION_FILES = new Set(['options.txt', 'optionsof.txt', 'optionsshaders.txt', 'optionsof.txt.bak']);
const FILE_KINDS = ['mods', 'resourcepacks', 'shaderpacks'];

// nor what says who plays, or lets someone in as them: the commands typed
// (/login and a password), the players seen, and the accounts some mods keep
const PRIVATE = /^(?:command_history\.txt|usercache\.json|usernamecache\.json|(?:launcher_)?accounts[^/]*\.json|essential\/[^/]*accounts[^/]*|config\/ias[^/]*|meteor-client\/accounts[^/]*|wurst\/alts[^/]*)(?:\/|$)/i;
// Havi Hub's own folders beside the game folder
const OWN_FOLDERS = /^\.havihub-(?:own-settings|pack-backup|pack-update|installing)(?:\/|$)/i;
// What an imported profile may bring next to its game folder: anything but
// Havi Hub's own folders (".havihub-…"), which are of the computer they were
// made on; its notes about the pack and the versions of its mods do come. The
// settings are written apart (platforms/modpacks.js). Names are compared as
// any disk would.
const plainName = (s) => s.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').toUpperCase().toLowerCase();
const OWN_NOTES = ['.havihub-versions.json', '.havihub-pack.json', '.havihub-pack-excluded.json'];
function importable(rel) {
  const [first, ...rest] = rel.split('/');
  const name = plainName(first);
  if (name.startsWith('.havihub')) return !rest.length && OWN_NOTES.includes(name);
  return name !== 'instance.cfg';
}

// the part a path of the game folder belongs to; null: never shared
function partOf(rel, isDir = false) {
  if (PRIVATE.test(rel) || (!isDir && isCrashDump(rel))) return null;
  const top = rel.split('/')[0];
  if (NEVER.includes(top) || rel.endsWith('.part') || rel === 'logs.zip') return null;
  if (FILE_KINDS.includes(top)) return top;
  if (top === 'saves') return 'worlds';
  if (OPTION_FILES.has(rel)) return 'options';
  if (rel === 'servers.dat' || rel === 'servers.dat_old') return 'servers';
  return 'other';
}

const baseName = (f) => (f.toLowerCase().endsWith('.disabled') ? f.slice(0, -'.disabled'.length) : f);

// The choice as the dialog sends it, made safe: parts on or off, the files
// of a part left out by name, and the worlds that go, by folder.
function normalizeChoice(c) {
  if (!c || typeof c !== 'object') return null;
  const names = (l) => new Set((Array.isArray(l) ? l : []).slice(0, 20000).map((x) => baseName(String(x)).toLowerCase()));
  return {
    mods: c.mods !== false,
    resourcepacks: c.resourcepacks !== false,
    shaderpacks: c.shaderpacks !== false,
    options: c.options !== false,
    servers: c.servers !== false,
    other: c.other !== false,
    without: { mods: names(c.without && c.without.mods), resourcepacks: names(c.without && c.without.resourcepacks), shaderpacks: names(c.without && c.without.shaderpacks) },
    allWorlds: c.worlds === true,
    worlds: new Set((Array.isArray(c.worlds) ? c.worlds : []).slice(0, 2000).map(String)),
  };
}

// The choice of the old dialog: everything but the worlds, or with them
function legacyChoice(includeWorlds) {
  return normalizeChoice({ worlds: Boolean(includeWorlds) });
}

// (rel, isDir) => true when that path stays out. A folder whose files may
// go in part is kept, so its files are each asked about.
function excluder(choice) {
  return (rel, isDir = false) => {
    const part = partOf(rel, isDir);
    if (!part) return true;
    const parts = rel.split('/');
    if (part === 'worlds') {
      if (parts.length === 1) return isDir ? !choice.allWorlds && choice.worlds.size === 0 : true;
      return !choice.allWorlds && !choice.worlds.has(parts[1]);
    }
    if (!choice[part]) return true;
    if (!FILE_KINDS.includes(part)) return false;
    // the metadata of a file left out (in .index, or beside it for shaders)
    if (rel.endsWith('.pw.toml')) return Boolean(choice.metaOut && choice.metaOut.has(rel));
    if (parts.length === 2) return choice.without[part].has(baseName(parts[1]).toLowerCase());
    return false;
  };
}

// The metadata files (.index/*.pw.toml) of the files left out, so a Prism
// copy doesn't list them
async function metadataOut(game, choice) {
  const out = new Set();
  for (const kind of FILE_KINDS) {
    if (!choice.without[kind].size) continue;
    const dir = kind === 'shaderpacks' ? path.join(game, kind) : path.join(game, kind, '.index');
    for (const m of (await readMetadata(dir).catch(() => new Map())).values()) {
      if (choice.without[kind].has(String(m.filename).toLowerCase()) && m.metaFile) out.add(path.relative(game, m.metaFile).split(path.sep).join('/'));
    }
  }
  return out;
}

// What the dialog shows: each part with what it holds
async function contentsOf(game, { worldNames } = {}) {
  const out = { mods: [], resourcepacks: [], shaderpacks: [], worlds: [], options: false, servers: false, other: 0 };
  for (const kind of FILE_KINDS) {
    const dir = path.join(game, kind);
    const meta = await readMetadata(kind === 'shaderpacks' ? dir : path.join(dir, '.index')).catch(() => new Map());
    const nameOf = new Map([...meta.values()].map((m) => [String(m.filename).toLowerCase(), m.name]));
    for (const e of await listDir(dir)) {
      if (e.name.startsWith('.') || e.name.endsWith('.pw.toml') || e.name.endsWith('.part')) continue;
      if (kind === 'mods' && !e.isFile()) continue;
      if (kind !== 'mods' && !e.isFile() && !e.isDirectory()) continue;
      if (kind === 'mods' && !/\.(jar|zip|litemod)(\.disabled)?$/i.test(e.name)) continue;
      const file = baseName(e.name);
      out[kind].push({ fileName: file, name: nameOf.get(file.toLowerCase()) || file.replace(/\.(jar|zip|litemod)$/i, ''), enabled: file === e.name });
    }
    out[kind].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }
  for (const e of await listDir(path.join(game, 'saves'))) {
    if (!e.isDirectory() || !(await exists(path.join(game, 'saves', e.name, 'level.dat')))) continue;
    out.worlds.push({ folder: e.name, name: (worldNames && worldNames.get(e.name)) || e.name });
  }
  out.worlds.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  for (const f of OPTION_FILES) if (await exists(path.join(game, f))) out.options = true;
  out.servers = await exists(path.join(game, 'servers.dat'));
  for (const e of await listDir(game)) if (partOf(e.name, e.isDirectory()) === 'other' && !e.name.startsWith('.')) out.other++;
  return out;
}

// ---- Technic: its launcher opens no files: a pack is a .zip put online
// and listed on technicpack.net. The zip holds the game folder as it is,
// and bin/ says how the game starts: the Forge or NeoForge installer as
// bin/modpack.jar, or for Fabric and Quilt their launcher profile as
// bin/version.json. A vanilla pack needs no bin.
const FABRIC_PROFILE = (mc, v) => `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(v)}/profile/json`;
const QUILT_PROFILE = (mc, v) => `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(v)}/profile/json`;
const SAFE = /^[A-Za-z0-9_.+-]+$/;

// 1.12.2 and before: Forge's universal jar; later: its installer
function oldForge(mc) {
  const m = /^1\.(\d+)/.exec(String(mc));
  return Boolean(m) && Number(m[1]) < 13;
}

function forgeUrls(loader, mc) {
  const v = String(loader.version);
  if (!SAFE.test(v) || !SAFE.test(String(mc))) return [];
  if (loader.id === 'neoforge') {
    // 1.20.1's NeoForge was a fork of Forge with its name
    if (String(mc) === '1.20.1') return [`https://maven.neoforged.net/releases/net/neoforged/forge/1.20.1-${v}/forge-1.20.1-${v}-installer.jar`];
    return [`https://maven.neoforged.net/releases/net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`];
  }
  const full = v.startsWith(`${mc}-`) ? v : `${mc}-${v}`;
  const kind = oldForge(mc) ? 'universal' : 'installer';
  return [`https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/forge-${full}-${kind}.jar`];
}

// The bin/ entries of a Technic pack: [{ name, buffer }]. local: the
// installer already in the engine's libraries, when there is one.
async function technicBin({ mcVersion, loader }, { http, local } = {}) {
  if (!loader || !loader.id || loader.id === 'vanilla') return [];
  if (loader.id === 'fabric' || loader.id === 'quilt') {
    const url = (loader.id === 'fabric' ? FABRIC_PROFILE : QUILT_PROFILE)(mcVersion, loader.version);
    const json = await http.getJson(url);
    if (!json || typeof json !== 'object' || !json.mainClass) throw new Error('bad loader profile');
    return [{ name: 'bin/version.json', buffer: Buffer.from(JSON.stringify(json, null, 2)) }];
  }
  if (loader.id === 'forge' || loader.id === 'neoforge') {
    if (local && !oldForge(mcVersion) && (await exists(local))) return [{ name: 'bin/modpack.jar', buffer: await fsp.readFile(local) }];
    let last;
    for (const url of forgeUrls(loader, mcVersion)) {
      try {
        return [{ name: 'bin/modpack.jar', buffer: await http.getBuffer(url) }];
      } catch (e) {
        last = e;
      }
    }
    throw last || new Error('no installer');
  }
  const err = new Error('unsupported loader');
  err.code = 'TECHNIC_LOADER';
  throw err;
}

module.exports = { OWN_FOLDERS, importable, partOf, normalizeChoice, legacyChoice, excluder, metadataOut, contentsOf, technicBin, forgeUrls, FILE_KINDS };
