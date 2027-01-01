// The game sandbox (../sandbox.js) for this copy of Havi Hub: whether this
// computer can make it, what each game may reach, and the engine's wrapper
// command before each start.
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const sandbox = require('../sandbox');
const { IniFile, qtBool } = require('../util/ini');
const { UserError } = require('../../shared/usertext');
const { javaAgents, outsideEnv, ownCommands, ownWrapper } = require('../prism/launchsettings');
const forge = require('../prism/forgeinstall');
const { effectiveJavaPath } = require('../prism/javacheck');
const { findJavas } = require('../java');
const state = require('./state');
const { ownDir, engineDir, selfCommand } = require('./system');
const { gameDirOf } = require('../prism/instances');

// the Windows helper: next to Havi Hub's other resources, or built in the repository
function helperExe() {
  const list = app.isPackaged ? [path.join(process.resourcesPath, 'havihub-sandbox.exe')] : [path.join(__dirname, '..', 'build', 'helper', 'havihub-sandbox.exe'), path.join(__dirname, '..', '..', '..', 'build', 'helper', 'havihub-sandbox.exe')];
  return list.find((p) => fs.existsSync(p)) || '';
}

const settingsNow = () => sandbox.settingsOf(state.config && state.config.get());

// Whether the sandbox can be made here. Linux: checked once per session, and
// again while it can't (the person installs what the error says and plays), or
// when the settings page asks.
let linuxCheck = null;
// The AppImage starts without Chromium's own sandbox (the one around the web
// pages shown inside Havi Hub) where the system doesn't let programs make one
const pagesOpen = () => app.isPackaged && process.platform === 'linux' && Boolean(process.env.APPIMAGE) && app.commandLine.hasSwitch('no-sandbox');

async function status({ fresh = false } = {}) {
  const platform = process.platform;
  if (!sandbox.supported(platform)) return { supported: false, available: false, platform };
  if (platform === 'win32') {
    const exe = helperExe();
    return { supported: true, available: Boolean(exe), platform, reason: exe ? '' : 'missing' };
  }
  if (fresh || !linuxCheck) linuxCheck = sandbox.checkLinux();
  const r = await linuxCheck;
  if (!r.ok) linuxCheck = null;
  return { supported: true, available: r.ok, platform, reason: r.ok ? '' : r.reason, detail: r.detail || '', install: r.ok ? '' : sandbox.bwrapInstallCommand(), pages: !pagesOpen() };
}

// The error shown when a game should start sandboxed and can't be
function unavailableError(st) {
  let e;
  if (st.platform === 'win32') e = new UserError('Falta el programa que aísla el juego (havihub-sandbox.exe). Reinstala Havi Hub o desactiva el aislamiento en Ajustes → Privacidad.');
  else if (st.reason === 'missing') e = new UserError('El aislamiento del juego necesita bubblewrap, que no está instalado. Instálalo con: {cmd} (o desactiva el aislamiento en Ajustes → Privacidad).', { cmd: sandbox.bwrapInstallCommand() });
  else if (/namespace|uid map|operation not permitted|permission denied/i.test(st.detail || ''))
    e = new UserError('Tu sistema no deja que bubblewrap aísle el juego ({detail}). Revisa que kernel.unprivileged_userns_clone y user.max_user_namespaces no estén en 0; en Ubuntu 23.10 o más nuevo, también kernel.apparmor_restrict_unprivileged_userns. O desactiva el aislamiento en Ajustes → Privacidad.', { detail: st.detail });
  else e = new UserError('Tu sistema no deja aislar el juego con bubblewrap ({detail}). Desactiva el aislamiento en Ajustes → Privacidad.', { detail: st.detail || '?' });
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
  s.folders = givenFolders(s.folders);
  const st = await status();
  if (!st.available) throw unavailableError(st);
  // (the sites allowed for each profile, as they are in the settings now)
  await require('./firewall').writeAllowFiles().catch((e) => console.error('firewall', e.message));
  // servers and LAN without web pages: Landlock on Linux (../sandbox.js);
  // on Windows, the firewall's rules for this profile and Havi Hub's proxy
  // (winfirewall.js, ../gamesproxy.js)
  const proxies = {};
  if (id && sandbox.netModeOf(s, id) === 'games' && process.platform === 'win32' && !s.off.includes(id)) proxies[id] = await windowsNoWeb(id);
  for (const [pid, p] of gameProxies) if (!proxies[pid]) proxies[pid] = await p.then((x) => x.port).catch(() => undefined);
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
    protect: [app.getPath('userData'), dataDir, engineDir(), ownDir('java'), ownDir('consoles'), ownDir('cache')].filter(Boolean),
    // (Havi Hub's performance meter: the only Java agent a sandboxed game may have, app/bench.js)
    benchDir: path.join(dataDir, 'libraries', 'havihub'),
    // each profile's ~/.cache (Linux), out of the settings' folder
    cacheDir: gameCacheDir(),
    // (where the profiles are: the sandbox starts no other folder as one)
    profiles: dirs.instanceDirs || [],
    proxies,
  });
}

