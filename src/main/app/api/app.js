// API: the app itself — its state and settings, the data folder, files and
// windows, the clipboard, the Linux menu entry, background tasks and closing.
const { shell, clipboard, nativeImage } = require('electron');
const path = require('node:path');
const fsp = require('node:fs/promises');
const os = require('node:os');
const http = require('../../util/http');
const { exists } = require('../../util/fsx');
const { insideProgram } = require('../../util/winsys');
const { sizeOf, safeToDecode, readImage } = require('../../util/image');
const { removeUserMenuEntry, userMenuEntryState, installSystemMenuEntry } = require('../../prism/shortcuts');
const { UserError } = require('../../../shared/usertext');
const { prepareNew } = require('../../datadir');
const { withHidden, withoutHidden } = require('../../../shared/hiddenProjects.js');
const { withFavorite, withoutFavorite } = require('../../../shared/favorites.js');
const state = require('../state');
const env = require('../env');
const { defaultDataDir, installKind, installChannel, osLabel, systemLocale, canMinimize } = require('../system');
const { curseforgeKeySource, CF_BUILD_KEY } = require('../curseforge-key');
const { initPrism, nothingGoingOn, need, applyDownloadLimits, prepareEngineData } = require('../services');
const { emit, pageReady } = require('../events');
const { hideToTray, quitApp, closeAnswered, refreshTrayMenu } = require('../tray');
const { rezoom, minimizeWindow } = require('../window');
const { gameSound } = require('../game-assets');
const { syncLinuxMenu } = require('../linux-menu');
const { restart } = require('../second-launch');
const { takePendingLaunch } = require('../launch-args');
const { themeColors } = require('../../../shared/themes');
const { takePendingPack } = require('../open-pack');
const { pickFiles, pickFolder, wasPicked, saveDialog, openPath } = require('../helpers');

// files the interface may open: folders and pictures (see 'app.openPath')
const OPENABLE_FILE = /\.(png|jpe?g|gif|webp|bmp)$/i;
// settings with methods of their own, which take only what the person chose
// in a dialog (the program to run as the engine, the folder for the data)
const OWN_METHOD = ['dataDir', 'engineExe'];
// settings Havi Hub keeps for itself or changes with methods of their own
// (what a game may reach, the folders shared with other programs): never here
const NOT_HERE = ['sync', 'sharedInstances', 'previousVersions', 'envRepairDone', 'engineCfKeyMark', 'legacyPrismDir', 'groupImages'];
const NOT_HERE_SANDBOX = ['folders', 'off', 'allow', 'ack', 'netProfile', 'netAllow', 'netSeen'];
// what the page sets whole, with app.setConfigKey
const WHOLE_KEYS = new Set(['palette', 'inGameDefaults', 'envRepairNotice']);

// Everything loaded from the data folder in the settings
async function openData() {
  const first = !state.engine;
  await initPrism();
  // (what main.js does at the start, when the folder is there)
  if (first && state.engine) state.engine.check({ force: true });
  emit('instances:changed', {});
  emit('accounts:changed', {});
  emit('skins:changed', {});
}
let opening = null; // one at a time

