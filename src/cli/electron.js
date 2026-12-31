// Electron's place in the terminal: what asks for "electron" there gets this
// (boot.js), so the core is the same code as the window's. It gives what the core needs without a window. The rest can be
// loaded, but using it is an error that says what was missing: an empty
// answer would be taken for a good one.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { configHome, systemLanguage } = require('./place');
const { makeSafeStorage } = require('./keyring');

const missing = (name) => Object.assign(new Error(`Not available in the terminal: ${name}`), { code: 'NOT_IN_TERMINAL' });
function absent(name) {
  const refuse = () => {
    throw missing(name);
  };
  return new Proxy(function () {}, {
    get: (_, k) => (typeof k === 'symbol' || k === 'then' ? undefined : absent(`${name}.${k}`)),
    apply: refuse,
    construct: refuse,
  });
}
// what is given, and an error for what is not
const only = (name, has) => new Proxy(has, { get: (o, k) => (k in o || typeof k === 'symbol' || k === 'then' ? o[k] : absent(name ? `${name}.${k}` : String(k))) });

// ------------------------------------------------------------ app
const packaged = /\.asar([\\/]|$)/.test(__dirname);
const home = () => process.env.HOME || os.homedir();

// ~/Downloads and ~/Desktop have other names in other languages
function userDir(key, usual) {
  try {
    const m = new RegExp(`^XDG_${key}_DIR="(.*)"`, 'm').exec(fs.readFileSync(path.join(configHome(), 'user-dirs.dirs'), 'utf8'));
    if (m) return m[1].replace(/^\$HOME/, home());
  } catch {
    /* not set: the usual one */
  }
  return path.join(home(), usual);
}
const own = {}; // the ones set with setPath
const PATHS = {
  home,
  appData: () => configHome(),
  userData: () => path.join(configHome(), 'havihub'),
  temp: () => os.tmpdir(),
  downloads: () => userDir('DOWNLOAD', 'Downloads'),
  desktop: () => userDir('DESKTOP', 'Desktop'),
  videos: () => userDir('VIDEOS', 'Videos'),
};
function getPath(name) {
  if (own[name]) return own[name];
  if (!Object.hasOwn(PATHS, name)) throw missing(`app.getPath('${name}')`);
  return PATHS[name]();
}

// es_CL.UTF-8 → es-CL
function locale() {
  const m = /^([a-z]{2,3})(?:_([A-Z]{2}))?/.exec(systemLanguage());
  return m ? [m[1], m[2]].filter(Boolean).join('-') : 'en-US';
}

const app = only('app', {
  isPackaged: packaged,
  commandLine: { appendSwitch() {} },
  on() {},
  getPath,
  setPath: (name, dir) => void (own[name] = dir),
  getAppPath: () => (packaged ? __dirname.replace(/(\.asar).*$/, '$1') : path.dirname(__dirname)),
  getName: () => 'Havi Hub',
  getVersion: () => (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0'),
  getLocale: locale,
  getPreferredSystemLanguages: () => [locale()],
});

// ------------------------------------------------------------ the desktop
function open(target) {
  return new Promise((resolve) => {
    const child = spawn('xdg-open', [target], { detached: true, stdio: 'ignore' });
    child.on('error', (e) => resolve(e.message));
    child.on('spawn', () => resolve(''));
    child.unref();
  });
}
const shell = only('shell', {
  openPath: open,
  openExternal: async (url) => void (await open(url)),
  showItemInFolder: (p) => void open(path.dirname(p)),
  trashItem: (p) =>
    new Promise((resolve, reject) => {
      execFile('gio', ['trash', '--', p], { timeout: 60000 }, (e, _out, err) => (e ? reject(new Error(String(err || e.message).trim())) : resolve()));
    }),
});

// (run by plain Node, in the tests, there is no Electron to ask)
const safeStorage = process.versions.electron
  ? makeSafeStorage({
      exe: process.execPath,
      args: packaged ? [] : [path.dirname(__dirname)],
      cacheFile: () => path.join(getPath('userData'), 'terminal-keyring.json'),
      version: process.versions.electron,
    })
  : { isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'unknown' };

const inPath = (name) => (process.env.PATH || '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, name)));
class Notification {
  constructor({ title = '', body = '' } = {}) {
    this.text = [title, body];
  }
  static isSupported() {
    return inPath('notify-send');
  }
  on() {} // (a click has no window to bring back)
  show() {
    const child = spawn('notify-send', ['--app-name=Havi Hub', '--', ...this.text], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  }
}

module.exports = only('', {
  app,
  shell,
  Notification,
  protocol: only('protocol', { registerSchemesAsPrivileged() {} }),
  // (the pictures are the window's: here there is none to look at)
  nativeImage: only('nativeImage', { createFromPath: () => ({ isEmpty: () => true }) }),
  safeStorage: only('safeStorage', safeStorage),
  net: undefined, // util/http.js goes on with Node's fetch
});