// ------------------------------------------------------------ Windows, no web pages
// Each profile's proxy to Mojang and Microsoft: started when its first game
// without web pages starts, kept while Havi Hub runs (profile id → its start)
const gameProxies = new Map();
function proxyFor(id) {
  if (!gameProxies.has(id)) {
    const net = path.join(app.getPath('userData'), 'sandbox', 'net');
    const started = (async () => {
      for (const d of ['ask', 'allow']) await fsp.mkdir(path.join(net, d), { recursive: true });
      return require('../gamesproxy').startProxy({
        domains: sandbox.MOJANG_DOMAINS,
        askDir: path.join(net, 'ask'),
        allowFile: path.join(net, 'allow', `${id}.txt`),
        profile: id,
        log: (m) => console.log(`game ${id}: ${m}`),
      });
    })();
    started.catch(() => gameProxies.delete(id));
    gameProxies.set(id, started);
  }
  return gameProxies.get(id);
}

// The firewall's rules for this profile's AppContainer, checked (and the
// proxy's port): without them, the game is not started; the page then asks
// the person to let Windows make them (code NEEDS_FIREWALL)
async function windowsNoWeb(id) {
  const fw = require('./winfirewall');
  const root = await state.services.instances.locate(id);
  const sid = (await fw.sidsOf(helperExe(), [root])).get(root);
  const fail = (text, vars, code = 'SANDBOX_UNAVAILABLE') => Object.assign(new UserError(text, vars), { code, data: { id } });
  if (!sid) throw fail('El juego no se inició: Windows no pudo preparar su aislamiento (AppContainer). Elige otra opción de red o reinstala Havi Hub.');
  const st = await fw.check([sid]);
  if (!st) throw fail('El juego no se inició: no se pudo comprobar el Firewall de Windows, que le bloquea las páginas web.');
  if (st.firewallOff.length) throw fail('El juego no se inició: el Firewall de Windows está apagado ({list}). Enciéndelo o elige otra opción de red.', { list: st.firewallOff.join(', ') });
  if (st.missing.length) throw fail('Para dejar al juego sin páginas web, Windows necesita unas reglas del firewall para este perfil.', {}, 'NEEDS_FIREWALL');
  return (await proxyFor(id)).port;
}

