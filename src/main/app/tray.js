// The icon next to the clock: there while Havi Hub is open, whether its
// window is maximized, a window, minimized or put away. "Minimize to the tray
// while the game is open": the window leaves the taskbar and Alt+Tab; the
// icon brings it back. It comes back by
// itself when the last game closes. Also: quitting (asking first while
// something is downloading) and bringing the window to the front.
const { app, Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');
const { engineLanguage } = require('../engine');
const state = require('./state');
const env = require('./env');
const { systemLocale } = require('./system');
const events = require('./events');
const sleep = require('./sleep');
const applog = require('../applog');

let hiddenForGame = false;

function uiSpanish() {
  return engineLanguage(state.config ? state.config.get().language : '', systemLocale()) === 'es';
}

// the icon, made once and kept until Havi Hub quits
function ensureTray() {
  if (state.tray && !state.tray.isDestroyed()) return state.tray;
  const es = uiSpanish();
  const file = path.join(env.RENDERER_DIR, 'static', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  let image = nativeImage.createFromPath(file);
  // the macOS menu bar wants a small picture
  if (process.platform === 'darwin' && !image.isEmpty()) image = image.resize({ width: 18, height: 18, quality: 'best' });
  try {
    state.tray = new Tray(image);
  } catch (e) {
    console.error('tray', e);
    state.tray = null;
    return null;
  }
  state.tray.on('click', showWindow);
  state.tray.on('double-click', showWindow);
  state.tray.setToolTip('Havi Hub');
  refreshTrayMenu();
  // the menu follows the window: shown or put away
  if (!watching) {
    watching = true;
    app.on('browser-window-created', (_e, w) => watchWindow(w));
    if (state.win && !state.win.isDestroyed()) watchWindow(state.win);
  }
  return state.tray;
}

// on the screen (a window or maximized), or only in the tray / minimized / asleep
function windowOnScreen() {
  const win = state.win;
  return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
}

// Right-click on the icon: "Ocultar Havi Hub" while the window is on the
// screen, "Mostrar Havi Hub" when it is only in the tray (or minimized).
// The menu is set ahead of time (Linux shows it without asking again).
let watching = false;
let shownInMenu = null;
function refreshTrayMenu() {
  if (!state.tray || state.tray.isDestroyed()) return;
  const onScreen = windowOnScreen();
  const es = uiSpanish();
  const key = `${onScreen}|${es}`;
  if (key === shownInMenu) return;
  shownInMenu = key;
  state.tray.setContextMenu(
    Menu.buildFromTemplate([
      onScreen ? { label: es ? 'Ocultar Havi Hub' : 'Hide Havi Hub', click: () => hideToTray({ reason: 'tray' }) } : { label: es ? 'Mostrar Havi Hub' : 'Show Havi Hub', click: showWindow },
      { type: 'separator' },
      { label: es ? 'Salir de Havi Hub' : 'Quit Havi Hub', click: () => quitApp() },
    ]),
  );
}
function watchWindow(w) {
  const update = () => setImmediate(refreshTrayMenu);
  for (const ev of ['show', 'hide', 'minimize', 'restore', 'maximize', 'unmaximize', 'closed']) w.on(ev, update);
  update();
}

function showWindow() {
  hiddenForGame = false;
  if (state.tray && !state.tray.isDestroyed()) state.tray.setToolTip('Havi Hub');
  sleep.cancelSleep();
  if (sleep.wake()) return; // it shows itself as soon as its page is ready
  const win = state.win;
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}

// reason: 'game' (comes back when the game closes), 'close' (the window's X)
// or 'tray' (Ocultar Havi Hub in the icon's menu)
function hideToTray({ gameName = '', reason = 'game' } = {}) {
  if (!state.win || state.win.isDestroyed()) return;
  const es = uiSpanish();
  if (!ensureTray()) return; // with no icon to come back from, the window stays
  state.tray.setToolTip(gameName ? (es ? `Havi Hub: jugando ${gameName}` : `Havi Hub: playing ${gameName}`) : 'Havi Hub');
  if (reason === 'game') hiddenForGame = true;
  state.win.hide();
  sleep.scheduleSleep();
  // the first time the X hides it, say where it went
  if (reason === 'close' && process.platform === 'win32' && state.config && !state.config.get().trayHintShown) {
    try {
      state.tray.displayBalloon({
        iconType: 'info',
        title: 'Havi Hub',
        content: es ? 'Havi Hub sigue abierto aquí. Haz clic en el ícono para volver, o clic derecho y "Salir".' : 'Havi Hub is still running here. Click the icon to come back, or right-click and "Quit".',
      });
    } catch {
      /* balloons are optional */
    }
    state.config.update({ trayHintShown: true }).catch(() => {});
  }
}

// force: skip the "tasks are running" question (already answered)
function quitApp(force = false) {
  if (!force && askBeforeClosing()) {
    // what was running when Quit was asked, for a hang that Quit "fixes"
    const tasks = state.services && state.services.tasks ? state.services.tasks.running() : [];
    applog.write('INFO', [`[quit] asked first: ${tasks.length} task(s) running: ${tasks.map((t) => t.title).join(' | ')}`]);
    return;
  }
  applog.write('INFO', [`[quit] quitting${force ? ' (tasks answered)' : ''}`]);
  state.quitting = true;
  app.quit();
}

// Closing while something is downloading, importing or installing: ask first.
// The renderer shows the question; its answer comes back as 'app.closeChoice'.
let closeAsked = false;
function askBeforeClosing() {
  const tasks = state.services && state.services.tasks ? state.services.tasks.running() : [];
  if (!tasks.length || !state.win || state.win.isDestroyed()) return false;
  showWindow();
  if (!closeAsked) {
    closeAsked = true;
    events.emit('app:close-request', {
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, progress: t.progress, detail: t.detail, cancelable: t.cancelable })),
      tray: Boolean(state.config && state.config.get().closeToTray === true),
    });
    // if the window can't answer (it crashed), ask again next time
    setTimeout(() => {
      closeAsked = false;
    }, 60000).unref();
  }
  return true;
}

