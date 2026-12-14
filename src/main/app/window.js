// The main window: its size, how big everything is drawn in it (Settings →
// Themes → Interface size, Ctrl +/-), closing it, and the links it opens.
const { BrowserWindow, screen, shell } = require('electron');
const path = require('node:path');
const state = require('./state');
const env = require('./env');
const applog = require('../applog');
const events = require('./events');
const tray = require('./tray');
const { canMinimize } = require('./system');

// How big everything is drawn. The size chosen in Settings is the one of a
// window that fills the screen. A smaller window draws its contents a little
// smaller, so more of them fit, but only down to what is still comfortable:
// ordinary text never under about 14 real pixels on this screen (which also
// keeps buttons around 35 pixels tall, easy to hit). Below that the contents
// keep their size and the window simply stops getting smaller.
const READABLE_PX = 14; // ordinary text (16 px in the layout), in real screen pixels
function autoScaling() {
  if (process.env.HAVIHUB_ZOOM || !state.config || state.config.get().autoScale === false) return false;
  return !process.env.HAVIHUB_MOCK_NET || Boolean(process.env.HAVIHUB_AUTOSCALE); // the tests measure fixed layouts
}
// the smallest the contents may get, as a part of their full size (1 = they never shrink)
function fitFloor(display) {
  const d = display || screen.getPrimaryDisplay();
  return Math.max(0.6, Math.min(1, READABLE_PX / (16 * (d.scaleFactor || 1) * baseZoom())));
}
function fitFactor() {
  const win = state.win;
  if (!autoScaling() || !win || win.isDestroyed()) return 1;
  const [w, h] = win.getContentSize();
  const display = screen.getDisplayMatching(win.getBounds());
  const fit = Math.min(1, w / display.workAreaSize.width, h / display.workAreaSize.height);
  const floor = fitFloor(display);
  // full size while the window takes most of the screen, the floor from about half of it, and a smooth way between
  const t = Math.max(0, Math.min(1, (fit - 0.55) / 0.4));
  return floor + (1 - floor) * t * t * (3 - 2 * t);
}

function baseZoom() {
  const scale = Math.max(50, Math.min(200, Number(state.config.get().uiScale) || 100)) / 100;
  return Number(process.env.HAVIHUB_ZOOM) || env.BASE_ZOOM * scale;
}

function zoomFactor() {
  return baseZoom() * fitFactor();
}

// the smallest window: with the contents at their smallest, the layout still fits
function minimumSize() {
  const win = state.win;
  const z = baseZoom() * (autoScaling() ? fitFloor(win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : null) : 1);
  return [Math.round(1040 * z), Math.round(660 * z)];
}

let lastZoom = 0;
// when Alt+F4 was last pressed in the window (0: not since the last close)
let keyCloseAt = 0;
function applyZoom() {
  const win = state.win;
  if (!win || win.isDestroyed()) return;
  if (!process.env.HAVIHUB_NO_MIN) win.setMinimumSize(...minimumSize()); // (tests: a tiling window manager ignores it anyway)
  const z = zoomFactor();
  if (Math.abs(z - lastZoom) < 0.004) return;
  lastZoom = z;
  win.webContents.setZoomFactor(z);
}

// the interface size changed in Settings: draw again even if the factor looks the same
function rezoom() {
  lastZoom = 0;
  applyZoom();
}

