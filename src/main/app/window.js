// The main window: its size, how big everything is drawn in it (Settings →
// Themes → Interface size, Ctrl +/-), closing it, and the links it opens.
const { BrowserWindow, dialog, screen, shell } = require('electron');
const path = require('node:path');
const state = require('./state');
const env = require('./env');
const { clicks } = require('./web-guard');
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

// The page's process ended by itself (no memory left, the graphics driver):
// drawn again where it was, as when it comes back from the tray. Downloads and
// the game live in this process and go on. If it happens again and again, the
// person is asked, instead of leaving them an empty window.
const GONE_MAX = 3;
const GONE_IN = 5 * 60 * 1000;
let gone = [];
async function pageGone(win, details) {
  if (state.quitting || win.isDestroyed() || win !== state.win || (details && details.reason === 'clean-exit')) return;
  events.holdEvents();
  const now = Date.now();
  gone = [...gone.filter((at) => now - at < GONE_IN), now];
  if (gone.length > GONE_MAX) {
    gone = [];
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Havi Hub',
      message: tray.words({ es: 'La ventana de Havi Hub no deja de cerrarse', en: 'The Havi Hub window keeps closing', pt: 'A janela do Havi Hub não para de fechar' }),
      detail: tray.words({
        es: 'Suele ser porque al equipo le queda poca memoria o por el controlador de la tarjeta gráfica. El juego y las descargas siguen.',
        en: 'It is usually because the computer is low on memory, or the graphics card driver. The game and the downloads go on.',
        pt: 'Geralmente é porque o computador está com pouca memória ou por causa do driver da placa de vídeo. O jogo e os downloads continuam.',
      }),
      buttons: [tray.words({ es: 'Volver a abrirla', en: 'Open it again', pt: 'Abrir de novo' }), tray.words({ es: 'Salir de Havi Hub', en: 'Quit Havi Hub', pt: 'Sair do Havi Hub' })],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 1) return tray.quitApp();
    if (win.isDestroyed()) return;
  }
  // (not inside the event itself: the process is still ending)
  setTimeout(() => !win.isDestroyed() && win === state.win && win.loadURL('havihub://app/index.html#resume'), 300);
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
  win.webContents.on('render-process-gone', (_e, d) => pageGone(win, d));
  // shown once it is drawn; and if Electron doesn't say so (some graphics
  // drivers), a moment after its page is there: never open and out of sight
  let shown = false;
  const reveal = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (resume && resume.maximized) win.maximize();
    win.show();
    if (resume) win.focus();
  };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', () => setTimeout(reveal, 3000).unref());
  // "Close to the tray": the X hides the window instead of quitting
  win.on('close', (e) => {
    if (state.quitting) return;
    if (tray.askBeforeClosing()) {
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
  // a link of the page, or of YouTube's player: in the browser, but only when
  // the person clicked
  const clicked = clicks(win.webContents);
  const outside = (url) => {
    if (/^https?:\/\//.test(url) && clicked()) shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('havihub://app/')) {
      e.preventDefault();
      outside(url);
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
