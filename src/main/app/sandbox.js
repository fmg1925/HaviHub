// The game sandbox (../sandbox.js) for this copy of Havi Hub: whether this
// computer can make it, what each game may reach, and the engine's wrapper
// command before each start.
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const sandbox = require('../sandbox');
const { IniFile } = require('../util/ini');
const { UserError } = require('../../shared/usertext');
const { javaAgents } = require('../prism/launchsettings');
const forge = require('../prism/forgeinstall');
const { effectiveJavaPath } = require('../prism/javacheck');
const { findJavas } = require('../java');
const state = require('./state');
const { engineDir } = require('./system');

// the Windows helper: next to Havi Hub's other resources, or built in the repository
function helperExe() {
  const list = app.isPackaged ? [path.join(process.resourcesPath, 'havihub-sandbox.exe')] : [path.join(__dirname, '..', 'build', 'helper', 'havihub-sandbox.exe'), path.join(__dirname, '..', '..', '..', 'build', 'helper', 'havihub-sandbox.exe')];
  return list.find((p) => fs.existsSync(p)) || '';
}

const settingsNow = () => sandbox.settingsOf(state.config && state.config.get());

// Whether the sandbox can be made here. Linux: checked once per session (and
// again when the settings page asks).
let linuxCheck = null;
async function status({ fresh = false } = {}) {
  const platform = process.platform;
  if (!sandbox.supported(platform)) return { supported: false, available: false, platform };
  if (platform === 'win32') {
    const exe = helperExe();
    return { supported: true, available: Boolean(exe), platform, reason: exe ? '' : 'missing' };
  }
  if (fresh || !linuxCheck) linuxCheck = sandbox.checkLinux();
  const r = await linuxCheck;
  return { supported: true, available: r.ok, platform, reason: r.ok ? '' : r.reason, detail: r.detail || '', install: r.ok ? '' : sandbox.bwrapInstallCommand() };
}

// The error shown when a game should start sandboxed and can't be
function unavailableError(st) {
  let e;
  if (st.platform === 'win32') e = new UserError('Falta el programa que aísla el juego (havihub-sandbox.exe). Reinstala Havi Hub o desactiva el aislamiento en Ajustes → Privacidad.');
  else if (st.reason === 'missing') e = new UserError('El aislamiento del juego necesita bubblewrap, que no está instalado. Instálalo con: {cmd} (o desactiva el aislamiento en Ajustes → Privacidad).', { cmd: sandbox.bwrapInstallCommand() });
  else if (/namespace|uid map|operation not permitted|permission denied/i.test(st.detail || ''))
    e = new UserError('Este sistema no deja que bubblewrap cree su espacio aislado ({detail}). Suele pasar cuando los espacios de nombres de usuario están desactivados (kernel.unprivileged_userns_clone o user.max_user_namespaces en 0) o los limita AppArmor (Ubuntu 23.10 o más nuevo: kernel.apparmor_restrict_unprivileged_userns). Mientras tanto, puedes desactivar el aislamiento en Ajustes → Privacidad.', { detail: st.detail });
  else e = new UserError('Este sistema no permite que bubblewrap aísle el juego ({detail}). Desactiva el aislamiento en Ajustes → Privacidad.', { detail: st.detail || '?' });
  e.code = 'SANDBOX_UNAVAILABLE';
  return e;
}

// The prefix for the engine's wrapper command: '' when the sandbox is off.
// Writes the Linux launcher script or the Windows policy into
// <userData>/sandbox (a folder no game can reach). id: the profile about to
// start (what its mods may use is looked at again: sandbox-perms.js).
async function wrapperFor(exe, { id } = {}) {
  const s = settingsNow();
  if (!s.enabled || !state.ctx || !sandbox.supported()) return '';
  // (a folder that holds Havi Hub's own data is never given, however it got there)
  s.folders = s.folders.filter((f) => {
    try {
      checkFolder(f.path);
      return true;
    } catch {
      return false;
    }
  });
  const st = await status();
  if (!st.available) throw unavailableError(st);
  // servers and LAN without web pages: Linux only (Landlock, ../sandbox.js)
  if (sandbox.netModeOf(s, id) === 'games' && process.platform !== 'linux') {
    const e = new UserError('Dejar al juego sin páginas web (solo servidores y LAN) solo funciona en Linux. Elige otra opción de red en Ajustes → Privacidad o en las opciones del perfil.');
    e.code = 'SANDBOX_UNAVAILABLE';
    throw e;
  }
  const dataDir = state.ctx.dataDir;
  const dirs = await state.ctx.dirs().catch(() => ({}));
  const paths = sandbox.allowedPaths({ dataDir, engineExe: exe, ownEngineDir: engineDir(), downloadsDir: downloadsDir(dirs), settings: s });
  const assetsDir = path.join(dataDir, 'assets');
  // the place where each game gets its own skins folder must exist (Linux),
  // and the one it may write must exist to be given (Windows)
  await fsp.mkdir(path.join(assetsDir, 'skins'), { recursive: true }).catch(() => {});
  const dir = path.join(app.getPath('userData'), 'sandbox');
  return sandbox.writeSandbox({
    dir,
    grants: await require('./sandbox-perms')
      .grantsByProfile(id)
      .catch(() => ({})),
    helperExe: helperExe(),
    bwrap: process.platform === 'linux' ? (await status()).bwrap || sandbox.findBwrap() : undefined,
    settings: s,
    paths,
    assetsDir,
    protect: [app.getPath('userData'), dataDir, engineDir()].filter(Boolean),
    // (Havi Hub's performance meter: the only Java agent a sandboxed game may have, app/bench.js)
    benchDir: path.join(dataDir, 'libraries', 'havihub'),
  });
}

