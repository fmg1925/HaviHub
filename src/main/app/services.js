// The services behind the API (instances, content, platforms, accounts…), made
// for Havi Hub's data folder; again when the person picks another folder or
// shares profiles with Prism Launcher. Also: the engine's settings before a
// game, and watching the data folder for changes made outside Havi Hub.
const { app, safeStorage } = require('electron');
const accountVault = require('../prism/accountvault');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { PrismContext } = require('../prism/paths');
const { Instances, gameDirOf } = require('../prism/instances');
const { Content } = require('../prism/content');
const { Worlds } = require('../prism/worlds');
const { WorldPoints } = require('../prism/worldpoints');
const { Logs, Screenshots } = require('../prism/logs');
const { Accounts } = require('../prism/accounts');
const { Skins } = require('../prism/skins');
const { Launcher } = require('../prism/launch');
const { closeHungGames, openGames, gamesIn, quitAt, windowsEngineOn, GRACE_WATCH, GRACE_PLAY } = require('../prism/hunggames');
const { showsWindow } = require('../gamestate');
const { GameConsole, consoleFile } = require('../prism/gameconsole');
const { acceptedJavaMajors, effectiveJavaPath, skipsJavaCheck, javaProblem, dropRefusedOptions } = require('../prism/javacheck');
const applog = require('../applog');
const { TaskManager } = require('../tasks');
const { Platforms } = require('../platforms/unified');
const { Modpacks } = require('../platforms/modpacks');
const { ServerPack } = require('../platforms/serverpack');
const { Meta } = require('../platforms/meta');
const { repairImportedEnv } = require('../prism/envrepair');
const { IniFile, qtBool } = require('../util/ini');
const enginewatch = require('../prism/enginewatch');
const offscreen = require('../prism/offscreen');
const { coverWindows } = require('../winhelper');
const { winProcs } = require('../prism/winprocs');
const { JavaInstaller } = require('../javainstall');
const { SyncManager } = require('../sync');
const { EngineManager, prepareData, engineLanguage, HAVIHUB_MSA_CLIENT_ID } = require('../engine');
const { Importer } = require('../importer');
const { openDataDir } = require('../datadir');
const { Sharing } = require('../sharing');
const { resolvePalette } = require('../../shared/themes.js');
const { UserError, tr } = require('../../shared/usertext');
const { mainLanguage } = require('../../shared/language');
const { Videos } = require('../videos');
const { PlayLog } = require('../playlog');
const { tooWide } = require('../urls');
const state = require('./state');
const env = require('./env');
const { ownDir, defaultDataDir, engineDir, helperFile, watchEngineWindows, systemLocale, appIconBitmap } = require('./system');
const { keyMark, CF_BUILD_KEY } = require('./curseforge-key');
const events = require('./events');
const sandbox = require('./sandbox');

// the Microsoft app the engine signs in with: the person's own, if they set
// one in Ajustes → Avanzado, or Havi Hub's
function msaClientIdNow() {
  return (state.config && state.config.get().msaClientId) || HAVIHUB_MSA_CLIENT_ID;
}

// The engine's settings (prismlauncher.cfg): Havi Hub's colors and language,
// the shared folders, the Microsoft app and CurseForge's key, and before a
// game (exe: the engine about to start it) the game sandbox. dir: another
// data folder than Havi Hub's (the one of a Microsoft sign-in).
let preparedKey = '';
async function prepareEngineData(dir, { exe, id } = {}) {
  const c = state.config.get();
  const folders = state.sharing ? await state.sharing.activeDirs() : null;
  // the engine's own requests to CurseForge carry the same key as Havi Hub's
  const flameKey = { value: c.curseforgeApiKey || CF_BUILD_KEY || '', isOurs: (k) => keyMark(k) === (c.engineCfKeyMark || '') };
  const target = dir || state.ctx.dataDir;
  const cfgFile = path.join(target, 'prismlauncher.cfg');
  const mtime = async () => (await fsp.stat(cfgFile).catch(() => ({ mtimeMs: 0 }))).mtimeMs;
  // the sandbox's wrapper only before a game; at other times the wrapper
  // command is left as it is
  const wrapper = !dir && exe ? await sandbox.wrapperFor(exe, { id }) : undefined;
  const key = JSON.stringify([target, c.themePreset, c.palette, c.language, folders, msaClientIdNow(), keyMark(flameKey.value), wrapper, c.downloads]);
  if (!dir && preparedKey && preparedKey === `${key}|${await mtime()}`) return wrapper; // nothing changed since the last game
  const r = await prepareData(dir || state.ctx.dataDir, { palette: resolvePalette(c.themePreset, c.palette), language: engineLanguage(c.language, systemLocale()), folders, msaClientId: msaClientIdNow(), flameKey, sandbox: wrapper, downloads: c.downloads });
  if (r && r.flameKey !== undefined && keyMark(r.flameKey) !== (c.engineCfKeyMark || '')) await state.config.update({ engineCfKeyMark: keyMark(r.flameKey) });
  if (!dir) preparedKey = `${key}|${await mtime()}`;
  return wrapper;
}