// The person agreed: Windows asks for the administrator once, and makes the
// rules for these profiles (all the ones without web pages when none are given)
async function setupFirewall(ids) {
  if (process.platform !== 'win32') return true;
  const s = settingsNow();
  const { instances } = await state.services.instances.list();
  const want = ids && ids.length ? ids : instances.map((i) => i.id).filter((iid) => sandbox.netModeOf(s, iid) === 'games' && !s.off.includes(iid));
  const roots = [];
  for (const iid of want) roots.push(await state.services.instances.locate(iid).catch(() => null));
  const fw = require('./winfirewall');
  const sids = [...(await fw.sidsOf(helperExe(), roots.filter(Boolean))).values()];
  return fw.setup(sids);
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
  await IniFile.edit(path.join(root, 'instance.cfg'), (cfg) => {
    if (!cfg.lines.length) return false;
    // (what is decided here must be what the engine reads: IniFile.tidy)
    const odd = cfg.tidy();
    const current = String(cfg.get('WrapperCommand', '') || '');
    const want = ownCommands(cfg) && prefix ? sandbox.withSandbox(ownWrapper(cfg), prefix) : sandbox.stripSandbox(current);
    if (want === current) return odd ? undefined : false;
    if (want) cfg.set('WrapperCommand', want);
    else cfg.remove('WrapperCommand');
  });
}

// What each sandboxed game keeps in its ~/.cache (Linux: ../sandbox.js CACHE_SH)
const gameCacheDir = () => path.join(ownDir('cache'), 'games');
// a profile that is deleted takes it along
async function forgetProfile(id) {
  const dir = path.join(gameCacheDir(), String(id || ''));
  if (process.platform === 'linux' && path.dirname(dir) === gameCacheDir()) await fsp.rm(dir, { recursive: true, force: true });
}

// A world folder that is a link to a place the game can't reach: Minecraft
// doesn't start with it, and says only "file already exists"
async function checkLinks(root, s) {
  const game = gameDirOf(root);
  const saves = path.join(game, 'saves');
  const st = await fsp.lstat(saves).catch(() => null);
  if (!st || !st.isSymbolicLink()) return;
  const real = await fsp.realpath(saves).catch(() => '');
  const allowed = [game, ...givenFolders(s.folders).filter((f) => f.write).map((f) => f.path)];
  for (const d of allowed) {
    const r = await fsp.realpath(d).catch(() => '');
    if (real && r && (real === r || sandbox.isInside(real, r))) return;
  }
  throw new UserError('La carpeta de mundos de este perfil es un enlace a otro lugar ({to}), y el juego aislado no lo ve. Agrégalo en Ajustes → Privacidad → Otras carpetas permitidas, con lectura y escritura.', { to: real || (await fsp.readlink(saves).catch(() => '')) }, { code: 'LINKED_FOLDER' });
}

// The last look before the engine starts a profile that must be in the
// sandbox: the wrapper command it is going to use has it, whatever was
// written in its settings meanwhile (its Java, the person's own changes…),
// and nothing it starts with goes around it.
async function checkStart(id, root) {
  const s = settingsNow();
  if (!id || !root || !s.enabled || !sandbox.supported() || s.off.includes(id) || !state.ctx) return;
  const icfg = await IniFile.load(path.join(root, 'instance.cfg'));
  const gcfg = await IniFile.load(path.join(state.ctx.dataDir, 'prismlauncher.cfg'));
  if (!sandbox.hasSandbox(ownWrapper(ownCommands(icfg) ? icfg : gcfg))) {
    const e = new UserError('El juego no se inició: los ajustes del perfil cambiaron mientras se preparaba, y se iba a abrir sin aislamiento. Presiona Jugar otra vez.');
    e.code = 'SANDBOX_UNAVAILABLE';
    throw e;
  }
  await checkJavaAgents(id, root);
  await checkLinks(root, s);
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
  // variables that would change the sandbox itself, from outside it
  const env = outsideEnv(icfg, gcfg);
  if (env.length) {
    const vars = { name: env.map((f) => f.key).join(', ') };
    const e = env[0].own
      ? new UserError('El aislamiento no permite la variable {name}: cambia programas que corren fuera de él. Quítala de las variables de entorno en Opciones del perfil, o desactiva ahí el aislamiento.', vars)
      : new UserError('El aislamiento no permite la variable {name}: cambia programas que corren fuera de él. Quítala de las variables de entorno en Ajustes, o desactiva el aislamiento en Opciones del perfil.', vars);
    e.code = 'SANDBOX_ENV';
    throw e;
  }
  const found = javaAgents(icfg, gcfg);
  if (!found.length) return;
  const own = found.some((f) => qtBool(icfg.get(f.key === 'JvmArgs' ? 'OverrideJavaArgs' : 'OverrideEnv', '')));
  const options = [...new Set(found.map((f) => f.value))].join(', ');
  const e = own
    ? new UserError('El aislamiento no permite {options}: carga código que no es un mod o ejecuta comandos. Quítalo de los argumentos o variables en Opciones del perfil, o desactiva ahí el aislamiento.', { options })
    : new UserError('El aislamiento no permite {options}: carga código que no es un mod o ejecuta comandos. Quítalo de los argumentos o variables en Ajustes, o desactiva el aislamiento en Opciones del perfil.', { options });
  e.code = 'JAVA_AGENT';
  throw e;
}