const handlers = {
  // ---- app ----
  'app.state': async () => ({
    config: state.config.snapshot(),
    prism: state.dataProblem || !state.ctx ? { dataDir: '', why: 'other', ...(state.dataProblem && { dataDir: state.dataProblem.dir, why: state.dataProblem.why }), ok: false, defaultDataDir: defaultDataDir() } : { dataDir: state.ctx.dataDir, ok: true, defaultDataDir: defaultDataDir() },
    engine: state.engine ? state.engine.status() : null,
    sharing: state.sharing ? await state.sharing.status().catch(() => null) : null,
    platform: process.platform,
    // no minimize button where the desktop can't minimize (it would freeze the window)
    canMinimize: canMinimize(),
    version: env.APP_VERSION,
    installKind: installKind(),
    installChannel: installChannel(),
    osLabel: osLabel(),
    locale: systemLocale(),
    totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
    cfKeySource: curseforgeKeySource(),
    discordBuiltin: Boolean(require('../../buildinfo').DISCORD_APP_ID),
    cfBuiltin: Boolean(CF_BUILD_KEY),
    clockOffset: env.CLOCK_OFFSET,
    accountsProtection: require('../services').accountsProtection(),
    update: state.updater ? state.updater.status() : null, // (last: nothing is waited for after it)
  }),
  // a sound of the game (fireworks, the scare), or null if it is not on this computer
  'season.sound': async (name) => {
    return gameSound(name);
  },
  'app.updateConfig': async (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new UserError('Ajuste no válido');
    if (NOT_HERE.some((k) => k in patch) || (patch.sandbox && NOT_HERE_SANDBOX.some((k) => k in Object(patch.sandbox)))) throw new UserError('Ajuste no válido');
    patch = { ...patch };
    for (const k of OWN_METHOD) delete patch[k];
    await state.config.update(patch);
    emit('config:changed');
    if (patch && 'language' in patch) refreshTrayMenu();
    if (patch && ('discord' in patch || 'language' in patch)) require('../discord-presence').refresh();
    // a smaller cache limit: trimmed now
    // the accounts encrypted, or back to plain, as the setting says (prism/accountvault.js)
    if (patch && patch.privacy && 'sealAccounts' in patch.privacy) await require('../services').sealAccounts();
    if (patch && 'contentStore' in patch) require('../../contentStore').prune().catch((e) => console.error('store prune', e.message));
    if (patch && 'downloads' in patch) {
      applyDownloadLimits();
      // the engine reads its settings when it starts: written now for its next start
      if (state.ctx) prepareEngineData().catch((e) => console.error('engine data', e));
    }
    if (patch && ('uiScale' in patch || 'autoScale' in patch)) {
      rezoom();
    }
    return state.config.snapshot();
  },
  // "No mostrar más": a project left out of every list from now on, and back
  'projects.hide': async (project) => {
    await state.config.replaceKey('hiddenProjects', withHidden(state.config.get().hiddenProjects, project));
    emit('config:changed');
    return state.config.snapshot();
  },
  // favorites: a star on a project, to find it again from any profile
  'projects.favorite': async (project) => {
    await state.config.replaceKey('favoriteProjects', withFavorite(state.config.get().favoriteProjects, project));
    emit('config:changed');
    return state.config.snapshot();
  },
  'projects.unfavorite': async (key) => {
    await state.config.replaceKey('favoriteProjects', withoutFavorite(state.config.get().favoriteProjects, String(key || '')));
    emit('config:changed');
    return state.config.snapshot();
  },
  'projects.unhide': async (key) => {
    await state.config.replaceKey('hiddenProjects', withoutHidden(state.config.get().hiddenProjects, String(key || '')));
    emit('config:changed');
    return state.config.snapshot();
  },
  'app.setConfigKey': async (key, value) => {
    if (!WHOLE_KEYS.has(key)) throw new UserError('Ajuste no válido');
    await state.config.replaceKey(key, key === 'palette' ? themeColors(value) || {} : value);
    emit('config:changed');
    return state.config.snapshot();
  },
  // Advanced: use another folder for Havi Hub's data (files are not moved)
  'app.setDataDir': async (dir) => {
    if (dir && !wasPicked(dir)) throw new UserError('Elige la carpeta con "Cambiar".');
    // (an installed copy: a .zip one is only ever replaced by hand)
    if (dir && process.platform === 'win32' && installKind() === 'installed') {
      const [folder, exe] = await Promise.all([dir, process.execPath].map((p) => fsp.realpath(p).catch(() => p)));
      if (insideProgram(folder, exe)) throw new UserError('Esa es la carpeta del programa, que se borra entera en cada actualización. Elige otra.');
    }
    nothingGoingOn();
    // (one that is no good must not stay in the settings: the next start would have no profiles)
    if (dir) await prepareNew(dir);
    const before = state.config.get().dataDir || '';
    await state.config.update({ dataDir: dir || '' });
    try {
      await openData();
    } catch (e) {
      await state.config.update({ dataDir: before });
      await initPrism().catch((x) => console.error('initPrism', x.message));
      throw e;
    }
    return handlers['app.state']();
  },
  // the data folder wasn't there at the start (its disk not connected): again
  'app.retryDataDir': async () => {
    if (state.dataProblem || !state.ctx) {
      opening = opening || openData().finally(() => {
        opening = null;
      });
      await opening.catch((e) => console.error('initPrism', e.message));
    }
    return handlers['app.state']();
  },
  'app.setEngineExe': async (exe) => {
    if (exe && !wasPicked(exe)) throw new UserError('Elige el programa con "Elegir…".');
    if (exe && !(await exists(exe))) throw new UserError('No se encontró ese programa. Elígelo otra vez.');
    await state.config.update({ engineExe: exe || '' });
    if (!exe) state.engine.check({ force: true });
    return state.engine.status();
  },
  'app.openDataDir': async () => state.ctx && openPath(state.ctx.dataDir),
  'app.openExternal': async (url) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
  },
  // folders and pictures (the interface opens nothing else): opening any other
  // file would run it if it is a program
  'app.openPath': async (p) => {
    const st = await fsp.stat(String(p || '')).catch(() => null);
    if (!st || (!st.isDirectory() && !OPENABLE_FILE.test(String(p)))) throw new UserError('Solo se pueden abrir carpetas e imágenes.');
    return openPath(p);
  },
  'app.showItem': async (p) => shell.showItemInFolder(p),
  'app.pickFiles': async (opts) => pickFiles(opts),
  'app.pickFolder': async (opts = {}) => pickFolder(opts),
  'app.saveDialog': async (opts = {}) => saveDialog(opts),
  'app.window': async (action) => {
    if (!state.win) return false;
    if (action === 'minimize') minimizeWindow();
    else if (action === 'maximize') state.win.isMaximized() ? state.win.unmaximize() : state.win.maximize();
    else if (action === 'close') state.win.close();
    return state.win.isMaximized();
  },
  'app.copyImage': async (p) => {
    if (!safeToDecode(await sizeOf(String(p || '')))) throw new UserError('No se pudo leer esa imagen. Prueba con otra.');
    const image = nativeImage.createFromPath(p);
    if (image.isEmpty()) throw new UserError('No se pudo leer esa imagen. Prueba con otra.');
    // Electron's newer clipboard takes items by type (like the web one); the older one takes the image
    const { ClipboardItem } = require('electron');
    if (typeof ClipboardItem === 'function') {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })]);
    } else clipboard.writeImage(image);
    return true;
  },
  'app.copyText': async (t) => {
    clipboard.writeText(String(t));
    return true;
  },
  'app.fetchImage': async (url) => {
    // Remote image -> data URL (avoids CORS issues in the 3D skin viewer)
    if (!/^https:\/\//.test(url)) throw new UserError('Ese enlace no es válido');
    const { data, ext } = readImage(await http.getBuffer(url, { max: http.MAX_PICTURE }));
    return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${data.toString('base64')}`;
  },

  // ---- Havi Hub's own updates (appupdate.js)
  // looked for by hand; installed only when the person says yes
  'update.check': async () => (state.updater ? state.updater.check({ asked: true }) : null),
  'update.install': async () => (state.updater ? state.updater.check({ asked: true, install: true }) : null),
  // "Ahora no": asked again some days later
  'update.later': async () => (state.updater ? state.updater.later() : null),
  // the download that is going on is not wanted any more
  'update.cancel': async () => (state.updater ? state.updater.stop() : null),
  // whether it looks on its own
  'update.setLook': async (on) => {
    await state.config.update({ appUpdateCheck: on === true });
    emit('config:changed');
    if (!state.updater) return null;
    if (on === true) state.updater.check();
    else state.updater.stop();
    return state.updater.status();
  },
  // close this copy and open the new one: never while a game is open
  'update.restart': async () => {
    if (!state.updater || !state.updater.ready) return false;
    if (state.updater.gameOpen()) throw new UserError('Cierra el juego antes de reiniciar Havi Hub.');
    restart({ start: await state.updater.beforeRestart() });
    return true;
  },

  // ---- Linux: Havi Hub in the application menu
  'linux.menuState': async () => {
    if (process.platform !== 'linux') return { supported: false };
    const st = await userMenuEntryState();
    return { supported: true, appImage: Boolean(process.env.APPIMAGE), ...st, enabled: state.config.get().linuxMenu !== false };
  },
  'linux.menuInstall': async () => {
    await state.config.update({ linuxMenu: true });
    return syncLinuxMenu(true);
  },
  'linux.menuRemove': async () => {
    await state.config.update({ linuxMenu: false });
    await removeUserMenuEntry();
    return handlers['linux.menuState']();
  },
  'linux.menuInstallSystem': async () => {
    if (!process.env.APPIMAGE) throw new UserError('Esta opción es para la versión AppImage. Con el paquete .deb ya aparece para todos los usuarios.');
    const iconFile = path.join(env.RENDERER_DIR, 'static', 'icon.png');
    const r = await installSystemMenuEntry({ appImage: process.env.APPIMAGE, iconFile });
    return { ...r, ...(await handlers['linux.menuState']()) };
  },
  // ---- tasks ----
  'tasks.list': async () => (state.services ? state.services.tasks.list() : []),
  'tasks.clear': async () => state.services && state.services.tasks.clearFinished(),
  'tasks.cancel': async (id) => (state.services ? state.services.tasks.cancel(Number(id)) : false),
  'tasks.pause': async (id) => (state.services ? state.services.tasks.pause(Number(id)) : false),
  'tasks.resume': async (id) => (state.services ? state.services.tasks.resume(Number(id)) : false),
  // the instance a shortcut asked to start (taken once)
  'app.takePendingLaunch': async () => takePendingLaunch(),
  // a .mrpack opened with Havi Hub, with what it holds, for the question before importing it
  'app.takePendingPack': async () => {
    const file = takePendingPack();
    if (!file) return null;
    return need('modpacks').packInfo(file);
  },
  // the page of a window that woke up from the tray is ready (sleep.js)
  'ui.ready': async () => {
    pageReady();
    return true;
  },
  // The answer to "there are tasks running" when the window was being closed
  'app.closeChoice': async (choice) => {
    closeAnswered();
    if (choice !== 'stop') require('../second-launch').cancelNewOnQuit();
    if (choice === 'background') {
      hideToTray({ reason: 'close' });
      return true;
    }
    if (choice !== 'stop') return false;
    const tasks = state.services && state.services.tasks;
    if (tasks) {
      await tasks.cancelAll();
      // moving folders can't stop half way: close as soon as that ends
      if (tasks.running().length) {
        emit('app:closing', { waiting: tasks.running().map((t) => t.title) });
        await tasks.waitForUncancelable();
      }
    }
    quitApp(true);
    return true;
  },
};

module.exports = handlers;