// Ajustes > Descargas, for Havi Hub's own downloads (the engine's are set in prepareEngineData)
function applyDownloadLimits() {
  const d = (state.config && state.config.get().downloads) || {};
  require('../util/http').setLimits({ downloads: d.concurrent, writes: d.writes, stallSeconds: d.stallSeconds });
}

// Folders the page may show pictures from: import sources, besides Havi Hub's own
function allowRoots(roots) {
  for (const r of roots || []) {
    if (!r || state.extraRoots.has(r) || tooWide(r)) continue;
    state.extraRoots.add(r);
    state.allowedRoots.push(r);
  }
}

async function initPrism() {
  if (process.platform === 'win32') winProcs.use(() => helperFile('havihub-windows.exe'));
  const { config } = state;
  const cfg = config.get();
  // before anything reads the accounts (the engine's check may go back to its snapshot)
  configureAccountVault();
  applyDownloadLimits();
  const dataDir = cfg.dataDir || defaultDataDir();
  try {
    await openDataDir(dataDir, Boolean(cfg.dataDir));
    state.dataProblem = null;
  } catch (e) {
    state.dataProblem = { dir: dataDir, why: e.why };
    throw e;
  }
  const tasks = state.services ? state.services.tasks : new TaskManager(events.emit);
  if (!state.sharing) {
    state.sharing = new Sharing({
      dataDir: () => config.get().dataDir || defaultDataDir(),
      appConfig: config,
      tasks,
      isRunning: (id) => Boolean(state.services && state.services.launcher && state.services.launcher.isRunning(id)),
    });
  }
  state.ctx = new PrismContext(dataDir, null);
  await prepareEngineData(dataDir).catch((e) => console.error('engine data', e));

  if (!state.engine) {
    state.engine = new EngineManager({
      dir: engineDir(),
      tasks,
      emit: events.emit,
      isRunning: () => Boolean(state.services && state.services.launcher && state.services.launcher.engineInUse()),
      customExe: () => config.get().engineExe || process.env.HAVIHUB_PRISM_EXE || '',
      autoUpdate: () => config.get().engineAutoUpdate !== false,
      iconBitmap: appIconBitmap,
      // (the accounts as they are: plain, or encrypted, prism/accountvault.js)
      configFiles: () => ['prismlauncher.cfg', 'accounts.json'].map((n) => path.join(state.ctx.dataDir, n)),
    });
    await state.engine.load();
    // integrity and start check; goes back to the pre-update snapshot if it fails
    await state.engine.verifyOnStart().catch((e) => console.error('engine verify', e));
  }
  // the shared content store lives next to the profiles (same disk: hard links)
  const store = require('../contentStore');
  store.configure({
    root: () => state.ctx && state.ctx.dataDir,
    enabled: () => (config.get().contentStore || {}).enabled !== false,
    limitBytes: () => {
      const mb = Number((config.get().contentStore || {}).cacheLimitMB);
      return (Number.isFinite(mb) ? Math.max(0, mb) : 2048) * 1024 * 1024;
    },
    // a file of a profile whose game is starting or running (its sandbox is
    // already made: a file shared now would not be read-only in there)
    busy: (file) => {
      const l = state.services && state.services.launcher;
      if (!l || !state.ctx) return false;
      const ids = [...l.running.keys(), ...l.starting];
      if (!ids.length) return false;
      const dirs = state.instanceDirs && state.instanceDirs.length ? state.instanceDirs : [path.join(state.ctx.dataDir, 'instances')];
      const rel = (d, id) => path.relative(path.join(d, id), file);
      return ids.some((id) => dirs.some((d) => !rel(d, id).startsWith('..') && !path.isAbsolute(rel(d, id))));
    },
  });
  // where a link in a profile's game folder may lead for Havi Hub to change
  // things there: where that profile's game may write (null: not isolated);
  // and where the game itself can read what a link leads to
  const allowedFolders = (game, want) => {
    const sb = require('../sandbox');
    const s = sb.settingsOf(config.get());
    if (!s.enabled || !sb.supported() || s.off.includes(path.basename(path.dirname(game)))) return null;
    const list = sandbox.givenFolders(s.folders).filter(want).map((f) => f.path);
    return { list, downloads: s.downloads };
  };
  require('../util/gamefs').configure({
    linkTargets: (game) => {
      const r = allowedFolders(game, (f) => f.write);
      return r && r.list;
    },
    readTargets: (game) => {
      const r = allowedFolders(game, () => true);
      return r && [...r.list, ...(r.downloads ? [app.getPath('downloads')] : [])];
    },
  });
  // what no profile uses any more, trimmed to the limit a while after starting
  setTimeout(() => store.prune().catch((e) => console.error('store prune', e.message)), 90 * 1000).unref();
  const javaInstaller = new JavaInstaller({ dir: ownDir('java'), tasks, prismJavaDir: async () => (state.ctx ? (await state.ctx.dirs()).javaDir : null) });
  const instances = new Instances(state.ctx, config);
  const content = new Content(instances, ownDir('cache'));
  const gameOpen = (id) => Boolean(state.services && state.services.launcher && state.services.launcher.isRunning(id));
  const platforms = new Platforms({ instances, content, tasks, appConfig: config, emit: events.emit, isRunning: gameOpen });
  let lastWrapper = ''; // the sandbox's, for the game's console
  const sandboxOff = (id) => require('../sandbox').settingsOf(config.get()).off.includes(id); // (a profile left out of it)
  // the games' consoles: in Havi Hub's folder, not in the game folders (see gameconsole.js)
  const consolesDir = () => ownDir('consoles');
  state.services = {
    tasks,
    instances,
    content,
    platforms,
    worlds: new Worlds(instances, { isRunning: gameOpen }),
    worldpoints: new WorldPoints(instances, async () => (state.ctx ? state.ctx.dataDir : null), { isRunning: gameOpen }),
    logs: new Logs(instances, events.emit, async (id) => consoleFile(consolesDir(), id)),
    screenshots: new Screenshots(instances),
    videos: new Videos({ dir: app.getPath('userData'), folder: () => require('./exports').baseFolder() }),
    playlog: state.services && state.services.playlog ? state.services.playlog : new PlayLog({ dir: app.getPath('userData') }),
    accounts: new Accounts(state.ctx, { msaClientId: msaClientIdNow, engineOpen: () => Boolean(state.services && state.services.launcher && state.services.launcher.anyEngineRunning()) }),
    skins: new Skins(state.ctx),
    launcher: state.services && state.services.launcher ? state.services.launcher : new Launcher(() => state.ctx, events.emit, {
          beforeEngine: async () => state.ctx && accountVault.unseal(state.ctx.accountsFile()),
          engineIdle: async () => {
            // an engine update that waited for the games to close
            if (state.engine) state.engine.activatePending().catch((e) => console.error('engine', e.message));
            // (what was signed out of or added while it was open, before it is encrypted)
            if (state.services) await state.services.accounts.settle().catch((e) => console.error('accounts after the game', e.message));
            events.emit('accounts:changed', {});
            return sealAccounts();
          },
          gamePid: async (id) => {
            const root = await need('instances').locate(id);
            const g = (await gamesIn(path.dirname(root))).filter((x) => x.id === path.basename(root));
            return g.length === 1 ? g[0].pid : 0;
          },
          // (Linux: on Windows each look starts a PowerShell, too slow for every start)
          openGame: async (id) => {
            if (process.platform !== 'linux') return undefined;
            const root = await need('instances').locate(id);
            const g = (await gamesIn(path.dirname(root))).find((x) => x.id === path.basename(root));
            return g ? { ...g, quit: (await quitAt(gameDirOf(root), g.started - 2000)) !== null } : null;
          },
          hasQuit: async (id, started) => (await quitAt(gameDirOf(await need('instances').locate(id)), started)) !== null,
          engine: state.engine,
          restoring: (id) => Boolean(state.services && state.services.worldpoints && state.services.worldpoints.restoring(id)),
          // (played half way, a world would open without its mods, and lose their blocks)
          busy: (id) => {
            const { platforms: p, sync } = state.services || {};
            if (p && p.changing.has(id)) return new UserError('Este perfil está cambiando de versión: espera a que termine para jugar.');
            return sync && sync.busy(id) ? new UserError('Este perfil se está sincronizando: espera a que termine para jugar.') : null;
          },
          prepare: async (exe, id) => {
            if (id) await need('modpacks').beforeStart(id);
            // a world that an earlier Havi Hub left half way (prism/worldstage.js)
            if (id && state.services.worlds) await state.services.worlds.tidy(id).catch((e) => console.error('worlds', e.message));
            const wrapper = await prepareEngineData(undefined, { exe, id });
            lastWrapper = wrapper || '';
            // a profile with its own wrapper command gets the sandbox too
            if (id) await sandbox.applyToInstance(await need('instances').locate(id), wrapper || '');
            // no Java agents in a sandboxed game (app/sandbox.js)
            if (id && wrapper) await sandbox.checkJavaAgents(id, await need('instances').locate(id));
            const measuring = require('./bench').status();
            // what was changed in the game in the other profiles (sharedsettings.js);
            // not into a measurement's game, nor out of it: it changes the options
            if (id && state.services.sharedsettings) {
              if (measuring && measuring.id === id) state.services.sharedsettings.skipNext(id);
              else await state.services.sharedsettings.beforeLaunch(id).catch((e) => console.error('shared settings', e.message));
            }
            // the game settings changed in Havi Hub (mouse sensitivity, FOV, volume…) into its options.txt
            if (id) await need('instances').syncGameSettings(id).catch(() => {});
            // (Windows: the full screen a sandboxed game can have, app/fullscreen.js)
            if (id && wrapper && !sandboxOff(id)) await require('./fullscreen').useBorderless(await need('instances').locate(id)).catch((e) => console.error('full screen', e.message));
            // the profile as it was before this game (history.js), to come back
            // to (not a measurement's or a test's game: the profile is changed for it)
            if (id && state.services.history && !(measuring && measuring.id === id)) await state.services.history.snapshot(id, { reason: 'launch' }).catch((e) => console.error('history', e.message));
          },
          gameDir: async (id) => gameDirOf(await need('instances').locate(id)),
          onEngineStart: watchEngineWindows,
          hideEngine,
          whyWaits,
          engineDir: () => path.join(engineDir(), 'versions'),
          // (a Microsoft sign-in is a window of the engine too: seen)
          cover: async () => (state.login ? null : coverWindows({ engineDir: path.join(engineDir(), 'versions'), helper: helperFile('havihub-windows.exe') })),
          onTimes: (id, times) => applog.write('INFO', [`[start] ${id}: ${times.map(([k, ms]) => `${k} ${ms} ms`).join(', ')}`]),
          onDownload: (id, bytes) => require('./launchtask').onDownload(id, bytes),
          console: new GameConsole({
            dir: consolesDir,
            instances: { locate: (id) => need('instances').locate(id), get: (id) => need('instances').get(id) },
            dataDir: () => state.ctx && state.ctx.dataDir,
            about: () => ({ app: env.APP_VERSION, engine: state.engine ? state.engine.status().version : '' }),
            language: () => mainLanguage(config.get().language, systemLocale()),
            sandboxed: async () => Boolean(lastWrapper),
            onGameLines: (id, lines) => {
              if (!state.services) return;
              if (state.services.launcher) {
                state.services.launcher.heard(id);
                if (showsWindow(lines)) state.services.launcher.shown(id);
              }
              if (state.services.gamestate) state.services.gamestate.lines(id, lines);
              if (lastWrapper) require('./gamedrops').onLines(id, lines).catch((e) => console.error('dropped on the game', e.message));
            },
            where: { get: (id) => state.services.gamestate.get(id), set: (id, w) => state.services.gamestate.set(id, w) },
          }),
          ensureJava: async (id, { wanted } = {}) => {
            // (its Minecraft, which says the Java, may come back with it)
            await need('modpacks').beforeStart(id);
            if (config.get().autoJava === false) return null;
            const inst = await need('instances').get(id);
            const instCfg = await IniFile.load(path.join(inst.root, 'instance.cfg'));
            // what the engine's own Java check will accept (javacheck.js)
            const dataDir = state.ctx && state.ctx.dataDir;
            const globalCfg = dataDir ? await IniFile.load(path.join(dataDir, 'prismlauncher.cfg')) : null;
            const accepted = await acceptedJavaMajors(inst.root, dataDir);
            return javaInstaller.ensureFor(instCfg, inst.mcVersion, { accepted, skipCheck: skipsJavaCheck(instCfg, globalCfg), wanted });
          },
          // a start that ended before the game ran: why, when it can be told
          // Forge's install step outside the sandbox, when it is to be done (app/sandbox.js)
          beforeStart: async (id, { signal } = {}) => sandbox.forgeBeforeLaunch(id, await need('instances').locate(id), { signal }),
          lastCheck: async (id) => sandbox.checkStart(id, await need('instances').locate(id)),
          // a game left open after the player quit it would take this start (prism/hunggames.js)
          closeHung: () => closeHung(GRACE_PLAY),
          whyFailed: async (id) => {
            const root = await need('instances').locate(id);
            const dataDir = state.ctx && state.ctx.dataDir;
            const java = await javaProblem(root, dataDir);
            // an option Java refuses: out of this profile's Java arguments, for the next start
            if (java && java.kind === 'vmOption') {
              const fixed = await dropRefusedOptions(root, dataDir).catch(() => ({ removed: [] }));
              if (fixed.removed.length) return { ...java, removed: fixed.removed, own: fixed.own };
            }
            if (java) return java;
            // its Java, when it is one Havi Hub downloaded and lost files: the next start downloads it again
            const own = config.get().autoJava === false ? '' : effectiveJavaPath(await IniFile.load(path.join(root, 'instance.cfg')), dataDir ? await state.ctx.loadCfg() : null);
            if (own && (await javaInstaller.removeBroken(own))) return { kind: 'missing', java: own, again: true };
            // a sandboxed Forge game's first start, when the engine had only
            // just downloaded Forge (Windows: the helper can't do the step
            // before the game): done now, for the next start
            const forge = await sandbox.forgeBeforeLaunch(id, root).catch(() => null);
            return forge && forge.ok ? { kind: 'forgeFiles' } : null;
          },
        }),
    modpacks: new Modpacks({ ctxProvider: () => state.ctx, instances, tasks, appConfig: config, emit: events.emit, content }),
    serverpack: new ServerPack({ instances, tasks }),
    meta: new Meta(ownDir('cache'), () => state.metaUrl),
    importer: new Importer({ ctxProvider: () => state.ctx, appConfig: config, tasks, emit: events.emit, allowRoot: allowRoots }),
  };
  const { services } = state;
  // where each open game is (a world opened to LAN, a server): for the
  // "open in your network" notice and Discord's "Unirse" (gamestate.js)
  services.gamestate = new (require('../gamestate').GameState)((id, where) => {
    events.emit('game:where', { id, ...require('./lanworlds').seen(where) });
    require('./discord-presence').onWhere(id, where);
  });
  // the same game settings in every profile (Ajustes → Minecraft)
  services.sharedsettings = new (require('../sharedsettings').SharedSettings)({ dir: path.join(app.getPath('userData'), 'shared-game'), instances, enabled: () => config.get().sharedGameSettings });
  // what Havi Hub knows of each mod's code (jarinfo.js), each profile's
  // history, the check before playing and what the games did (security.js,
  // history.js, activity.js), and the tests Havi Hub runs by itself (lab.js)
  const { JarInfoCache } = require('../jarinfo');
  const { History } = require('../history');
  const { Security } = require('../security');
  const { Activity } = require('../activity');
  const { adoptUnknown } = require('../platforms/adopt');
  const { knownFiles } = require('../knownfiles');
  knownFiles.use(() => path.join(app.getPath('userData'), 'security'));
  const { fileSums } = require('../filesums');
  fileSums.use(() => path.join(app.getPath('userData'), 'security'));
  const jars = new JarInfoCache(ownDir('cache'));
  const where = async (id) => {
    const root = await instances.locate(id);
    return { root, gameDir: gameDirOf(root) };
  };
  const isRunning = (id) => Boolean(services.launcher && (services.launcher.isRunning(id) || services.launcher.starting.has(id)));
  services.jarinfo = jars;
  // Havi Hub's notes about mods (modnotes.js)
  services.modnotes = new (require('../modnotes').ModNotes)({ cacheDir: ownDir('cache'), onChange: () => events.emit('modnotes:changed', {}) });
  // and about servers (pay to win, scams…)
  services.servernotes = new (require('../modnotes').ServerNotes)({ cacheDir: ownDir('cache'), onChange: () => events.emit('servernotes:changed', {}) });
  // and the ones found here, from what the games did, waiting to be reviewed (modreview.js)
  services.modreview = new (require('../modreview').ModReview)({ file: path.join(app.getPath('userData'), 'mod-review.json'), content, cache: jars, known: () => services.modnotes.get(), projectOf: (sha1) => knownFiles.get(sha1) });
  // the notes about servers the person wrote (serverreview.js)
  services.serverreview = new (require('../serverreview').ServerReview)({ file: path.join(app.getPath('userData'), 'server-review.json') });
  services.history = new History({ dataDir: () => state.ctx && state.ctx.dataDir, locate: where, isRunning, sums: fileSums });
  services.security = new Security({
    content,
    history: services.history,
    // the files that aren't known, looked up by their hash (a few seconds at
    // most: the game is waiting)
    adopt: (id, items) => Promise.race([adoptUnknown({ content, appConfig: config }, id, 'mods', { items, check: true }), new Promise((resolve) => setTimeout(() => resolve(new Map()), 6000).unref())]),
    dir: path.join(app.getPath('userData'), 'security'),
    cache: jars,
    known: knownFiles,
    sums: fileSums,
  });
  services.activity = new Activity({
    dir: path.join(app.getPath('userData'), 'activity'),
    allProfiles: () => Boolean(((state.config && state.config.get().privacy) || {}).activityAll),
    dataDir: () => (state.ctx && state.ctx.dataDir) || '',
    content,
    cache: jars,
    instances: { locate: where, getSettings: (id) => instances.getSettings(id), setSettings: (id, p) => instances.setSettings(id, p) },
    agent: async () => {
      const appBench = require('./bench');
      if (!appBench.available() || !state.ctx) return null;
      return appBench.installAgent(state.ctx.dataDir);
    },
  });
  {
    const appBench = require('./bench');
    const { Lab } = require('./lab');
    const { findJavas, majorAt } = require('../java');
    services.lab = new Lab({
      runTest: (id, opts) =>
        appBench.runOnce(id, opts, {
          launch: (i, { extraEnv, world }) => require('./api/instances').launchInstance(i, world ? { world } : {}, { extraEnv }),
          launcher: services.launcher,
          instances,
          content,
        }),
      launcher: services.launcher,
      instances,
      content,
      history: services.history,
      cache: jars,
      findJavas: async () => findJavas(state.ctx ? (await state.ctx.dirs()).javaDir : null),
      globalJvmArgs: async () => String((await state.ctx.loadCfg()).get('JvmArgs', '') || ''),
      accepted: async (id) => acceptedJavaMajors(await instances.locate(id), state.ctx && state.ctx.dataDir),
      // the Java it would start with now (0: not known)
      javaMajor: async (id) => {
        const java = effectiveJavaPath(await IniFile.load(path.join(await instances.locate(id), 'instance.cfg')), await state.ctx.loadCfg());
        return java ? majorAt(java) : 0;
      },
      emit: events.emit,
    });
  }
  Instances.onNew = forgetKept;
  services.sync = new SyncManager({
    appConfig: config,
    tasks,
    ctxProvider: () => state.ctx,
    importer: services.importer,
    emit: events.emit,
    isRunning: (id) => Boolean(state.services && state.services.launcher && state.services.launcher.isRunning(id)),
    allowRoot: allowRoots,
  });
  // (first what was left half way, or its profiles would count as deleted)
  services.sync.resume().then(() => services.sync.check()).catch((e) => console.error('sync', e.message));
  if (services.launcher) services.launcher.ctxProvider = () => state.ctx;
  await refreshPrismCfgCache();
  await setupWatchers();
  await repairEnvOnce(instances).catch((e) => console.error('env repair', e));
  startSessionRenewal();
  startHungWatch();
  sealAccounts();
  // (a profile started right away waits for it: it may be open, api/instances.js)
  state.openGames = adoptGames().catch((e) => console.error('open games', e.message));
  state.openGames
    // what a test left changed when Havi Hub closed in the middle of it (once
    // it is known whether its game is still open)
    .then(() => require('./bench').recover({ launcher: services.launcher, instances }))
    .catch((e) => console.error('lab recover', e.message));
}

