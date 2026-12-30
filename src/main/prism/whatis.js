// What a file the person adds to a profile is, by what it has inside: people
// drop whatever they downloaded wherever it fits. Only the names in the zip
// are looked at; nothing is taken out.
const fsp = require('node:fs/promises');
const path = require('node:path');
const zip = require('../util/zip');
const { safeRelPath } = require('../util/safepath');

// the file a mod of each loader has at its root
const MOD_FILES = {
  'fabric.mod.json': 'fabric',
  'quilt.mod.json': 'quilt',
  'meta-inf/mods.toml': 'forge',
  'meta-inf/neoforge.mods.toml': 'neoforge',
  'mcmod.info': 'forge',
  'litemod.json': 'liteloader',
  'riftmod.json': 'rift',
};
const JAR = /\.(jar|litemod)$/i;
const MAX_JARS = 1000;

// The names in a zip; an odd entry half way ends the reading, not the file
async function namesIn(file) {
  const names = [];
  const z = await zip.openZip(file);
  z.close();
  await zip
    .walk(file, (e) => {
      names.push(e.fileName);
    })
    .catch(() => {});
  return names;
}

// The mods of a folder of files: the ones in its mods/ (a whole game folder),
// else the ones at the top or in one folder
function jarsOf(names) {
  const jars = names.map((n) => safeRelPath(n)).filter((n) => n && JAR.test(n) && !/(^|\/)(\.[^/]*$|__MACOSX\/)/.test(n));
  const inMods = jars.filter((n) => /(^|\/)mods\/[^/]+$/i.test(n));
  return (inMods.length ? inMods : jars.filter((n) => n.split('/').length <= 2)).slice(0, MAX_JARS);
}

// { is, kinds, loaders, code, jars }
//   is: 'content' (kinds: what it can be, the likeliest first; loaders: a
//   mod's; code: there is Java code in it), 'pack' (a modpack), 'world', 'jars' (mods inside: jars), 'nested'
//   (a pack inside another folder), 'unknown'
function sortOut(fileName, names) {
  const base = fileName.replace(/\.disabled$/i, '');
  if (/\.mrpack$/i.test(base)) return { is: 'pack' };
  const has = new Set(names.map((n) => n.toLowerCase().replace(/\\/g, '/')));
  const some = (re) => [...has].some((n) => re.test(n));
  const loaders = [...new Set(Object.keys(MOD_FILES).filter((f) => has.has(f)).map((f) => MOD_FILES[f]))];
  const packFile = has.has('pack.mcmeta');
  const data = some(/^data\/./);
  const code = some(/\.class$/);
  if (JAR.test(base)) return { is: 'content', kinds: loaders.length ? ['mods'] : ['mods', 'datapacks'], loaders, code };
  if (loaders.length) return { is: 'content', kinds: ['mods'], loaders };
  const assets = some(/^assets\/./);
  if (!assets && some(/^([^/]+\/)?shaders\/./)) return { is: 'content', kinds: ['shaderpacks'], loaders };
  if (packFile) return { is: 'content', kinds: data && !assets ? ['datapacks'] : assets && !data ? ['resourcepacks'] : ['resourcepacks', 'datapacks'], loaders };
  if (has.has('modrinth.index.json') || has.has('manifest.json') || some(/(^|\/)instance\.cfg$/)) return { is: 'pack' };
  const jars = jarsOf(names);
  if (jars.length) return { is: 'jars', jars };
  if (some(/(^|\/)level\.dat$/)) return { is: 'world' };
  // (texture packs from before 1.6, and mods from before mods said their name)
  if (has.has('pack.txt')) return { is: 'content', kinds: ['resourcepacks'], loaders };
  if (code) return { is: 'content', kinds: ['mods'], loaders, code };
  if (some(/^[^/]+\/pack\.mcmeta$/)) return { is: 'nested' };
  return { is: 'unknown' };
}

async function whatIs(file) {
  return sortOut(path.basename(file), await namesIn(file));
}

// The mods in a folder, by their paths in it
async function jarsInFolder(dir) {
  const names = [];
  const read = async (sub) => {
    for (const e of await fsp.readdir(path.join(dir, sub), { withFileTypes: true }).catch(() => [])) if (e.isFile()) names.push(sub + e.name);
  };
  await read('');
  await read('mods/');
  return jarsOf(names);
}

module.exports = { whatIs, sortOut, jarsInFolder, JAR };