function downloadsDir(dirs) {
  try {
    return (dirs && dirs.downloadsDir) || app.getPath('downloads');
  } catch {
    return '';
  }
}

// A profile with its own commands (Opciones del perfil → Comandos
// personalizados) replaces the app-wide wrapper command, sandbox included:
// the sandbox goes in front of the profile's own wrapper too.
async function applyToInstance(root, prefix) {
  const file = path.join(root, 'instance.cfg');
  const cfg = await IniFile.load(file);
  const overrides = String(cfg.get('OverrideCommands', '')) === 'true';
  const current = String(cfg.get('WrapperCommand', '') || '');
  const want = overrides ? sandbox.withSandbox(current, prefix) : sandbox.stripSandbox(current);
  if (want === current) return;
  if (want) cfg.set('WrapperCommand', want);
  else cfg.remove('WrapperCommand');
  await cfg.save(file);
}

// A sandboxed game doesn't start with a Java agent (-javaagent, -agentpath,
// -agentlib), a boot class path or a command to run on errors, in its Java
// arguments or in the variables Java reads them from (launchsettings.js):
// code that isn't one of its mods, which nothing checks, and -agentlib:jdwp
// lets anyone who reaches its port take the game over. A profile taken out
// of the sandbox (or the sandbox off) starts as it is. (Havi Hub's own
// performance meter goes in a variable of the start only, app/bench.js.)
async function checkJavaAgents(id, root) {
  const s = settingsNow();
  if (!id || !root || !s.enabled || !sandbox.supported() || s.off.includes(id) || !state.ctx) return;
  const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
  const gcfg = await IniFile.load(path.join(state.ctx.dataDir, 'prismlauncher.cfg'));
  const found = javaAgents(icfg, gcfg);
  if (!found.length) return;
  const own = found.some((f) => (f.key === 'JvmArgs' ? String(icfg.get('OverrideJavaArgs', '')) === 'true' : String(icfg.get('OverrideEnv', '')) === 'true'));
  const options = [...new Set(found.map((f) => f.value))].join(', ');
  const e = own
    ? new UserError('El juego se iniciaría con {options}: cargan en Java código que no es un mod, o ejecutan comandos, y el aislamiento no lo permite. Quítalo de los argumentos de Java o de las variables de entorno en Opciones del perfil (Java y memoria, Al iniciar), o abre este perfil sin aislamiento en Opciones del perfil → Al iniciar.', { options })
    : new UserError('El juego se iniciaría con {options}: cargan en Java código que no es un mod, o ejecutan comandos, y el aislamiento no lo permite. Quítalo de los argumentos o de las variables de entorno en Ajustes → Java y memoria, o abre este perfil sin aislamiento en Opciones del perfil → Al iniciar.', { options });
  e.code = 'JAVA_AGENT';
  throw e;
}

// Forge's install step for a game that starts in the sandbox (Forge and
// NeoForge through ForgeWrapper, prism/forgeinstall.js): the file the
// sandbox's script reads for the profile (Linux: it does the step when the
// engine has just downloaded what it needs), and the step itself, now, when
// what it needs is already there (Windows, where the helper can't do it).
// null when there was nothing to do, else { ok, output }.
async function forgeBeforeLaunch(id, root) {
  if (!id || !root || !state.ctx) return null;
  const s = settingsNow();
  const dir = path.join(app.getPath('userData'), 'sandbox', sandbox.FORGE_DIR);
  const file = path.join(dir, path.basename(root));
  const sandboxed = s.enabled && sandbox.supported() && !s.off.includes(id);
  const setup = sandboxed ? await forge.forgeSetupOf(root, state.ctx.dataDir) : null;
  if (!setup) {
    await fsp.rm(file, { force: true }).catch(() => {});
    return null;
  }
  const java = await javaForForge(root);
  await forge.writeRunner(dir);
  if (process.platform === 'linux') {
    const text = forge.scriptFile({ java: java || '', classDir: dir, setup });
    // (one path a line: a path with a line break in it can't be written so)
    if (text.split('\n').length === 8) await fsp.writeFile(file, text, { mode: 0o600 });
  }
  if (!java || !(await forge.needsInstall(setup))) return null;
  return forge.runInstall(setup, { java, classDir: dir });
}

// The Java for it: the profile's own (any from 8 on runs Forge's installer),
// else the newest one found on this computer. java, not javaw (Windows).
async function javaForForge(root) {
  const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
  const gcfg = await IniFile.load(path.join(state.ctx.dataDir, 'prismlauncher.cfg'));
  let java = effectiveJavaPath(icfg, gcfg);
  if (!java || !fs.existsSync(java)) {
    const found = await findJavas().catch(() => []);
    java = found.length ? found[0].path : '';
  }
  const plain = java.replace(/javaw\.exe$/i, 'java.exe');
  return plain !== java && fs.existsSync(plain) ? plain : java;
}

// The folders a person can add: never one that holds Havi Hub's own data
// (accounts, settings) or the engine.
function checkFolder(dir) {
  if (!dir || !path.isAbsolute(dir)) throw new UserError('Elige una carpeta.');
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const own = [app.getPath('userData'), state.ctx && state.ctx.dataDir, engineDir()].filter(Boolean);
  // Compared both as written and through links, so a link to them is no way in.
  const pairs = own.flatMap((o) => [[path.resolve(o), path.resolve(dir)], [real(o), real(dir)]]);
  for (const [o, d] of pairs) {
    if (o === d || sandbox.isInside(o, d)) throw new UserError('Esa carpeta contiene los datos de Havi Hub (tus cuentas y ajustes): el juego no puede tener acceso a ella.');
  }
  return path.resolve(dir);
}

module.exports = { status, wrapperFor, applyToInstance, checkFolder, checkJavaAgents, forgeBeforeLaunch, helperExe, unavailableError };