// Forge's install step for a game that starts in the sandbox (Forge and
// NeoForge through ForgeWrapper, prism/forgeinstall.js): the file the
// sandbox's script reads for the profile (Linux: it does the step when the
// engine has just downloaded what it needs), and the step itself, now, when
// what it needs is already there (Windows, where the helper can't do it).
// null when there was nothing to do, else { ok, output }.
async function forgeBeforeLaunch(id, root, { signal } = {}) {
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
    if (text.split('\n').length === 11) await fsp.writeFile(file, text, { mode: 0o600 });
  }
  if (!java || !(await forge.needsInstall(setup))) return null;
  return forge.runInstall(setup, { java, classDir: dir, signal });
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
// (accounts, settings) or the engine; nor, to change what is in it (write), one
// with Havi Hub's own program (the AppImage or the portable .exe in Descargas,
// say): a mod could put another in its place, and it would run outside.
function checkFolder(dir, { write = false } = {}) {
  if (!dir || !path.isAbsolute(dir)) throw new UserError('Elige una carpeta.');
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const own = [app.getPath('userData'), state.ctx && state.ctx.dataDir, engineDir(), ownDir('java'), ownDir('consoles'), ownDir('cache')].filter(Boolean);
  // Compared both as written and through links, so a link to them is no way in.
  const pairs = own.flatMap((o) => [[path.resolve(o), path.resolve(dir)], [real(o), real(dir)]]);
  for (const [o, d] of pairs) {
    if (o === d || sandbox.isInside(o, d)) throw new UserError('En esa carpeta están tus cuentas y ajustes de Havi Hub, así que el juego no puede verla.');
  }
  if (write) {
    const { exe } = selfCommand();
    const folder = path.dirname(process.execPath); // (its libraries and the rest of it)
    const inside = (o, d) => o === d || sandbox.isInside(o, d);
    const mine = [exe, ...(app.isPackaged ? [folder] : [])];
    const holds = [[(p) => path.resolve(p), path.resolve(dir)], [real, real(dir)]].some(([as, d]) => mine.some((o) => inside(as(o), d)) || (app.isPackaged && inside(d, as(folder))));
    if (holds) throw new UserError('En esa carpeta está el programa de Havi Hub: un mod podría cambiarlo por otro. Agrégala solo para leer, o guarda Havi Hub en otra carpeta.', {}, { code: 'OWN_PROGRAM' });
  }
  return path.resolve(dir);
}

// The folders the person added, as the games get them: one that can't be
// changed safely (added by an earlier Havi Hub) is still there to read
function givenFolders(list) {
  const may = (f, opts) => {
    try {
      return Boolean(checkFolder(f.path, opts));
    } catch {
      return false;
    }
  };
  return list.filter((f) => may(f)).map((f) => (f.write && !may(f, { write: true }) ? { ...f, write: false } : f));
}

module.exports = { setupFirewall, status, wrapperFor, applyToInstance, checkFolder, givenFolders, checkJavaAgents, checkStart, forgetProfile, forgeBeforeLaunch, helperExe, unavailableError };
