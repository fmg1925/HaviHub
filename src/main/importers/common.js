// What the readers of other launchers' profiles share (atlauncher.js,
// ftb.js, technic.js): dates and times in whatever unit each one keeps
// them, and the mod loader a profile uses, from the names they give it.
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');

const LOADERS = ['neoforge', 'forge', 'fabric', 'quilt'];

// A moment as milliseconds: a date text, seconds or milliseconds; 0 when
// there is none (or "never played")
function when(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'object') return when(v.epochSecond != null ? Number(v.epochSecond) : v.seconds != null ? Number(v.seconds) : null);
  const n = Number(v);
  if (Number.isFinite(n)) return n <= 0 ? 0 : n < 1e11 ? Math.round(n * 1000) : Math.round(n);
  const t = Date.parse(String(v));
  return Number.isFinite(t) && t > 0 ? t : 0;
}

// A time played as seconds: from milliseconds when the launcher keeps those
// (unit 'ms'), else seconds, or milliseconds when the number is too big to
// be seconds (more than 50 years)
function seconds(v, unit = '') {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return unit === 'ms' || n > 50 * 365 * 24 * 3600 ? Math.round(n / 1000) : Math.round(n);
}

// The loader's own version, without the Minecraft version some launchers
// put before or after it ("1.20.1-47.2.0", "47.2.0-1.20.1")
function bareVersion(version, mc) {
  let v = String(version || '').trim();
  if (mc && v.startsWith(`${mc}-`)) v = v.slice(mc.length + 1);
  if (mc && v.endsWith(`-${mc}`)) v = v.slice(0, -(mc.length + 1));
  return v;
}

// "forge-47.2.0", "1.20.1-forge-47.2.0", "neoforge 21.1.73", "fabric-loader-0.15.11-1.20.1"
function loaderFromName(text, mc) {
  const s = String(text || '').toLowerCase();
  for (const id of LOADERS) {
    const m = new RegExp(`(?:^|[^a-z])${id}(?:-loader)?[-_ ]+v?([0-9][^\\s]*)`).exec(s);
    if (m) {
      const version = bareVersion(m[1], mc);
      if (version) return { id, version };
    }
  }
  return null;
}

// From a game's version.json libraries (Technic, FTB): the loader they bring
function loaderFromLibraries(libraries, mc) {
  for (const lib of Array.isArray(libraries) ? libraries : []) {
    const [group, artifact, version] = String((lib && lib.name) || '').split(':');
    if (!version) continue;
    if (group === 'net.neoforged' && (artifact === 'neoforge' || artifact === 'forge')) return { id: 'neoforge', version: bareVersion(version, mc) };
    if (group === 'net.minecraftforge' && (artifact === 'forge' || artifact === 'minecraftforge')) return { id: 'forge', version: bareVersion(version, mc) };
    if (group === 'net.fabricmc' && artifact === 'fabric-loader') return { id: 'fabric', version };
    if (group === 'org.quiltmc' && artifact === 'quilt-loader') return { id: 'quilt', version };
  }
  return null;
}

// "1.20.1", "1.7.10" at the start of a text
function mcVersionIn(text) {
  const m = /^(\d+\.\d+(?:\.\d+)?)/.exec(String(text || ''));
  return m ? m[1] : '';
}

// A game's version.json: the Minecraft version and the loader it starts
async function fromVersionJson(file) {
  let text;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch {
    return null;
  }
  return fromVersionText(text);
}

// The same, from the file's text (one read out of a .jar)
function fromVersionText(text) {
  let j;
  try {
    j = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  let mc = String(j.inheritsFrom || '') || mcVersionIn(j.id);
  const forge = (Array.isArray(j.libraries) ? j.libraries : []).map((l) => String((l && l.name) || '')).find((n) => /^net\.minecraftforge:(forge|minecraftforge):/.test(n));
  if (!mc && forge) mc = mcVersionIn(forge.split(':')[2]);
  return { mcVersion: mc, loader: loaderFromLibraries(j.libraries, mc) };
}

async function readJson(file) {
  return JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}

const home = () => os.homedir();
// the folders the tests give (and, then, only those: importer.js)
function extraDirs(name) {
  return (process.env[name] || '').split(path.delimiter).filter(Boolean);
}

module.exports = { when, seconds, bareVersion, loaderFromName, loaderFromLibraries, mcVersionIn, fromVersionJson, fromVersionText, readJson, home, extraDirs };