// resume: the bounds of a window that was put away in the tray (sleep.js)
function createWindow(resume = null) {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const z = zoomFactor();
  const w = Number(process.env.HAVIHUB_WIN_W) || Math.min(Math.round(1600 * z), Math.round(width * 0.9));
  const h = Number(process.env.HAVIHUB_WIN_H) || Math.min(Math.round(1000 * z), Math.round(height * 0.9));
  state.win = new BrowserWindow({
    width: w,
    height: h,
    ...(resume && resume.bounds ? resume.bounds : {}),
    minWidth: minimumSize()[0],
    minHeight: minimumSize()[1],
    frame: false,
    backgroundColor: '#0d0d0d',
    show: false,
    title: 'Havi Hub',
    icon: path.join(env.RENDERER_DIR, 'static', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: true, // only for the social networks' own embeddable pages (social-windows.js)
      zoomFactor: z,
    },
  });
  const win = state.win;
  applog.watchPage(win.webContents);
  // a window that stops answering (and answers again): in Havi Hub's log, to
  // tell a frozen page from a busy main process (main.js) when it hangs
  let frozenAt = 0;
  win.on('unresponsive', () => {
    frozenAt = Date.now();
    applog.write('WARN', ['[window] not responding']);
  });
  win.on('responsive', () => {
    applog.write('INFO', [`[window] responding again${frozenAt ? ` after ${Math.round((Date.now() - frozenAt) / 1000)} s` : ''}`]);
    frozenAt = 0;
  });
  win.once('ready-to-show', () => {
    if (resume && resume.maximized) state.win.maximize();
    state.win.show();
    if (resume) state.win.focus();
  });
  // "Close to the tray": the X hides the window instead of quitting
  win.on('close', (e) => {
    if (state.quitting) return;
    if (tray.askBeforeClosing()) {
      e.preventDefault();
      return;
    }
    // the first X: what should it do? (asked once, then saved). Alt+F4 just
    // closes: the question is about the X
    const byKeyboard = Date.now() - keyCloseAt < 1500;
    keyCloseAt = 0;
    if (tray.askCloseBehavior({ byKeyboard })) {
      e.preventDefault();
      return;
    }
    if (!state.config || state.config.get().closeToTray !== true) return;
    e.preventDefault();
    tray.hideToTray({ reason: 'close' });
  });
  win.webContents.on('did-finish-load', applyZoom);
  // Ctrl + / Ctrl - / Ctrl 0 and Ctrl+wheel change "Interface size" (Settings → Themes)
  const setScale = (v) => {
    const uiScale = Math.max(75, Math.min(150, Math.round(v / 5) * 5));
    state.config.update({ uiScale }).then((c) => {
      events.emit('config:changed', c);
      applyZoom();
    });
  };
  win.webContents.on('before-input-event', (e, input) => {
    // Alt+F4 closes the window through the system; remembered so the close
    // that follows is known to come from the keyboard
    if (input.type === 'keyDown' && input.alt && !input.control && !input.meta && input.key === 'F4') keyCloseAt = Date.now();
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
    const cur = Number(state.config.get().uiScale) || 100;
    let next = null;
    if (input.key === '=' || input.key === '+') next = cur + 10;
    else if (input.key === '-' || input.key === '_') next = cur - 10;
    else if (input.key === '0') next = 100;
    if (next === null) return;
    e.preventDefault();
    setScale(next);
  });
  win.webContents.on('zoom-changed', (e, direction) => setScale((Number(state.config.get().uiScale) || 100) + (direction === 'in' ? 10 : -10)));
  // the contents follow the size of the window (see fitFactor)
  lastZoom = 0;
  for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'moved']) win.on(ev, applyZoom);
  win.on('maximize', () => events.emit('window:maximized', true));
  win.on('unmaximize', () => events.emit('window:maximized', false));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('havihub://app/')) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(resume ? 'havihub://app/index.html#resume' : 'havihub://app/index.html');
  if (env.isDev) win.webContents.openDevTools({ mode: 'detach' });
}

// Minimize, where the desktop can (system.js canMinimize): elsewhere the window
// would stay on the screen, frozen. Returns whether it was minimized.
function minimizeWindow() {
  const win = state.win;
  if (!win || win.isDestroyed() || !canMinimize()) return false;
  win.minimize();
  return true;
}

Object.assign(module.exports, { createWindow, applyZoom, rezoom, minimizeWindow });
