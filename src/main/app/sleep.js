// Hidden in the tray (while playing, or after the X) the window is not needed:
// after a minute it is put away completely, which gives its memory back to the
// game. Clicking the tray icon, or the game closing, builds it again on the
// page it was on. Downloads, the game and everything else live in this (main)
// process and keep going. Never while something is downloading or a dialog is
// open; can be turned off in Settings.
const { BrowserWindow } = require('electron');
const state = require('./state');
const events = require('./events');
const windowMod = require('./window');

let asleep = null; // { bounds, maximized } while the window is put away
let sleepTimer = null;
const SLEEP_MS = Number(process.env.HAVIHUB_SLEEP_MS) || 60000;

function cancelSleep() {
  clearTimeout(sleepTimer);
  sleepTimer = null;
}

function scheduleSleep() {
  cancelSleep();
  if (!state.config || state.config.get().sleepInTray === false) return;
  sleepTimer = setTimeout(() => trySleep().catch(() => {}), SLEEP_MS);
}

async function trySleep() {
  sleepTimer = null;
  const gone = () => asleep || state.quitting || !state.tray || !state.win || state.win.isDestroyed() || state.win.isVisible();
  if (gone()) return;
  const busy = (state.services && state.services.tasks && state.services.tasks.running().length > 0) || BrowserWindow.getAllWindows().length > 1;
  let ok = !busy;
  if (ok) {
    ok = await Promise.race([
      state.win.webContents.executeJavaScript('window.__havihubCanSleep ? window.__havihubCanSleep() : false', true).catch(() => false),
      new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
    ]);
  }
  if (gone()) return;
  if (!ok) return scheduleSleep();
  // nobody is reading a log any more
  const logs = state.services && state.services.logs;
  if (logs && logs.watchers) for (const id of [...logs.watchers.keys()]) logs.unwatch(id);
  require('./lanworlds').forget();
  require('../util/folderwatch').stop();
  asleep = { bounds: state.win.getNormalBounds(), maximized: state.win.isMaximized() };
  events.holdEvents();
  const old = state.win;
  state.win = null;
  old.destroy();
}

function wake() {
  if (!asleep) return false;
  const saved = asleep;
  asleep = null;
  windowMod.createWindow(saved);
  return true;
}

function isAsleep() {
  return Boolean(asleep);
}

Object.assign(module.exports, { cancelSleep, scheduleSleep, wake, isAsleep });
