// How this process starts, before anything else: the havihub:// scheme, the
// Chromium switches, the folders it keeps its data in (moving those with an
// older name) and the test hooks. start() is called once, first thing.
const { app, protocol } = require('electron');
const path = require('node:path');
const http = require('../util/http');
const { migrateLegacyFolders, relinkSynced, inUseOnLinux, moveToXdg, xdgRoots, DIR_NAME, LEGACY_NAMES } = require('../migrate');

const isDev = process.argv.includes('--dev');
const APP_REFERER = 'https://havihub.github.io/'; // the app's identifier (build.appId, io.github.havihub), as an address
// Same ID as the installer's Start menu shortcut, so Windows groups and pins the window under it
const APP_ID = 'io.github.havihub';
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : app.getVersion();
// the commit the build comes from (scripts/build.mjs), shown next to the version in reports
const BUILD_COMMIT = typeof __BUILD_COMMIT__ !== 'undefined' ? __BUILD_COMMIT__ : '';
// The page's files. The main process is bundled into a single dist/main.js
// (scripts/build.mjs), so __dirname is dist/ for every part of it.
const RENDERER_DIR = path.join(__dirname, 'renderer');
// Interface size: 100% matches CurseForge (whose layout is 0.8x this app's CSS px)
const BASE_ZOOM = 0.8;
// tests can move the app's clock (seasonal themes): HAVIHUB_FAKE_DATE=2026-12-31T23:59:50
const CLOCK_OFFSET = process.env.HAVIHUB_FAKE_DATE && Number.isFinite(Date.parse(process.env.HAVIHUB_FAKE_DATE)) ? Date.parse(process.env.HAVIHUB_FAKE_DATE) - Date.now() : 0;

// filled by start(): the folders with an older name, and what was moved from them
const env = {
  isDev,
  APP_REFERER,
  APP_ID,
  APP_VERSION,
  BUILD_COMMIT,
  RENDERER_DIR,
  BASE_ZOOM,
  CLOCK_OFFSET,
  legacyRoots: [],
  legacy: { userData: null, localDir: null, moved: [], from: [] },
  // where each of Havi Hub's big folders is (launcher, engine, java, consoles,
  // cache), filled by settleFolders(); left empty: inside the settings' folder
  dirs: {},
  xdg: { moved: [], kept: [] },
  start,
  settleFolders,
};

function start() {
  // (the tests' stand-in for the internet is not for the installed program)
  if (app.isPackaged) delete process.env.HAVIHUB_MOCK_NET;
  protocol.registerSchemesAsPrivileged([
    // codeCache: the page's compiled code is kept between starts, so later starts skip that work
    { scheme: 'havihub', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true } },
  ]);

  // Linux: Electron turns Vulkan on, but Chromium's native Wayland backend can't
  // draw with it ("'--ozone-platform=wayland' is not compatible with Vulkan") and
  // some NVIDIA drivers crash with it. OpenGL works on Wayland and X11 alike.
  // (Chromium also reaches Vulkan through ANGLE, hence the other two names: with only
  // 'Vulkan' off, the message above still showed on Wayland.)
  if (process.platform === 'linux') app.commandLine.appendSwitch('disable-features', 'Vulkan,DefaultANGLEVulkan,VulkanFromANGLE');
  // Less memory and background work: none of what Chromium does on its own for a
  // web browser (component updates, sync, default apps, pings), a modest disk
  // cache and a ceiling for each page's JavaScript memory
  for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-default-apps', 'disable-sync', 'disable-breakpad', 'no-pings']) app.commandLine.appendSwitch(sw);
  app.commandLine.appendSwitch('disk-cache-size', String(64 * 1024 * 1024));
  app.commandLine.appendSwitch('js-flags', '--max-old-space-size=768');
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

  // Every folder of Havi Hub is called "havihub" (Electron's own choice would be
  // the product name, "Havi Hub"): %APPDATA%\havihub, ~/.config/havihub.
  // HAVIHUB_USER_DATA is a development/test hook (never set in normal use).
  if (process.env.HAVIHUB_USER_DATA) app.setPath('userData', process.env.HAVIHUB_USER_DATA);
  else app.setPath('userData', path.join(app.getPath('appData'), DIR_NAME));
  // Folders with an older name ("Havi Hub", "havi-hub") are moved on the first start.
  // If a game or an old copy still uses them, keep using the old ones until the next start.
  env.legacyRoots = process.env.HAVIHUB_USER_DATA ? [] : LEGACY_NAMES.map((n) => path.join(app.getPath('appData'), n));
  env.legacy = process.env.HAVIHUB_USER_DATA
    ? { userData: null, localDir: null, moved: [], from: [] }
    : migrateLegacyFolders({
        appData: app.getPath('appData'),
        userData: app.getPath('userData'),
        localAppData: process.platform === 'win32' ? process.env.LOCALAPPDATA : '',
        busy: process.platform === 'linux' ? (dir) => inUseOnLinux(dir) : undefined,
      });
  if (env.legacy.userData) app.setPath('userData', env.legacy.userData);
  // links of synced profiles that still point into an old folder (another launcher was open during the move)
  else if (env.legacyRoots.length) relinkSynced(app.getPath('userData'), env.legacyRoots);
  if (process.env.HAVIHUB_MOCK_NET) {
    http.setFetch(require(process.env.HAVIHUB_MOCK_NET).fetch);
  }
}

// Linux: the big folders out of ~/.config/havihub, into ~/.local/share/havihub
// and ~/.cache/havihub (migrate.js moveToXdg). Called once this copy holds the
// single-instance lock, so no other copy of Havi Hub is using them, and before
// anything reads them. Not with HAVIHUB_USER_DATA (tests and development keep
// everything in that folder), nor while an old folder is still in use.
function settleFolders() {
  if (process.platform !== 'linux' || process.env.HAVIHUB_USER_DATA || env.legacy.userData) return;
  const { data, cache } = xdgRoots();
  const r = moveToXdg({ userData: app.getPath('userData'), data, cache, busy: (dir) => inUseOnLinux(dir) });
  env.dirs = r.dirs;
  env.xdg = { moved: r.moved, kept: r.kept };
}

module.exports = env;