// ------------------------------------------------------------ the accounts, encrypted
// (prism/accountvault.js) with the system's protection: DPAPI on Windows, the
// keyring on Linux; never Electron's fallback with a fixed key
function accountCrypt() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) return null;
    return { encrypt: (text) => safeStorage.encryptString(text), decrypt: (buf) => safeStorage.decryptString(buf) };
  } catch {
    return null;
  }
}

function configureAccountVault() {
  accountVault.configure({
    crypt: accountCrypt(),
    // only Havi Hub's own data folder (another may be a Prism Launcher's,
    // which reads its accounts.json itself), and the setting on
    shouldSeal: (file) => ((state.config && state.config.get().privacy) || {}).sealAccounts !== false && path.resolve(path.dirname(file)) === path.resolve(defaultDataDir()),
  });
}

// Whether a game opens without the engine's own windows (when it can't on
// Windows, app/system.js hides them): Havi Hub's own engine only, and not when the
// person asked for its console, which is one of those windows
async function hideEngine(exe, id) {
  const rel = path.relative(path.join(engineDir(), 'versions'), exe);
  if (!enginewatch.supported() || !rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const inst = await IniFile.load(path.join(await need('instances').locate(id), 'instance.cfg'));
  const cfg = qtBool(inst.get('OverrideConsole', '')) ? inst : await state.ctx.loadCfg();
  if (qtBool(cfg.get('ShowConsole', ''))) return false;
  if (process.platform !== 'win32') return true;
  // (without Havi Hub's program nobody would tell when it waits for an answer)
  if (!helperFile('havihub-windows.exe')) return false;
  return (await offscreen.ready(exe, helperFile(offscreen.PLUGIN))) || 'cover';
}

// The hidden engine stopped before opening the game (prism/launch.js): the
// two things it asks for in everyday use. No internet: the game opens offline,
// as the engine would after asking for a name. An account Microsoft no longer
// accepts: Havi Hub's own sign-in, and then the game.
async function whyWaits(id, { offline, profile }) {
  const accounts = need('accounts');
  const list = await accounts.list();
  const using = list.find((a) => profile && a.name === profile) || list.find((a) => a.active) || list[0];
  if (!using) return null;
  if (!offline && !(await reachable())) {
    events.emit('toast', { message: tr('Sin conexión con los servidores de Minecraft: el juego se abre sin conexión.').text, vars: {}, type: 'info' });
    return { offline: using.name };
  }
  if (offline || using.type === 'Offline') return null;
  // (a renewal of its own: Microsoft's answer says whether the account is the problem)
  const kind = await accounts.renew(using.id).then(() => '', (e) => (e && e.kind) || '');
  if (kind !== 'signin') return null;
  return { error: new UserError('{name} tiene que iniciar sesión de nuevo.', { name: using.name }), signIn: using.name };
}

// whether Minecraft's own servers answer, whatever they say
async function reachable() {
  const http = require('../util/http');
  try {
    await http.request('https://api.minecraftservices.com/', { timeout: 6000, retries: 0 });
    return true;
  } catch (e) {
    return Boolean(e && e.status);
  }
}

// An engine open on this data folder (a game started before Havi Hub was,
// or one this copy didn't start): its accounts stay as it reads them
async function engineOpenOn(dataDir) {
  const want = path.resolve(dataDir);
  if (process.platform === 'linux') {
    for (const pid of await fsp.readdir('/proc').catch(() => [])) {
      if (!/^\d+$/.test(pid)) continue;
      const args = (await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0');
      const i = args.indexOf('--dir');
      if (i >= 0 && args[i + 1] && path.resolve(args[i + 1]) === want && args.includes('--launch')) return true;
    }
    return false;
  }
  // (not known: as if one were open)
  if (process.platform === 'win32') return (await windowsEngineOn(want)) !== false;
  return false;
}

// for Ajustes → Privacidad: 'on', 'unavailable' (no protection on this
// computer) or 'other-folder' (the data folder isn't Havi Hub's own)
function accountsProtection() {
  if (!accountCrypt()) return 'unavailable';
  if (state.ctx && path.resolve(state.ctx.dataDir) !== path.resolve(defaultDataDir())) return 'other-folder';
  return 'on';
}

let sealing = null;
function sealAccounts() {
  if (sealing) return sealing;
  sealing = (async () => {
    configureAccountVault();
    if (!state.ctx) return;
    const s = state.services;
    if (s && s.launcher && s.launcher.anyEngineRunning()) return;
    if (await engineOpenOn(state.ctx.dataDir)) return;
    const file = state.ctx.accountsFile();
    await accountVault.seal(file, { when: () => !(state.services && state.services.launcher && state.services.launcher.anyEngineRunning()) });
    if (state.engine) await state.engine.sealSnapshot(file);
  })()
    .catch((e) => console.error('accounts encryption', e.message))
    .finally(() => {
      sealing = null;
    });
  return sealing;
}

// Games left open after the player quit them (prism/hunggames.js), closed:
// in every profiles' folder; the person is told which
async function closeHung(grace) {
  if (!state.ctx) return [];
  const { instanceDirs } = await state.ctx.dirs();
  const closed = [];
  for (const dir of instanceDirs) closed.push(...(await closeHungGames({ instancesDir: dir, gameDir: (id) => gameDirOf(path.join(dir, id)), grace })));
  for (const c of closed) {
    console.warn(`a game left open after quitting was closed: ${c.id} (pid ${c.pid})`);
    const inst = await Promise.resolve()
      .then(() => need('instances').get(c.id))
      .catch(() => null);
    events.emit('toast', { message: '"{name}" no terminaba de cerrarse, así que lo cerré.', vars: { name: (inst && inst.name) || c.id }, type: 'info' });
  }
  return closed;
}

// Games an earlier run of Havi Hub started and left open (they go on when it
// closes): followed again, so they show as being played and friends can be
// invited to them. Once, when Havi Hub opens
let adopted = false;
async function adoptGames() {
  if (adopted || !state.ctx) return;
  adopted = true;
  if (!(await adoptOpen())) adoptLater(90);
}
// An engine of that earlier run can still be downloading: its game opens
// later, and is looked for meanwhile (half an hour at most)
function adoptLater(tries) {
  const look = async () => {
    // (a game started from here has that engine, and is followed already)
    if (!state.ctx || need('launcher').anyEngineRunning() || !(await engineOpenOn(state.ctx.dataDir))) return;
    if (!(await adoptOpen()) && tries > 1) adoptLater(tries - 1);
  };
  setTimeout(() => look().catch((e) => console.error('open games', e.message)), 20 * 1000).unref();
}
async function adoptOpen() {
  let n = 0;
  const { instanceDirs } = await state.ctx.dirs();
  for (const dir of instanceDirs) {
    for (const g of await openGames({ instancesDir: dir, gameDir: (id) => gameDirOf(path.join(dir, id)) })) {
      if (!(await need('launcher').adopt(g.id, { pid: g.pid, startedAt: g.started }))) continue;
      n++;
      applog.write('INFO', [`[game] already open: ${g.id} (pid ${g.pid})`]);
    }
  }
  return n;
}

// every half minute (on Windows, where looking costs more, only while a
// game Havi Hub started is open), and once soon after starting. On Linux, one
// that Havi Hub follows is looked at much sooner after it quits
let hungTimer = null;
async function someQuit(s) {
  const ids = s && s.launcher ? s.launcher.runningIds() : [];
  for (const id of ids) {
    const root = await need('instances')
      .locate(id)
      .catch(() => null);
    if (root && (await quitAt(gameDirOf(root), 0)) !== null) return true;
  }
  return false;
}
function startHungWatch() {
  if (hungTimer) return;
  let busy = false;
  const run = async ({ always = false, onlyQuit = process.platform === 'win32' } = {}) => {
    if (busy) return;
    const s = state.services;
    busy = true;
    try {
      // (on Windows, looking at the system's processes starts a PowerShell:
      // only while a game Havi Hub started says in its log that it quit)
      if (!always && onlyQuit && !(await someQuit(s))) return;
      await closeHung(GRACE_WATCH);
    } finally {
      busy = false;
    }
  };
  setTimeout(() => run({ always: true }).catch(() => {}), 10 * 1000).unref();
  hungTimer = setInterval(() => run().catch(() => {}), 30 * 1000);
  hungTimer.unref();
  if (process.platform === 'linux') setInterval(() => run({ onlyQuit: true }).catch(() => {}), 3000).unref();
}

// Minecraft sessions last a day: the Microsoft accounts' sessions are renewed
// before they end (prism/accounts.js renewDue), so nobody has to sign in
// again every day. Not while a game or the engine is open: the engine keeps
// the accounts in memory and would write its own copy back over the new one.
let renewTimer = null;
function startSessionRenewal() {
  if (renewTimer) return;
  const run = async () => {
    const s = state.services;
    if (!s || !s.accounts || !state.ctx) return;
    if (s.launcher && s.launcher.anyEngineRunning && s.launcher.anyEngineRunning()) return;
    if (state.login) return; // signing in right now
    const r = await s.accounts.renewDue().catch((e) => ({ renewed: 0, failed: [{ message: String(e.message || e) }] }));
    for (const f of r.failed) console.warn(`session renewal${f.name ? ` (${f.name})` : ''}: ${f.kind || ''} ${f.message}`);
    const skins = await s.accounts.loadOfflineSkins();
    if (skins || r.renewed || r.failed.some((f) => f.kind === 'signin')) events.emit('accounts:changed', {});
  };
  setTimeout(() => run().catch(() => {}), 8000).unref();
  renewTimer = setInterval(() => run().catch(() => {}), 20 * 60 * 1000);
  renewTimer.unref();
}

// Once per data folder: the variables an earlier import hid in each profile
// go back to Ajustes → Minecraft (prism/envrepair.js); the page says so once
async function repairEnvOnce(instances) {
  const { config } = state;
  const mark = path.resolve(state.ctx.dataDir);
  if ((config.get().envRepairDone || []).includes(mark)) return;
  const { instances: list } = await instances.list();
  const r = await repairImportedEnv(state.ctx, list.filter((i) => !i.broken));
  await config.update({
    envRepairDone: [...(config.get().envRepairDone || []), mark],
    ...(r.profiles.length ? { envRepairNotice: { names: r.moved.slice(0, 8), profiles: r.profiles.length } } : {}),
  });
  if (r.profiles.length) events.emit('instances:changed', {});
}

// What Havi Hub reads from the engine's settings (a CurseForge key or meta
// server of the person's own) and the folders the page may show files from
async function refreshPrismCfgCache() {
  if (!state.ctx) return;
  try {
    const cfg = await state.ctx.loadCfg();
    // the key in the engine's settings counts as the person's own unless Havi Hub wrote it there
    const engineKey = cfg.get('FlameKeyOverride', '') || '';
    state.prismCfgKey = engineKey && keyMark(engineKey) !== (state.config.get().engineCfKeyMark || '') ? engineKey : '';
    state.metaUrl = cfg.get('MetaURLOverride', '') || '';
    state.prismModrinthToken = cfg.get('ModrinthToken', '') || ''; // (only to cover it in the logs, api/logs.js)
    const d = await state.ctx.dirs();
    state.instanceDirs = d.instanceDirs;
    state.wideRoots = d.instanceDirs.filter((r) => r && tooWide(r)); // (there only the profiles', protocol.js)
    state.allowedRoots = [state.ctx.dataDir, ...[...d.instanceDirs, d.iconsDir, d.skinsDir].filter((r) => r && !tooWide(r)), ownDir('cache'), env.RENDERER_DIR];
  } catch {
    state.wideRoots = [];
    state.allowedRoots = [state.ctx.dataDir, ownDir('cache'), env.RENDERER_DIR];
  }
  state.allowedRoots.push(...state.extraRoots);
}

function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

// Changes made outside Havi Hub (Prism Launcher, a file manager): the page
// reloads the profiles, accounts or skins
const watchers = [];
async function setupWatchers() {
  for (const w of watchers.splice(0)) {
    try {
      w.close();
    } catch {
      /* ignore */
    }
  }
  if (!state.ctx) return;
  const changed = debounce(() => events.emit('instances:changed', {}), 400);
  const accountsChanged = debounce(() => events.emit('accounts:changed', {}), 300);
  const watch = (p, cb) => {
    try {
      watchers.push(fs.watch(p, { persistent: false }, cb));
    } catch {
      /* missing folder */
    }
  };
  const d = await state.ctx.dirs();
  for (const dir of d.instanceDirs) {
    watch(dir, changed);
    try {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) if (ent.isDirectory()) watch(path.join(dir, ent.name), (ev, f) => {
        if (!f || /instance\.cfg|mmc-pack\.json/.test(f)) changed();
      });
    } catch {
      /* ignore */
    }
  }
  watch(d.iconsDir, changed);
  watch(state.ctx.dataDir, (ev, f) => {
    if (f === 'instgroups.json') changed();
    if (f === 'accounts.json' || f === 'accounts.json.sealed') accountsChanged();
    if (f && f.endsWith('.cfg')) refreshPrismCfgCache();
  });
  watch(d.skinsDir, debounce(() => events.emit('skins:changed', {}), 300));
}

// A service, or the error the page shows when the data folder is not available
function need(name) {
  if (!state.services || !state.services[name]) {
    const e = new UserError('No encuentro la carpeta de datos. Revisa Ajustes → Avanzado.');
    e.code = 'NO_DATA';
    throw e;
  }
  return state.services[name];
}

// What is kept of a profile by its name, outside its folder: the changed files
// let through in it, its history, the record of its games and what it had of
// the shared game settings. A new one of that name starts without them.
async function forgetKept(id) {
  const s = state.services;
  // (nothing kept: no looking through everyone's history, history.js gc)
  const had = s.history && fs.existsSync(s.history.profileDir(id));
  const all = [s.security && s.security.forget(id), had && s.history.clear(id), s.activity && s.activity.clear(id), s.sharedsettings && s.sharedsettings.forget(id)];
  for (const r of await Promise.allSettled(all)) if (r.status === 'rejected') console.error('kept of a profile', r.reason && r.reason.message);
}

// Not in the middle of a game or a download: what they still have to write
// would go to the new folder, or stay unfinished in the old one
function nothingGoingOn() {
  const s = state.services;
  if (!s) return;
  if (s.launcher.anyEngineRunning() || s.launcher.runningIds().length) throw new UserError('Cierra el juego antes');
  if (s.tasks.running().some((x) => x.kind !== 'engine')) throw new UserError('Espera a que terminen las tareas en curso.');
}

Object.assign(module.exports, { initPrism, nothingGoingOn, forgetKept, sealAccounts, accountsProtection, applyDownloadLimits, need, prepareEngineData, refreshPrismCfgCache, setupWatchers, allowRoots, msaClientIdNow });
