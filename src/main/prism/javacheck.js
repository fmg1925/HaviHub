// The engine's Java check. Before it starts the game, the engine compares the
// profile's Java with the Java versions its components accept
// (compatibleJavaMajors in the engine's metadata: Minecraft 1.14.2 says [8])
// and stops when the Java is not on that list, unless "Skip Java compatibility
// check" is on. It says why only in its own console window, which Havi Hub
// keeps closed, and then quits: the game never starts and nothing on disk
// tells why. So Havi Hub makes the same check itself: before the start, to
// pick a Java the engine accepts (javainstall.js), and after a start that
// failed, to say why in the console (gameconsole.js). Java itself refusing
// the Java arguments (an option of a newer Java) says so only there too:
// after a failed start, that Java is tried with them.
const fsp = require('node:fs/promises');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { IniFile, qtBool: on } = require('../util/ini');
const { majorAt } = require('../java');
const { exists } = require('../util/fsx');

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

// The Java arguments the engine passes: the profile's own, or the launcher-wide
// ones (own: whose), split as a command line splits them
function effectiveJvmArgs(icfg, gcfg) {
  const own = on(icfg.get('OverrideJavaArgs', false));
  const text = String((own ? icfg.get('JvmArgs', '') : gcfg && gcfg.get('JvmArgs', '')) || '');
  const args = [];
  for (const m of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) args.push(m[1] ?? m[2] ?? m[3]);
  return { args, own };
}

// The arguments a Java is tried with: only options that can't make it load
// code, run a command or write a file, and not the memory (8 GB touched for
// nothing). So no class to start nor place to load one from
// (-cp, -jar, a module path, a bare name), no agent, no file of more options
// and no property (-D: Java takes any of them). An option Java doesn't know
// is enough to make it stop.
const NOT_TRIED =
  /^-{1,2}(D|cp$|classpath|class-path|p$|m$|jar$|module(-path)?(=|$)|upgrade-module-path|patch-module|source|splash|javaagent|agentpath|agentlib|version:|jre)|^-X(ms|mx|ss|mn|log|run|bootclasspath|share:dump)|^-XX:[+-]AlwaysPreTouch$/i;
// (-XX:Name=value that names a file, a library or a command)
const NOT_TRIED_XX = /^-XX:(\w*(File|Path|Lib|Log|Archive|AOT|JVMCI|Dump|Command|Flags|Options|Record|OnError|OnOutOfMemory|Agent)\w*=|.*=.*[\\/])/i;
// options whose value is the next argument
const TAKES_VALUE = /^--(add-modules|limit-modules|add-opens|add-exports|add-reads|enable-native-access|illegal-native-access)$/;
function triedArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!/^-./.test(a) || NOT_TRIED.test(a) || NOT_TRIED_XX.test(a)) continue;
    if (!TAKES_VALUE.test(a)) out.push(a);
    else if (i + 1 < args.length && !/^[-@]/.test(args[i + 1])) out.push(a, args[++i]);
  }
  return out;
}

function runJava(java, argv) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    for (const k of ['JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS']) delete env[k];
    execFile(java, argv, { timeout: 20000, env, windowsHide: true, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => resolve(`${stderr || ''}\n${stdout || ''}`));
  });
}

// The option Java refuses, from what it printed (null: it didn't refuse one)
function refusedOption(out) {
  const m =
    /Unrecognized VM option '([^']+)'/.exec(out) ||
    /Unrecognized option: (\S+)/.exec(out) ||
    /Module (\S+) not found/.exec(out) ||
    /Improperly specified VM option '([^']+)'/.exec(out) ||
    /VM option '([^']+)' is (?:experimental|diagnostic) and must be enabled/.exec(out);
  return m ? m[1].replace(/^[+-]/, '').replace(/=.*$/, '') : null;
}

// Why the engine will refuse (or refused) to start this profile's Java, or null:
//   { kind: 'missing', java }                      the chosen Java is not there
//   { kind: 'incompatible', java, have, accepted } the engine's check says no
//   { kind: 'vmOption', java, have, option, own }  Java refuses an option of the
//     Java arguments (own: the profile's; otherwise the launcher-wide ones).
//     Found by starting that Java with them (only after a start that failed)
async function javaProblem(root, dataDir, { run = runJava } = {}) {
  const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
  const gcfg = dataDir ? await IniFile.load(path.join(dataDir, 'prismlauncher.cfg')) : null;
  const java = effectiveJavaPath(icfg, gcfg);
  if (!java) return null; // the engine looks for one itself
  if (!(await exists(java))) return { kind: 'missing', java };
  const have = await majorAt(java);
  if (!skipsJavaCheck(icfg, gcfg)) {
    const accepted = await acceptedJavaMajors(root, dataDir);
    if (accepted.length && have && !accepted.includes(have)) return { kind: 'incompatible', java, have, accepted };
  }
  const { args, own } = effectiveJvmArgs(icfg, gcfg);
  const tried = triedArgs(args);
  if (!tried.length) return null;
  const option = refusedOption(await run(java, [...tried, '-version']).catch(() => ''));
  return option ? { kind: 'vmOption', java, have: have || 0, option, own } : null;
}

// The Java arguments without the option Java refused (as refusedOption names
// it: UseZGC for -XX:+UseZGC, a module for --add-modules, --enable-preview…)
function withoutOption(args, option) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const xx = /^-XX:[+-]?([^=]+)(=.*)?$/.exec(a);
    if (xx && xx[1] === option) continue;
    if (a === option || a.startsWith(`${option}=`)) continue;
    // a module: out of --add-modules's list, and the option gone with its list
    const joined = /^--add-modules=(.*)$/.exec(a);
    if (a === '--add-modules' || joined) {
      const list = joined ? joined[1] : args[i + 1] || '';
      if (!joined) i++;
      const left = list.split(',').filter((m) => m && m !== option);
      if (left.length) out.push(...(joined ? [`--add-modules=${left.join(',')}`] : ['--add-modules', left.join(',')]));
      continue;
    }
    out.push(a);
  }
  return out;
}

// The arguments as one line again (quoted where they have spaces)
const joinArgs = (args) => args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');

// A profile that didn't start because Java refused an option of its Java
// arguments: the option out of them, and again until Java takes them all
// (at most 5). The launcher-wide arguments stay as they are: the profile gets
// its own, the same without that option. Returns the options taken out ([]
// when none), with whose they were (own).
async function dropRefusedOptions(root, dataDir, { run = runJava, max = 5 } = {}) {
  const removed = [];
  let own = true;
  for (let i = 0; i < max; i++) {
    const why = await javaProblem(root, dataDir, { run });
    if (!why || why.kind !== 'vmOption') break;
    const file = path.join(root, 'instance.cfg');
    const icfg = await IniFile.load(file);
    const gcfg = dataDir ? await IniFile.load(path.join(dataDir, 'prismlauncher.cfg')) : null;
    const { args } = effectiveJvmArgs(icfg, gcfg);
    const left = withoutOption(args, why.option);
    if (left.length === args.length) break; // (not one Havi Hub can find in them)
    if (!why.own) own = false;
    await IniFile.edit(file, (cfg) => {
      cfg.set('OverrideJavaArgs', true);
      cfg.set('JvmArgs', joinArgs(left));
    });
    removed.push(why.option);
  }
  return { removed, own };
}

module.exports = { acceptedJavaMajors, skipsJavaCheck, effectiveJavaPath, effectiveJvmArgs, triedArgs, javaProblem, withoutOption, dropRefusedOptions };
