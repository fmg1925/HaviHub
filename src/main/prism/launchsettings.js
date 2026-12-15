// Settings of a profile that make this computer run something when the game
// starts, besides the game and its mods: its commands, a Java of its own,
// Java arguments and environment variables that load other programs into
// Java, and native libraries. A profile someone else exported (a Prism .zip)
// can bring them, and nothing in the window would show it: Havi Hub lists
// them before importing such a profile and the person chooses whether they
// stay (main.js, instances.import).
const { parseEnv, serializeEnv } = require('../../shared/envvars');
const { stripSandbox } = require('../sandbox');

const COMMANDS = ['PreLaunchCommand', 'WrapperCommand', 'PostExitCommand'];
// Java options that load or run another program, or that read more options
// from a file where any of these could be (-XX:VMOptionsFile, -XX:Flags, an
// @file of arguments): at the start of an argument, quoted or not (the
// engine takes the quotes away). -Xrun is the old way to give an -agentlib.
const RISKY_JVM = /(^|[\s"'])(-javaagent|-agentpath|-agentlib|-Xrun|-XX:OnError|-XX:OnOutOfMemoryError|-XX:VMOptionsFile|-XX:Flags|-Xbootclasspath|@(?=[^\s"']))/i;
// variables that make Java or the system load another program
// (graphics drivers and layers, character set modules and the shell's start
// file load a library or a script too, and the variables of a profile reach
// the sandbox's own script, which runs outside it)
const RISKY_ENV =
  /^(LD_PRELOAD|LD_LIBRARY_PATH|LD_AUDIT|DYLD_\w+|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|PATH|GCONV_PATH|BASH_ENV|ENV|LIBGL_DRIVERS_PATH|LIBVA_DRIVERS_PATH|GBM_BACKENDS_PATH|VK_ICD_FILENAMES|VK_DRIVER_FILES|VK_ADD_DRIVER_FILES|VK_LAYER_PATH|VK_ADD_LAYER_PATH|__EGL_VENDOR_LIBRARY_FILENAMES|__EGL_VENDOR_LIBRARY_DIRS|GIO_EXTRA_MODULES|GTK_PATH|GTK_MODULES)$/i;
const LIBRARIES = ['CustomGLFWPath', 'CustomOpenALPath'];

const isOn = (cfg, key) => String(cfg.get(key, '')) === 'true';
// (the wrapper command without Havi Hub's game sandbox in front, sandbox.js)
const valueOf = (cfg, key) => {
  const v = cfg.get(key, '');
  const s = v === undefined || v === null ? '' : String(v).trim();
  return key === 'WrapperCommand' ? stripSandbox(s) : s;
};

// [{ key, value }]: what in this instance.cfg would run something
function riskyLaunchSettings(cfg) {
  const found = [];
  if (isOn(cfg, 'OverrideCommands')) for (const key of COMMANDS) if (valueOf(cfg, key)) found.push({ key, value: valueOf(cfg, key) });
  if (isOn(cfg, 'OverrideJavaLocation') && !isOn(cfg, 'AutomaticJava') && valueOf(cfg, 'JavaPath')) found.push({ key: 'JavaPath', value: valueOf(cfg, 'JavaPath') });
  if (isOn(cfg, 'OverrideJavaArgs') && RISKY_JVM.test(valueOf(cfg, 'JvmArgs'))) found.push({ key: 'JvmArgs', value: valueOf(cfg, 'JvmArgs') });
  if (isOn(cfg, 'OverrideEnv')) for (const r of parseEnv(valueOf(cfg, 'Env'))) if (RISKY_ENV.test(r.name)) found.push({ key: `Env ${r.name}`, value: r.value });
  if (isOn(cfg, 'OverrideNativeWorkarounds')) for (const key of LIBRARIES) if (valueOf(cfg, key)) found.push({ key, value: valueOf(cfg, key) });
  return found;
}

// Java options that load code into Java besides the game and its mods
// (agents, a boot class path) or run a command: what a game in the sandbox
// may not start with, in its Java arguments or in the variables Java reads
// them from. The sandbox doesn't count on Java's Security Manager to hold
// them back: it is deprecated (JEP 411) and gone from Java 24 (JEP 486), and
// an agent runs before it anyway.
const AGENT_ENV = /^(JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS)$/i;
const RISKY_JVM_ALL = new RegExp(RISKY_JVM.source, 'gi');

// [{ key, value }]: such options in what this profile starts with (its own
// settings, or the general ones it uses: icfg instance.cfg, gcfg the engine's
// prismlauncher.cfg). value: the options found, not the whole setting
function javaAgents(icfg, gcfg) {
  const on = (cfg, key) => String(cfg.get(key, '')) === 'true';
  const pick = (key, override) => String((on(icfg, override) ? icfg.get(key, '') : gcfg.get(key, '')) || '');
  const found = [];
  // (an @file of arguments shows as "@…")
  const options = (text) => [...String(text).matchAll(RISKY_JVM_ALL)].map((m) => (m[2] === '@' ? '@…' : m[2]));
  const args = pick('JvmArgs', 'OverrideJavaArgs');
  for (const o of new Set(options(args))) found.push({ key: 'JvmArgs', value: o });
  for (const r of parseEnv(pick('Env', 'OverrideEnv'))) {
    if (!AGENT_ENV.test(r.name)) continue;
    for (const o of new Set(options(r.value))) found.push({ key: `Env ${r.name}`, value: o });
  }
  return found;
}

// Takes them out; the rest of the profile's settings stay. Returns how many.
function dropLaunchSettings(cfg) {
  const found = riskyLaunchSettings(cfg);
  if (!found.length) return 0;
  const keys = new Set(found.map((f) => f.key));
  for (const key of COMMANDS) cfg.remove(key);
  cfg.set('OverrideCommands', false);
  if (keys.has('JavaPath')) {
    cfg.remove('JavaPath');
    cfg.set('OverrideJavaLocation', false);
  }
  if (keys.has('JvmArgs')) {
    cfg.remove('JvmArgs');
    cfg.set('OverrideJavaArgs', false);
  }
  if ([...keys].some((k) => k.startsWith('Env '))) cfg.set('Env', serializeEnv(parseEnv(valueOf(cfg, 'Env')).filter((r) => !RISKY_ENV.test(r.name))));
  for (const key of LIBRARIES) if (keys.has(key)) cfg.remove(key);
  return found.length;
}

// What a profile shared as a Prism .zip would take of this computer: all of
// the above, and every environment variable (they often hold tokens or
// paths of this computer). Left out of the export unless the person chooses.
function personalSettings(cfg) {
  const found = riskyLaunchSettings(cfg);
  if (isOn(cfg, 'OverrideEnv')) for (const r of parseEnv(valueOf(cfg, 'Env'))) if (!found.some((f) => f.key === `Env ${r.name}`)) found.push({ key: `Env ${r.name}`, value: r.value });
  return found;
}

function dropPersonalSettings(cfg) {
  const n = personalSettings(cfg).length;
  if (!n) return 0;
  dropLaunchSettings(cfg);
  cfg.remove('Env');
  cfg.set('OverrideEnv', false);
  return n;
}

module.exports = { riskyLaunchSettings, dropLaunchSettings, personalSettings, dropPersonalSettings, javaAgents, RISKY_JVM };
