// CurseForge's own download page in a window of Havi Hub, for the files whose
// authors only allow downloads from there (platforms/blocked.js). The page is
// shown as it is; the download it starts is handed to onDownload.
const { app, BrowserWindow, session, shell } = require('electron');
const path = require('node:path');
const { BlockedDownloads } = require('../platforms/blocked');
const { UserError } = require('../../shared/usertext');
const state = require('./state');
const env = require('./env');
const events = require('./events');
const { need } = require('./services');

function curseSiteAllowed(url) {
  try {
    const u = new URL(url);
    if (process.env.HAVIHUB_CF_SITE && u.origin === new URL(process.env.HAVIHUB_CF_SITE).origin) return true;
    return u.protocol === 'https:' && /(^|\.)(curseforge\.com|forgecdn\.net)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

function openCurseBrowser({ onDownload, onClosed }) {
  const ses = session.fromPartition('persist:curseforge-site');
  // the same identity as any browser: the site then serves its normal page
  ses.setUserAgent(app.userAgentFallback.replace(/\s(?:Electron|havi-hub|HaviHub)\/\S+/gi, ''));
  const { win } = state;
  const w = new BrowserWindow({
    width: 1180,
    height: 820,
    parent: win && !win.isDestroyed() && win.isVisible() ? win : undefined,
    title: 'Havi Hub · CurseForge',
    icon: path.join(env.RENDERER_DIR, 'static', 'icon.png'),
    backgroundColor: '#0d0d0d',
    autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  w.removeMenu();
  // pop-ups stay closed (ads); one that is the file itself is downloaded here
  w.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (curseSiteAllowed(url) && (/forgecdn\.net$/i.test(u.hostname) || /\/download(\/|$)|\/api\/v1\/mods\//.test(u.pathname))) setImmediate(() => !w.isDestroyed() && w.webContents.downloadURL(url));
    } catch {
      /* not a URL */
    }
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (!curseSiteAllowed(url)) e.preventDefault();
  });
  w.on('page-title-updated', (e) => e.preventDefault());
  const handler = (_e, item) => onDownload(item);
  ses.on('will-download', handler);
  w.on('closed', () => {
    ses.removeListener('will-download', handler);
    onClosed();
  });
  return {
    load: (url) => {
      if (!w.isDestroyed() && curseSiteAllowed(url)) w.loadURL(url).catch(() => {});
    },
    close: () => {
      if (!w.isDestroyed()) w.destroy();
    },
    setTitle: (text) => {
      if (!w.isDestroyed()) w.setTitle(text);
    },
  };
}

let blockedDownloads = null;
function getBlockedDownloads() {
  if (blockedDownloads) return blockedDownloads;
  const PACK_FOLDERS = ['mods', 'resourcepacks', 'shaderpacks', 'datapacks', 'saves'];
  blockedDownloads = new BlockedDownloads({
    openBrowser: openCurseBrowser,
    // (with the test network nothing outside the app is opened)
    openExternal: (url) => curseSiteAllowed(url) && !process.env.HAVIHUB_MOCK_NET && shell.openExternal(url),
    downloadsDir: () => process.env.HAVIHUB_DOWNLOADS_DIR || app.getPath('downloads'),
    emit: events.emit,
    // the file is on this computer now: the install that was waiting for it finishes
    complete: async (entry) => {
      const r = entry.resume || {};
      if (r.kind === 'pack') {
        if (!PACK_FOLDERS.includes(r.folder) || !r.version || !r.version.files || !r.version.files[0]) throw new UserError('Archivo de modpack no válido');
        r.version.files[0].filename = path.basename(String(r.version.files[0].filename));
        await need('modpacks').placeFile({ game: String(r.game), folder: r.folder, version: r.version, mod: r.mod });
        events.emit('content:changed', {});
        return;
      }
      const out = r.kind === 'world' ? await need('platforms').installWorld(r.args) : await need('platforms').install(r.args);
      if (out.failed && out.failed.length) throw new Error(out.failed[0].reason);
      if (out.blocked && out.blocked.length) throw new UserError('No se pudo instalar el archivo descargado.');
    },
  });
  return blockedDownloads;
}

// the person closed the dialog of files to download by hand
function cancelBlockedDownloads() {
  if (blockedDownloads) blockedDownloads.cancel();
}

module.exports = { getBlockedDownloads, cancelBlockedDownloads };
