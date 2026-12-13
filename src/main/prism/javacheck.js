// The engine's Java check. Before it starts the game, the engine compares the
// profile's Java with the Java versions its components accept
// (compatibleJavaMajors in the engine's metadata: Minecraft 1.14.2 says [8])
// and stops when the Java is not on that list, unless "Skip Java compatibility
// check" is on. It says why only in its own console window, which Havi Hub
// keeps closed, and then quits: the game never starts and nothing on disk
// tells why. So Havi Hub makes the same check itself: before the start, to
// pick a Java the engine accepts (javainstall.js), and after a start that
// failed, to say why in the console (gameconsole.js).
const fsp = require('node:fs/promises');
const path = require('node:path');
const { IniFile } = require('../util/ini');
const { majorAt } = require('../java');
const { exists } = require('../util/fsx');

const on = (v) => v === true || v === 'true';

// a name from the profile's own files, used as a part of a path: kept plain
const plain = (s) => typeof s === 'string' && /^[\w.+-]+$/.test(s) && !s.includes('..');

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

// The Java majors the profile's components accept, as the engine adds them up
// ([] when none says, or the engine's metadata is not there yet: no limit)
async function acceptedJavaMajors(root, dataDir) {
  const pack = await readJson(path.join(root, 'mmc-pack.json'));
  const out = new Set();
  for (const c of pack && Array.isArray(pack.components) ? pack.components : []) {
    if (!c || !plain(c.uid)) continue;
    // a component of the profile's own (patches/) comes before the engine's metadata
    let meta = await readJson(path.join(root, 'patches', `${c.uid}.json`));
    if (!meta && dataDir && plain(c.version)) meta = await readJson(path.join(dataDir, 'meta', c.uid, `${c.version}.json`));
    const list = meta && Array.isArray(meta.compatibleJavaMajors) ? meta.compatibleJavaMajors : [];
    for (const m of list) if (Number.isInteger(m) && m > 0) out.add(m);
  }
  return [...out].sort((a, b) => a - b);
}

// "Skip Java compatibility check": the profile's own while it chooses its own
// Java (the engine ties the two together), the launcher-wide one otherwise
function skipsJavaCheck(icfg, gcfg) {
  if (on(icfg.get('OverrideJavaLocation', false))) return on(icfg.get('IgnoreJavaCompatibility', false));
  return on(gcfg ? gcfg.get('IgnoreJavaCompatibility', false) : false);
}

// The Java the engine will start: the profile's own, or the launcher-wide one
function effectiveJavaPath(icfg, gcfg) {
  if (on(icfg.get('OverrideJavaLocation', false))) return String(icfg.get('JavaPath', '') || '');
  return String((gcfg && gcfg.get('JavaPath', '')) || '');
}

// Why the engine will refuse (or refused) to start this profile's Java, or null:
//   { kind: 'missing', java }                      the chosen Java is not there
//   { kind: 'incompatible', java, have, accepted } the engine's check says no
async function javaProblem(root, dataDir) {
  const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
  const gcfg = dataDir ? await IniFile.load(path.join(dataDir, 'prismlauncher.cfg')) : null;
  const java = effectiveJavaPath(icfg, gcfg);
  if (!java) return null; // the engine looks for one itself
  if (!(await exists(java))) return { kind: 'missing', java };
  if (skipsJavaCheck(icfg, gcfg)) return null;
  const accepted = await acceptedJavaMajors(root, dataDir);
  if (!accepted.length) return null;
  const have = await majorAt(java);
  if (!have || accepted.includes(have)) return null;
  return { kind: 'incompatible', java, have, accepted };
}

module.exports = { acceptedJavaMajors, skipsJavaCheck, effectiveJavaPath, javaProblem };
