// API: where Havi Hub's profiles live and what runs them — profiles shared
// with Prism Launcher, the engine, imports from other launchers and the
// engine's own settings (prismlauncher.cfg).
const { dialog } = require('electron');
const { findJavas } = require('../../java');
const { compareVersions } = require('../../engine');
const { cleanEnv } = require('../../../shared/envvars');
const { UserError } = require('../../../shared/usertext');
const { LIMITS, inRange } = require('../../../shared/limits.js');
const state = require('../state');
const { initPrism, nothingGoingOn, need, refreshPrismCfgCache, setupWatchers } = require('../services');
const { emit } = require('../events');
const { refuseOpenThere } = require('../gameopen');
const { openPath } = require('../helpers');
const sandbox = require('../sandbox');
const { stripSandbox, withSandbox, prefixOf } = require('../../sandbox');

// The engine settings the page may change (Settings.jsx). Anything else in
// prismlauncher.cfg stays as it is.
const PRISM_KEYS = new Set([
  'AutoCloseConsole', 'AutomaticJavaDownload', 'AutomaticJavaSwitch', 'ConsoleMaxLines', 'ConsoleOverflowStop', 'CustomGLFWPath', 'CustomOpenALPath',
  'EnableFeralGamemode', 'EnableMangoHud', 'Env', 'FallbackMRBlockedMods', 'IgnoreJavaCompatibility', 'InstRenamingMode', 'JavaPath', 'JvmArgs',
  'LaunchMaximized', 'LowMemWarning', 'MetaURLOverride', 'MinecraftWinHeight', 'MinecraftWinWidth', 'ModDependenciesDisabled', 'ModMetadataDisabled',
  'ModrinthToken', 'MoveModsFromDownloadsDir', 'NumberOfConcurrentDownloads', 'OnlineFixes', 'PostExitCommand', 'PreLaunchCommand', 'ProxyAddr',
  'ProxyPort', 'ProxyType', 'ProxyUser', 'RecordGameTime', 'RequestTimeout', 'ResourceURLOverride', 'ShowConsole', 'ShowGameTime', 'UseDiscreteGpu',
  'UseNativeGLFW', 'UseNativeOpenAL', 'UseZink', 'WrapperCommand', 'MaxMemAlloc', 'MinMemAlloc',
  'InstanceDir', 'IconsDir', 'SkinsDir', 'CentralModsDir', 'JavaDir', 'DownloadsDir',
]);

// accounts imported with a game open: its engine would write its own list over them (prism/accounts.js settle)
async function keepImported(r) {
  if (r && r.accountIds && r.accountIds.length) await need('accounts').noteAdded(r.accountIds).catch((e) => console.error('accounts', e.message));
}