// the page answered the question (api 'app.closeChoice')
function closeAnswered() {
  closeAsked = false;
}

// The first time the window's X is used, before anyone said what it does: the
// page asks (CloseAskDialog), saves the answer and sends it back as
// 'app.closeBehavior'. Not when the page can't answer (still loading, crashed):
// then the X simply closes. Nor when the window is closed again while the
// question is up (the X clicked twice, Alt+F4 pressed again): whoever closes
// it twice wants it closed, so it closes, like any program, and nothing is
// saved (the question comes back the next time).
// byKeyboard: the close came from a key (Alt+F4), not from the X: it closes
// without the question, which is about the X.
let behaviorAsked = false;
function askCloseBehavior({ byKeyboard = false } = {}) {
  const cfg = state.config && state.config.get();
  if (!cfg || (cfg.closeToTray !== null && cfg.closeToTray !== undefined)) return false;
  if (byKeyboard || behaviorAsked) {
    behaviorAsked = false;
    return false;
  }
  const win = state.win;
  if (!win || win.isDestroyed() || win.webContents.isLoading() || win.webContents.isCrashed()) return false;
  showWindow();
  behaviorAsked = true;
  events.emit('app:close-behavior', {});
  return true;
}

// toTray: true (keep it in the tray), false (quit) or null (the person went back)
function closeBehaviorAnswered(toTray) {
  behaviorAsked = false;
  if (toTray === true) hideToTray({ reason: 'close' });
  else if (toTray === false) quitApp();
}

// A game that crashed (or could not start) brings Havi Hub to the front, even
// from the tray or minimized; its page then opens the log
function bringToFront() {
  showWindow();
  if (!state.win || state.win.isDestroyed()) return;
  if (state.win.isMinimized()) state.win.restore();
  // Windows won't let a window in the background take the focus by itself
  state.win.setAlwaysOnTop(true);
  state.win.show();
  state.win.focus();
  state.win.moveTop();
  setTimeout(() => state.win && !state.win.isDestroyed() && state.win.setAlwaysOnTop(false), 600);
}

function restoreAfterGame() {
  if (!hiddenForGame) return;
  const running = state.services && state.services.launcher ? state.services.launcher.runningIds() : [];
  if (!running.length) showWindow();
}

Object.assign(module.exports, { uiSpanish, ensureTray, refreshTrayMenu, showWindow, hideToTray, quitApp, askBeforeClosing, closeAnswered, askCloseBehavior, closeBehaviorAnswered, bringToFront, restoreAfterGame });
