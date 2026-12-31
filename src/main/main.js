// Havi Hub - Electron main process: the order in which it starts.
//
// The parts live in ./app:
//   env.js            first thing at start: havihub:// scheme, Chromium switches, data folders
//   state.js          what the parts share (window, settings, data folder, services)
//   system.js         this copy's folders, how it was installed, its icon
//   services.js       the services behind the API, for Havi Hub's data folder
//   curseforge-key.js which CurseForge key is used, and for which downloads
//   events.js         what the main process tells the page
//   window.js         the main window and its size
//   tray.js           the tray icon, quitting, bringing the window back
//   update.js         Havi Hub's own updates
//   sleep.js          putting the window away while hidden in the tray
//   protocol.js       havihub:// (the page's files, pictures, previews)
//   ipc.js + api/     what the page can ask for, by area
//   second-launch.js Havi Hub opened again while open: this one to the front; starting it again after an update
//   owner.js, desk.js  who works on the data, and what a terminal may ask the window for
//   accounts-helper.js  opened by the terminal for the encrypted accounts
//   light.js          "havihub cli": the terminal instead of the window (src/cli)
//   …and smaller ones: repair, server pings, the game's assets, shortcut
//   launches, the Linux menu, CurseForge's site and the social networks' windows.
// (opened by dist/cli.js, in Node mode: src/cli/boot.js)
if (globalThis.havihubTerminal) {
  require('../cli/main');
  return;
}

const { app, dialog, BrowserWindow, session, shell, nativeImage, safeStorage } = require('electron');
const path = require('node:path');

// "havihub cli": not this program but the terminal's, before the rest is loaded
const light = require('./app/light');
const cli = light.cliArgs(process.argv, { dev: Boolean(process.defaultApp) });
if (cli) {
  if (process.platform === 'linux') light.switchToLight(cli, { script: path.join(__dirname, 'cli.js') });
  const es = /^es/i.test(app.getLocale() || Intl.DateTimeFormat().resolvedOptions().locale);
  dialog.showErrorBox('Havi Hub', es ? 'La terminal solo está disponible en Linux por ahora.' : 'The terminal is only available on Linux for now.');
  process.exit(1);
}
// opened by the terminal for a moment, for the encrypted accounts: nothing else
const accountsHelper = require('./app/accounts-helper');
const forAccounts = accountsHelper.wanted(process.argv);
if (forAccounts) {
  accountsHelper.run(forAccounts, { app, safeStorage });
  return;
}

const fsp = require('node:fs/promises');
const os = require('node:os');

const { AppConfig } = require('./appconfig');
const { readMetadata } = require('./prism/content');
const { repairLinuxShortcuts } = require('./prism/shortcuts');
const { mainLanguage } = require('../shared/language');
const { closeLogins, cleanOldLogins } = require('./engine');
const { startLoginPage } = require('./loginpage');
const social = require('./social');
const { repairShortcuts } = require('./migrate');

const env = require('./app/env');
const applog = require('./applog');
const state = require('./app/state');
const { ownDir, systemLocale, selfCommand } = require('./app/system');
const curseforgeKey = require('./app/curseforge-key');
const { initPrism } = require('./app/services');
const events = require('./app/events');
const { createWindow } = require('./app/window');
const { ensureTray } = require('./app/tray');
const sleep = require('./app/sleep');
const { registerProtocol } = require('./app/protocol');
const { registerIpc } = require('./app/ipc');
const { api } = require('./app/api');
const { launchFromArgs, secondArgs } = require('./app/launch-args');
const { openPack, openPackFromArgs } = require('./app/open-pack');
const secondLaunch = require('./app/second-launch');
const update = require('./app/update');
const settingsNotice = require('./app/settings-notice');
const { serve, takeOver } = require('./app/desk');
const { syncLinuxMenu } = require('./app/linux-menu');
const { socialAutoload, guardGuestPages } = require('./app/social-windows');
const { guardSession, guardFiles } = require('./app/web-guard');

// a version just downloaded, tried before it takes this one's place: it says
// which one it is and quits, before touching anything (appupdate.js)
update.answerTry(process.argv);
env.start();
// Windows starts a program in the folder of the file it was opened with: from
// here on Havi Hub works in its own
if (process.platform === 'win32' && app.isPackaged) {
  try {
    process.chdir(path.dirname(process.execPath));
  } catch {
    /* stays where it is */
  }
}
events.listenForTestEvents();
curseforgeKey.install();
registerIpc(api);
guardGuestPages();

