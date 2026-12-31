// Where this copy of Havi Hub keeps things and how it runs: its data and
// engine folders, how it was installed, the system's language, how to start it
// again, and its icon for the engine's windows.
const { app, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { DIR_NAME } = require('../migrate');
const { startWindowHelper } = require('../winhelper');
const env = require('./env');
const { canMinimize } = require('../util/desktop');

// One of Havi Hub's own folders: 'launcher' (the profiles), 'engine', 'java',
// 'consoles' or 'cache'. On Linux in ~/.local/share/havihub (~/.cache/havihub
// the cache: env.settleFolders); elsewhere in the settings' folder.
function ownDir(name) {
  return env.dirs[name] || path.join(app.getPath('userData'), name);
}

function defaultDataDir() {
  return ownDir('launcher');
}

function engineDir() {
  if (process.env.HAVIHUB_ENGINE_DIR) return process.env.HAVIHUB_ENGINE_DIR;
  if (env.legacy.localDir) return path.join(env.legacy.localDir, 'engine');
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, DIR_NAME, 'engine');
  return ownDir('engine');
}

// a program (or library) that comes with Havi Hub for Windows, or null
function helperFile(name) {
  const file = app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, '..', 'build', 'helper', name);
  return fs.existsSync(file) ? file : null;
}

// Engine windows titled "Havi Hub" with Havi Hub's icon (Windows only)
function watchEngineWindows(exe) {
  startWindowHelper({
    engineDir: engineDir(),
    exe,
    appId: env.APP_ID,
    title: 'Havi Hub',
    resourcesDir: app.isPackaged ? process.resourcesPath : null,
    devRoot: app.isPackaged ? null : path.join(__dirname, '..'),
    logFile: process.env.HAVIHUB_WINDOWS_LOG || '',
  });
}

// How this copy runs: 'installed' (Setup.exe), 'portable', 'unpacked' (zip) or 'dev'
function installKind() {
  if (!app.isPackaged) return 'dev';
  if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
  if (process.platform === 'win32' && fs.existsSync(path.join(path.dirname(process.execPath), `Uninstall ${app.getName()}.exe`))) return 'installed';
  return 'unpacked';
}

// How this copy was installed, in the words of the bug report's list (see
// src/shared/bugreport.js): 'setup', 'portable', 'appimage', 'deb', 'source',
// or '' when it is none of them (a build for macOS)
function installChannel() {
  const kind = installKind();
  if (kind === 'dev') return 'source';
  if (process.platform === 'win32') return kind === 'installed' ? 'setup' : 'portable';
  if (process.platform === 'linux') return process.env.APPIMAGE ? 'appimage' : 'deb';
  return '';
}

// The system's name and version for a bug report: "Windows 11 (build 26100)",
// "Ubuntu 24.04.1 LTS (Wayland)" or "macOS 15.1"
function osLabel() {
  const version = (process.getSystemVersion && process.getSystemVersion()) || os.release();
  if (process.platform === 'win32') {
    const build = Number(String(version).split('.')[2]) || 0;
    return `Windows ${build >= 22000 ? 11 : 10}${build ? ` (build ${build})` : ''}`;
  }
  if (process.platform === 'darwin') return `macOS ${version}`;
  if (process.platform === 'linux') {
    let name = 'Linux';
    try {
      const m = fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]*)"?$/m);
      if (m && m[1]) name = m[1];
    } catch {
      /* no os-release: just "Linux" */
    }
    const session = String(process.env.XDG_SESSION_TYPE || '').toLowerCase();
    const shown = session === 'wayland' ? 'Wayland' : session === 'x11' ? 'X11' : '';
    return shown ? `${name} (${shown})` : name;
  }
  return `${process.platform} ${version}`;
}

function systemLocale() {
  return (app.getPreferredSystemLanguages && app.getPreferredSystemLanguages()[0]) || app.getLocale();
}

// How to start this copy of Havi Hub again: the AppImage file (not its
// temporary mount), the portable .exe, or the installed program.
function selfCommand() {
  if (!app.isPackaged) return { exe: process.execPath, preArgs: [app.getAppPath()] };
  if (process.env.PORTABLE_EXECUTABLE_FILE) return { exe: process.env.PORTABLE_EXECUTABLE_FILE, preArgs: [] };
  if (process.platform === 'linux' && process.env.APPIMAGE) return { exe: process.env.APPIMAGE, preArgs: [] };
  return { exe: process.execPath, preArgs: [] };
}

// Havi Hub's icon at a given size as BGRA pixels with straight alpha (for the
// engine program's own icon, see engine-brand.js)
let appIconImage = null;
function appIconBitmap(size) {
  try {
    if (!appIconImage) appIconImage = nativeImage.createFromPath(path.join(env.RENDERER_DIR, 'static', 'icon.png'));
    if (appIconImage.isEmpty()) return null;
    const bmp = appIconImage.resize({ width: size, height: size, quality: 'best' }).toBitmap({ scaleFactor: 1 });
    if (bmp.length !== size * size * 4) return null;
    for (let i = 0; i < bmp.length; i += 4) {
      const a = bmp[i + 3];
      if (a === 0 || a === 255) continue; // stored premultiplied
      bmp[i] = Math.min(255, Math.round((bmp[i] * 255) / a));
      bmp[i + 1] = Math.min(255, Math.round((bmp[i + 1] * 255) / a));
      bmp[i + 2] = Math.min(255, Math.round((bmp[i + 2] * 255) / a));
    }
    return bmp;
  } catch {
    return null;
  }
}

module.exports = { ownDir, defaultDataDir, engineDir, helperFile, watchEngineWindows, installKind, installChannel, osLabel, systemLocale, selfCommand, appIconBitmap, canMinimize };
