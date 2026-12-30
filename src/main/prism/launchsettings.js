// Settings of a profile that make this computer run something when the game
// starts, besides the game and its mods: its commands, a Java of its own,
// Java arguments and environment variables that load other programs into
// Java, and native libraries. A profile someone else exported (a Prism .zip)
// can bring them, and nothing in the window would show it: Havi Hub lists
// them before importing such a profile and the person chooses whether they
// stay (main.js, instances.import).
const { parseEnv, serializeEnv } = require('../../shared/envvars');
const { stripSandbox } = require('../sandbox');
const { IniFile, qtBool, asText } = require('../util/ini');
const { safeRelPath } = require('../util/safepath');

const COMMANDS = ['PreLoadCommand', 'PreLaunchCommand', 'WrapperCommand', 'PostExitCommand'];
// each setting's name in older launchers, which the engine still reads when
// the new one isn't in the file
const OLD_NAMES = { OverrideCommands: 'OverrideLaunchCmd', PreLoadCommand: 'PreLoadCmd', PreLaunchCommand: 'PreLaunchCmd', WrapperCommand: 'WrapperCmd', PostExitCommand: 'PostExitCmd' };
// every name a profile's commands can be under
const COMMAND_KEYS = [...COMMANDS, ...COMMANDS.map((k) => OLD_NAMES[k])];
// Java options that load or run another program, or that read more options
// from a file where any of these could be (-XX:VMOptionsFile, -XX:Flags, an
// @file of arguments): at the start of an argument, quoted or not (the
// engine takes the quotes away). -Xrun is the old way to give an -agentlib.
const RISKY_JVM = /(^|[\s"'])(-javaagent|-agentpath|-agentlib|-Xrun|-XX:OnError|-XX:OnOutOfMemoryError|-XX:VMOptionsFile|-XX:Flags|-Xbootclasspath|@(?=[^\s"']))/i;
// variables that make Java or the system load another program (graphics
// drivers and layers, character set modules and the shell's start file load a
// library or a script too), that say which programs open a link or a folder,
// or that say which profile starts and where it is (INST_*), which the
// sandbox goes by
const WINDOWS_ENV = 'SystemRoot|windir|SystemDrive|ComSpec|PATHEXT|ProgramFiles.*|ProgramW6432|ProgramData|ALLUSERSPROFILE|CommonProgram.*|COR_\\w+|CORECLR_\\w+|DOTNET_\\w+|COMPLUS_\\w+|__COMPAT_LAYER';
const RISKY_ENV = new RegExp(
  `^(${[
    'LD_\\w+|DYLD_\\w+|GCONV_PATH|LOCPATH|PATH|HOME',
    'JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS',
    'BASH_ENV|ENV|SHELLOPTS|BASHOPTS|PS4|BASH_FUNC_.*',
    'LIBGL_DRIVERS_PATH|LIBVA_DRIVERS_PATH|GBM_BACKENDS_PATH|VK_ICD_FILENAMES|VK_DRIVER_FILES|VK_ADD_DRIVER_FILES|VK_LAYER_PATH|VK_ADD_LAYER_PATH|__EGL_VENDOR_LIBRARY_FILENAMES|__EGL_VENDOR_LIBRARY_DIRS',
    'GIO_EXTRA_MODULES|GIO_MODULE_DIR|GTK_PATH|GTK_MODULES|GTK3_MODULES|QT_PLUGIN_PATH|QT_QPA_PLATFORM_PLUGIN_PATH|QML2?_IMPORT_PATH',
    'PIPEWIRE_CONFIG_\\w+|PIPEWIRE_MODULE_DIR|SPA_PLUGIN_DIR|SPA_DATA_DIR|ALSA_PLUGIN_DIR|ALSA_CONFIG_\\w+|PULSE_SERVER',
    'BROWSER|XDG_(DATA|CONFIG)_(HOME|DIRS)|XDG_RUNTIME_DIR|PERL5LIB|PERL5OPT|PERL5DB|PYTHON\\w+',
    // (Windows: where its own programs are, and what .NET loads)
    WINDOWS_ENV,
    'INST_\\w*',
  ].join('|')})$`,
  'i',
);
// (a name with "=" in it is another variable by the time a program reads it)
const isRiskyEnv = (name) => name.includes('=') || RISKY_ENV.test(name.trim());
const LIBRARIES = ['CustomGLFWPath', 'CustomOpenALPath'];

const isOn = (cfg, key) => qtBool(cfg.get(key, '')) || Boolean(OLD_NAMES[key] && qtBool(cfg.get(OLD_NAMES[key], '')));
// (the wrapper command without Havi Hub's game sandbox in front, sandbox.js)
const valueOf = (cfg, key) => {
  const s = asText(cfg.get(key, '')).trim();
  return key === 'WrapperCommand' || key === OLD_NAMES.WrapperCommand ? stripSandbox(s) : s;
};

// A profile's variables, or null when they can't be read: the engine may
// still understand something there that Havi Hub doesn't
function envOf(cfg) {
  const text = asText(cfg.get('Env', '')).replace(/^\uFEFF/, '');
  if (!text.trim()) return [];
  try {
    const obj = JSON.parse(text);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? parseEnv(text) : null;
  } catch {
    return null;
  }
}

// Java arguments as Java gets them: the engine takes the quotes away, also
// in the middle of an argument
const unquoted = (text) => String(text).replace(/["'\\]/g, '');
const isRiskyJvm = (text) => RISKY_JVM.test(text) || RISKY_JVM.test(unquoted(text));

// [{ key, value }]: what in this instance.cfg would run something
function riskyLaunchSettings(cfg) {
  const found = [];
  if (isOn(cfg, 'OverrideCommands')) for (const key of COMMAND_KEYS) if (valueOf(cfg, key)) found.push({ key, value: valueOf(cfg, key) });
  if (isOn(cfg, 'OverrideJavaLocation') && !isOn(cfg, 'AutomaticJava') && valueOf(cfg, 'JavaPath')) found.push({ key: 'JavaPath', value: valueOf(cfg, 'JavaPath') });
  if (isOn(cfg, 'OverrideJavaArgs') && isRiskyJvm(valueOf(cfg, 'JvmArgs'))) found.push({ key: 'JvmArgs', value: valueOf(cfg, 'JvmArgs') });
  if (isOn(cfg, 'OverrideEnv')) {
    const env = envOf(cfg);
    if (!env) found.push({ key: 'Env', value: valueOf(cfg, 'Env') });
    else for (const r of env) if (isRiskyEnv(r.name)) found.push({ key: `Env ${r.name}`, value: r.value });
  }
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
  const found = [];
  // (an @file of arguments shows as "@…")
  const options = (text) => [text, unquoted(text)].flatMap((t) => [...t.matchAll(RISKY_JVM_ALL)].map((m) => (m[2] === '@' ? '@…' : m[2])));
  const args = asText((isOn(icfg, 'OverrideJavaArgs') ? icfg : gcfg).get('JvmArgs', ''));
  for (const o of new Set(options(args))) found.push({ key: 'JvmArgs', value: o });
  for (const r of envOf(isOn(icfg, 'OverrideEnv') ? icfg : gcfg) || []) {
    if (!AGENT_ENV.test(r.name)) continue;
    for (const o of new Set(options(r.value))) found.push({ key: `Env ${r.name}`, value: o });
  }
  return found;
}

// The variables that what makes the sandbox (a script and the system's programs
// on Linux, Havi Hub's helper on Windows) goes by itself: a profile doesn't start
// with one of its own. Those that name libraries and programs may be there when
// they only name the system's own (a memory allocator, GameMode…).
// (PATH: the script goes by Havi Hub's, sandbox.js)
const OUTSIDE_ENV = /^(LD_PRELOAD|LD_AUDIT|LD_LIBRARY_PATH|GCONV_PATH|LOCPATH|BASH_ENV|SHELLOPTS|BASHOPTS|PS4|BASH_FUNC_.*|PIPEWIRE_CONFIG_\w+|PIPEWIRE_MODULE_DIR|SPA_PLUGIN_DIR|BROWSER)$/;
const OUTSIDE_WINDOWS = new RegExp(`^(${WINDOWS_ENV})$`, 'i');
const SYSTEM_DIR = /^\/(usr|lib|lib32|lib64|libx32|bin|sbin|opt|nix|gnu|run\/current-system|run\/opengl-driver|run\/opengl-driver-32)(\/|$)/;
function onlySystem(name, value) {
  const bare = /^(LD_PRELOAD|LD_AUDIT|BROWSER)$/.test(name);
  if (name === 'BROWSER' && /\s/.test(value)) return false; // (a command with its arguments)
  const parts = bare ? value.split(/[:\s]+/).filter(Boolean) : value.split(':');
  // (an empty folder in a list is the current one: the game's)
  return parts.every((p) => (p.includes('/') ? SYSTEM_DIR.test(p) && !/(^|\/)\.\.(\/|$)/.test(p) : bare));
}

// [{ key, value, own }]: the variables this profile starts with (its own, or
// the general ones it uses) that a sandboxed game can't start with
function outsideEnv(icfg, gcfg, platform = process.platform) {
  const own = isOn(icfg, 'OverrideEnv');
  const found = [];
  for (const r of envOf(own ? icfg : gcfg) || []) {
    const name = r.name.split('=')[0].trim();
    const value = r.name.includes('=') ? `${r.name.slice(r.name.indexOf('=') + 1)}=${r.value}` : r.value;
    if (/^INST_/i.test(name) || (platform === 'linux' && OUTSIDE_ENV.test(name) && value && !onlySystem(name, value)) || (platform === 'win32' && OUTSIDE_WINDOWS.test(name))) found.push({ key: name, value, own });
  }
  return found;
}

// Takes them out; the rest of the profile's settings stay, and so do the ones
// in except. Returns how many.
function dropLaunchSettings(cfg, { except = [] } = {}) {
  const found = riskyLaunchSettings(cfg).filter((f) => !except.includes(f.key));
  if (!found.length) return 0;
  const keys = new Set(found.map((f) => f.key));
  for (const key of [...COMMAND_KEYS, OLD_NAMES.OverrideCommands]) cfg.remove(key);
  cfg.set('OverrideCommands', false);
  if (keys.has('JavaPath')) {
    cfg.remove('JavaPath');
    cfg.set('OverrideJavaLocation', false);
  }
  if (keys.has('JvmArgs')) {
    cfg.remove('JvmArgs');
    cfg.set('OverrideJavaArgs', false);
  }
  if ([...keys].some((k) => /^Env( |$)/.test(k))) cfg.set('Env', serializeEnv((envOf(cfg) || []).filter((r) => !isRiskyEnv(r.name))));
  for (const key of LIBRARIES) if (keys.has(key)) cfg.remove(key);
  return found.length;
}

// The profile's folder of data packs for every world, in its game folder: the
// one its settings name, when they are on and it is a folder in there
function globalDataPacks(cfg) {
  return (qtBool(cfg.get('GlobalDataPacksEnabled', '')) && safeRelPath(asText(cfg.get('GlobalDataPacksPath', '')))) || 'datapacks';
}

// The settings of a profile someone else made, as they come in: written the
// way they were read (IniFile.tidy), so the engine reads the same ones,
// without a folder of data packs out of its own, nor a Java that a launcher
// chose by itself on another computer (it is chosen again on this one).
// OverrideJava is the old switch of both Java settings, which have one each now.
function settleImported(cfg) {
  cfg.tidy();
  cfg.remove('OverrideJava');
  const packs = asText(cfg.get('GlobalDataPacksPath', ''));
  if (packs && !safeRelPath(packs)) {
    cfg.remove('GlobalDataPacksPath');
    cfg.set('GlobalDataPacksEnabled', false);
  }
  // (the sandbox of the computer it comes from: each one puts its own)
  const wrapper = asText(cfg.get('WrapperCommand', ''));
  if (stripSandbox(wrapper) !== wrapper) cfg.set('WrapperCommand', stripSandbox(wrapper));
  // (whether what its mods do is watched is chosen here, never by who made it: activity.js)
  cfg.remove('HaviHubActivity');
  if (isOn(cfg, 'OverrideJavaLocation') && isOn(cfg, 'AutomaticJava') && valueOf(cfg, 'JavaPath')) {
    cfg.remove('JavaPath');
    cfg.set('OverrideJavaLocation', false);
  }
}

// The text of an instance.cfg to put back (a modpack update that is undone)
// over the one there now: as it is, unless it would run something the profile
// doesn't have now. An update never changes that, so it isn't the profile's.
function restoredSettings(text, now) {
  const cfg = new IniFile(text);
  const all = (c) => [...riskyLaunchSettings(c), ...(isOn(c, 'OverrideJavaLocation') ? [{ key: 'JavaPath', value: valueOf(c, 'JavaPath') }] : [])].filter((f) => f.value).map((f) => `${f.key}=${f.value}`);
  const odd = cfg.tidy() && !cfg.old; // (an older launcher's is read here as the engine reads it)
  const has = new Set(all(now));
  if (all(cfg).every((f) => has.has(f))) return odd ? cfg.toString() : text;
  settleImported(cfg);
  dropLaunchSettings(cfg);
  return cfg.toString();
}

// What a profile shared as a Prism .zip would take of this computer: all of
// the above, and every environment variable (they often hold tokens or
// paths of this computer). Left out of the export unless the person chooses.
function personalSettings(cfg) {
  const found = riskyLaunchSettings(cfg);
  if (isOn(cfg, 'OverrideEnv')) for (const r of envOf(cfg) || []) if (!found.some((f) => f.key === `Env ${r.name}`)) found.push({ key: `Env ${r.name}`, value: r.value });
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

// What is of the person and never goes in a shared profile, whatever is chosen:
// the account it is played with, and their notes. True if there was something
const OWN_KEYS = ['useaccountforinstance', 'instanceaccountid', 'notes'];
function dropOwn(cfg) {
  const own = [...cfg.entries()].map((e) => e.key).filter((k) => OWN_KEYS.includes(k.toLowerCase()));
  for (const k of own) cfg.remove(k);
  return own.length > 0;
}

// Whether, and with what, a profile replaces the general commands
const ownCommands = (cfg) => isOn(cfg, 'OverrideCommands');
const ownWrapper = (cfg) => asText(cfg.get('WrapperCommand', cfg.get(OLD_NAMES.WrapperCommand, '')));

module.exports = { riskyLaunchSettings, dropLaunchSettings, settleImported, restoredSettings, personalSettings, dropPersonalSettings, dropOwn, javaAgents, outsideEnv, globalDataPacks, ownCommands, ownWrapper, isRiskyEnv, COMMAND_KEYS, RISKY_JVM };