if (!app.requestSingleInstanceLock({ argv: process.argv })) {
  app.quit();
} else {
  // The main process stalls (downloads, the window and the tray all wait on
  // it): how long, in the log, to tell such a hang from a frozen page (window.js)
  let tick = Date.now();
  setInterval(() => {
    const late = Date.now() - tick - 1000;
    tick = Date.now();
    if (late > 2000) applog.write('WARN', [`[main] busy for ${(late / 1000).toFixed(1)} s`]);
  }, 1000).unref();
  app.on('second-instance', (event, seen, cwd, data) => {
    const argv = secondArgs(seen, data);
    if (launchFromArgs(argv) || openPackFromArgs(argv) || require('./app/discord-presence').openedByDiscord(argv)) return;
    // opened again with nothing to do: the window that is open comes to the front
    secondLaunch.handleSecondLaunch();
  });
  // macOS: a .mrpack opened with Havi Hub (also before the window exists)
  app.on('open-file', (event, file) => {
    if (!/\.mrpack$/i.test(file || '')) return;
    event.preventDefault();
    if (app.isReady()) openPack(file);
    else app.whenReady().then(() => setTimeout(() => openPack(file), 0));
  });
  app.whenReady().then(async () => {
    if (process.platform === 'linux') await takePlace();
    // Linux: the profiles, the engine, Java and the cache out of ~/.config (only
    // the copy that stays open moves them, before anything reads them)
    env.settleFolders();
    // Havi Hub's own log (only the copy that stays open writes it)
    applog.install(path.join(app.getPath('userData'), 'logs'), { version: env.BUILD_COMMIT ? `${env.APP_VERSION} (${env.BUILD_COMMIT})` : env.APP_VERSION });
    for (const m of env.xdg.moved) applog.write('INFO', [`[folders] ${m.from} -> ${m.to}`]);
    for (const k of env.xdg.kept) applog.write('WARN', [`[folders] left in ${k} (in use, on another disk, or already moved)`]);
    state.config = new AppConfig(app.getPath('userData'));
    const { config } = state;
    try {
      await config.load();
    } catch (e) {
      // (without them it would stay open with no window, and with other folders)
      console.error('settings', e);
      settingsNotice.showUnreadable(config.file, e);
      return app.exit(1);
    }
    if (process.env.HAVIHUB_PRISM_DIR) {
      await config.update({ dataDir: process.env.HAVIHUB_PRISM_DIR });
      await fsp.mkdir(path.join(process.env.HAVIHUB_PRISM_DIR, 'instances'), { recursive: true }).catch(() => {});
    }
    if (process.env.HAVIHUB_TEST_CF_KEY) await config.update({ curseforgeApiKey: process.env.HAVIHUB_TEST_CF_KEY });
    for (const ses of [session.defaultSession, session.fromPartition('persist:social')]) guardSession(ses);
    guardSession(session.fromPartition('persist:curseforge-site'), { ownDownloads: true });
    guardFiles(session.defaultSession, () => (state.win && !state.win.isDestroyed() ? state.win.webContents.id : undefined));
    registerProtocol();
    await initPrism().catch((e) => console.error('initPrism', e));
    coreReady();
    // the games' questions about sites (the sandbox's proxy, app/firewall.js),
    // and what an earlier run left of a profile passed over the network
    if (process.platform === 'linux' || process.platform === 'win32') require('./app/firewall').start().catch((e) => console.error('firewall', e.message));
    // a mod's "save as" on Linux, with the desktop's own dialog
    require('./app/gamedialogs').start().catch((e) => console.error('game dialogs', e.message));
    require('./app/lan').cleanup().catch(() => {});
    // and the profiles that were half made when Havi Hub closed (prism/unfinished.js)
    if (state.ctx) require('./prism/unfinished').clean(state.ctx).then((n) => n && events.emit('instances:changed', {})).catch((e) => console.error('unfinished profiles', e.message));
    cleanOldLogins({ dataDir: state.ctx ? state.ctx.dataDir : '' }).catch(() => {});
    // YouTube's player refuses to play ("error 153") when the page that embeds
    // it does not say who it is, and a page of an app has no address to give.
    // So the player's own requests say it for it: the app's identifier, the
    // way YouTube asks apps to identify themselves.
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://www.youtube.com/embed/*', 'https://www.youtube-nocookie.com/embed/*'] }, (details, done) => {
      done({ requestHeaders: { ...details.requestHeaders, Referer: env.APP_REFERER } });
    });
    createWindow();
    // the icon next to the clock, for as long as Havi Hub is open
    ensureTray();
    require('./app/recents').soon();
    if (config.recovered) state.win.once('show', () => settingsNotice.showRecovered(config.recovered).catch((e) => console.error('settings notice', e.message)));
    // Havikun's channels: what was fetched is kept on disk, and fetched again shortly after start
    social.configure({ file: path.join(ownDir('cache'), 'social.json'), emit: events.emit });
    if (!process.env.HAVIHUB_MOCK_NET) setTimeout(() => socialAutoload() && social.warm(), 6000);
    if (!launchFromArgs(process.argv) && !openPackFromArgs(process.argv)) require('./app/discord-presence').openedByDiscord(process.argv);
    // tests: the social networks' pages are served by a stand-in on this computer
    if (process.env.HAVIHUB_SOCIAL_TEST) {
      session.fromPartition('persist:social').webRequest.onBeforeRequest({ urls: ['https://*/*'] }, (d, cb) => cb({ redirectURL: `${process.env.HAVIHUB_SOCIAL_TEST}/embed?u=${encodeURIComponent(d.url)}` }));
    }
    syncLinuxMenu().catch((e) => console.error('linux menu', e));
    // the browser tab after a Microsoft sign-in shows Havi Hub's own page (loginpage.js)
    fsp
      .readFile(path.join(env.RENDERER_DIR, 'static', 'icon.png'))
      .catch(() => null)
      .then((png) => startLoginPage({ language: () => mainLanguage(config.get().language, systemLocale()), iconPng: png ? nativeImage.createFromBuffer(png).resize({ width: 192, quality: 'best' }).toPNG() : null }));
    // Profile shortcuts made before the app moved to its new folder point to the old .exe and folders
    if (process.platform === 'win32' && app.isPackaged) {
      setTimeout(() => {
        try {
          const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
          repairShortcuts({ shell, dirs: [app.getPath('desktop')], exe, oldRoots: env.legacyRoots, newRoot: app.getPath('userData') });
        } catch (e) {
          console.error('shortcuts', e);
        }
      }, 5000);
    }
    // Linux: profile shortcuts whose program is gone (the package moved to /opt/havihub, a newer AppImage file)
    if (process.platform === 'linux' && app.isPackaged) {
      setTimeout(() => {
        const { exe, preArgs } = selfCommand();
        const apps = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
        repairLinuxShortcuts({ dirs: [app.getPath('desktop'), apps], exe, preArgs }).catch((e) => console.error('shortcuts', e));
      }, 5000);
    }
    // Every start: look for a new Prism Launcher release in the background
    // (nothing is asked while automatic updates are off, engine.js check)
    // (no engine yet: the data folder isn't there, app.retryDataDir)
    if (state.engine) setTimeout(() => state.engine.check({ force: true }), 2500);
    setInterval(() => state.engine && state.engine.check(), 6 * 3600 * 1000).unref();
    // and for a new version of Havi Hub itself
    update.start().catch((e) => console.error('update', e));
    // Discord: where a friend's "Unirse" reaches this computer (discord-presence.js)
    setTimeout(() => require('./app/discord-presence').start(), 6000).unref?.();
  });
  app.on('before-quit', () => {
    state.quitting = true;
    secondLaunch.onQuit();
    if (state.updater) state.updater.stop();
    closeLogins();
    require('./app/discord-presence').shutdown();
    require('./app/lan').stopShare().catch(() => {});
    require('./app/lan').stopListening();
    require('./app/lanworlds').shutdown();
  });
  app.on('window-all-closed', () => {
    if (sleep.isAsleep() || BrowserWindow.getAllWindows().length) return; // put away in the tray, not closed
    app.quit();
  });
}

// Linux: a terminal ("havihub cli", src/cli) may be working on the same data:
// the window takes its place, once it has ended what it was doing, and answers
// from then on what the terminals ask for. The place is free again when this
// process ends. A folder that can't be written is no reason not to open.
let coreReady = () => {};
async function takePlace() {
  const dir = app.getPath('userData');
  const over = new AbortController();
  try {
    await fsp.mkdir(dir, { recursive: true });
    await takeOver(dir, { onWait: () => settingsNotice.showWaiting(over.signal, () => app.exit(0)).catch((e) => console.error('waiting for the terminal', e.message)) });
    const ready = new Promise((r) => (coreReady = r));
    await serve({ dir, ready, subscribe: events.subscribe, call: (method, ...args) => api[method](...args) });
  } catch (e) {
    console.error('terminal', e.message);
  } finally {
    over.abort();
  }
}

module.exports = { api, readMetadata };