const handlers = {
  // ---- profiles shared with Prism Launcher ----
  'share.status': async () => state.sharing.status(),
  'share.preview': async (dir) => {
    const p = await state.sharing.preview(dir);
    state.extraRoots.add(state.sharing.ownDirs().iconsDir);
    state.extraRoots.add(p.iconsDir);
    await refreshPrismCfgCache();
    return p;
  },
  'share.enable': async (opts) => {
    nothingGoingOn();
    const r = await state.sharing.enable(opts);
    await initPrism();
    emit('instances:changed', {});
    emit('config:changed', state.config.get());
    return r;
  },
  'share.disable': async () => {
    nothingGoingOn();
    const r = await state.sharing.disable();
    await initPrism();
    emit('instances:changed', {});
    emit('config:changed', state.config.get());
    return r;
  },

  // ---- engine (Prism Launcher, updated automatically unless turned off) ----
  'engine.status': async () => state.engine.status(),
  'engine.check': async () => state.engine.search(),
  'engine.versions': async () => state.engine.versions(),
  // an older version stays only without automatic updates: they are turned off
  'engine.setVersion': async (version) => {
    const st = await state.engine.setVersion(String(version || ''));
    if (st.autoUpdate && st.tested && compareVersions(st.pending || st.version, st.tested) < 0) {
      await state.config.update({ engineAutoUpdate: false });
      emit('config:changed', state.config.get());
    }
    return state.engine.status();
  },
  'engine.setAutoUpdate': async (on) => {
    await state.config.update({ engineAutoUpdate: on === true });
    emit('config:changed', state.config.get());
    // on again: looked for now, as at every start
    if (on === true) state.engine.check({ force: true }).catch((e) => console.error('engine check', e));
    else state.engine.emitStatus();
    return state.engine.status();
  },

  // ---- import from Prism Launcher ----
  'import.detect': async () => need('importer').detect(),
  'import.list': async (dir) => {
    const r = await need('importer').list(dir);
    await refreshPrismCfgCache();
    return r;
  },
  'import.sizes': async (dir, ids) => need('importer').sizes(dir, ids),
  'import.run': async (opts) => {
    if (opts && opts.move) await refuseOpenThere(opts.srcDir, opts.ids);
    const r = await need('importer').run(opts);
    await keepImported(r);
    await state.config.update({ importPromptDone: true });
    await setupWatchers();
    emit('instances:changed', {});
    return r;
  },
  // CurseForge, Modrinth and Prism Launcher in one dialog
  'import.detectAll': async () => need('importer').detectAll(),
  'import.listFrom': async (source, dir) => {
    const r = await need('importer').listFrom(source, dir);
    await refreshPrismCfgCache();
    return r;
  },
  'import.sizesFrom': async (source, dir, ids) => need('importer').sizesFrom(source, dir, ids),
  // Profiles of another launcher that would run something else when they start:
  // the first call returns what it found ({ confirm: 'launchSettings' }) and
  // the page asks; the second one says whether it comes along
  // (launchSettings: 'keep' | 'drop'), as in instances.import.
  'import.runFrom': async (opts) => {
    if (opts.launchSettings !== 'keep' && opts.launchSettings !== 'drop') {
      const settings = await need('importer').launchSettingsFrom(opts);
      if (settings.length) return { confirm: 'launchSettings', settings };
    }
    if (opts.move) await refuseOpenThere(opts.srcDir, opts.ids);
    const r = await need('importer').runFrom(opts);
    await keepImported(r);
    await state.config.update({ importPromptDone: true });
    await setupWatchers();
    emit('config:changed', state.config.get());
    return r;
  },
  // ---- prism settings ----
  // the wrapper command as the person wrote it: without the game sandbox,
  // which Havi Hub puts in front of it (sandbox.js)
  'prism.getSettings': async () => {
    if (!state.ctx) return {};
    const o = (await state.ctx.loadCfg()).toObject();
    if ('WrapperCommand' in o) o.WrapperCommand = stripSandbox(o.WrapperCommand);
    return o;
  },
  'prism.setSettings': async (patch) => {
    if (!state.ctx) throw Object.assign(new UserError('El motor de juego todavía no está listo. Espera un momento y prueba otra vez.'), { code: 'NO_PRISM' });
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new UserError('Ajuste no válido');
    for (const [k, v] of Object.entries(patch)) {
      // only the settings the page offers, and plain values
      if (!PRISM_KEYS.has(k)) throw new UserError('Ajuste no válido');
      if (v !== undefined && v !== null && !['string', 'number', 'boolean'].includes(typeof v)) throw new UserError('Ajuste no válido');
    }
    await state.ctx.editCfg((cfg) => {
      const sandboxPrefix = prefixOf(cfg.get('WrapperCommand', ''));
      for (const [k, raw] of Object.entries(patch)) {
        const v = inRange(k, typeof raw === 'string' && raw.length > LIMITS.textarea ? raw.slice(0, LIMITS.textarea) : raw);
        if (k === 'WrapperCommand' && sandboxPrefix) cfg.set(k, withSandbox(v || '', sandboxPrefix));
        else if (v === undefined || v === null) cfg.remove(k);
        else cfg.set(k, k === 'Env' ? cleanEnv(v) : v); // environment variables: always a clean JSON object
      }
    });
    await refreshPrismCfgCache();
    return handlers['prism.getSettings']();
  },
  'prism.findJava': async () => {
    const javaDir = state.ctx ? (await state.ctx.dirs()).javaDir : null;
    return findJavas(javaDir);
  },
  'prism.openDataDir': async () => state.ctx && openPath(state.ctx.dataDir),

  // ---- game sandbox ----
  'sandbox.status': async () => sandbox.status({ fresh: true }),
  // Windows: the firewall's rules for games without web pages (app/winfirewall.js);
  // Windows asks the person for an administrator. ids: those profiles, or
  // every profile without web pages
  'sandbox.setupFirewall': async (ids) => sandbox.setupFirewall(Array.isArray(ids) ? ids.map(String).slice(0, 2000) : null),
  // a folder every sandboxed game may read (or also change)
  'sandbox.addFolder': async (write) => {
    const r = await dialog.showOpenDialog(state.win, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return state.config.snapshot();
    const dir = sandbox.checkFolder(r.filePaths[0], { write: write === true });
    const now = (state.config.get().sandbox || {}).folders || [];
    const folders = [...now.filter((f) => f && f.path !== dir), { path: dir, write: write === true }];
    await state.config.update({ sandbox: { folders } });
    emit('config:changed');
    return state.config.snapshot();
  },
  'sandbox.removeFolder': async (dir) => {
    const now = (state.config.get().sandbox || {}).folders || [];
    await state.config.update({ sandbox: { folders: now.filter((f) => f && f.path !== dir) } });
    emit('config:changed');
    return state.config.snapshot();
  },
  // a profile left out of the sandbox (a mod that doesn't work in it)
  'sandbox.setProfile': async (id, isolated) => {
    const now = ((state.config.get().sandbox || {}).off || []).filter((x) => x !== id);
    await state.config.update({ sandbox: { off: isolated ? now : [...now, String(id)] } });
    emit('config:changed');
    return state.config.snapshot();
  },
  // What each profile may use besides (microphone, camera, USB, disks,
  // screen, identity: modperms.js): what it was given, and its mods that use each
  'sandbox.profilePerms': async (id) => require('../sandbox-perms').report(String(id || '')),
  'sandbox.setPerm': async (id, perm, on) => {
    id = String(id || '');
    if (!id || !require('../../modperms').PERM_IDS.includes(perm)) throw new UserError('Permiso desconocido');
    const sb = state.config.get().sandbox || {};
    const allow = { ...((sb.allow && typeof sb.allow === 'object' && sb.allow) || {}) };
    allow[id] = { ...((allow[id] && typeof allow[id] === 'object' && allow[id]) || {}), [perm]: on === true };
    await state.config.update({ sandbox: { allow } });
    emit('config:changed');
    return state.config.snapshot();
  },
  // a profile's own network ('all' | 'games' | 'none'), or the general one (null)
  'sandbox.setNetwork': async (id, mode) => {
    id = String(id || '');
    const sb = require('../../sandbox');
    if (!id || (mode !== null && !sb.NET_MODES.includes(mode))) throw new UserError('Opción de red desconocida');
    if (mode === 'games' && process.platform !== 'linux' && process.platform !== 'win32') throw new UserError('"Solo servidores y LAN" funciona en Linux y Windows.');
    const cur = state.config.get().sandbox || {};
    const now = { ...(cur.netProfile && typeof cur.netProfile === 'object' ? cur.netProfile : {}) };
    if (mode === null) delete now[id];
    else now[id] = mode;
    // (replaced whole: a profile taken out of the list must go)
    await state.config.replaceKey('sandbox', { ...cur, netProfile: now });
    emit('config:changed', state.config.get());
    return true;
  },
  // the mods of a profile that won't work as they are (they use something it
  // doesn't give them), and the person's answer to leave them so
  'sandbox.checkMods': async (id) => require('../sandbox-perms').missing(String(id || '')),
  'sandbox.ackMods': async (id, perm, files) => {
    id = String(id || '');
    if (!id || !require('../../modperms').PERM_IDS.includes(perm)) return false;
    const list = (Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && f && f.length < 512).slice(0, 2000);
    const sb = state.config.get().sandbox || {};
    const ack = { ...((sb.ack && typeof sb.ack === 'object' && sb.ack) || {}) };
    const mine = { ...((ack[id] && typeof ack[id] === 'object' && ack[id]) || {}) };
    mine[perm] = [...new Set([...(Array.isArray(mine[perm]) ? mine[perm] : []), ...list])];
    ack[id] = mine;
    await state.config.update({ sandbox: { ack } });
    return true;
  },
};

module.exports = handlers;
