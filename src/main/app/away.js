// Havi Hub out of the way while a game is open (Ajustes → Launcher →
// Comportamiento → Al iniciar el juego): it goes once the game is there, not
// before (until then it is the one that says how the start is going), and
// comes back by itself when the last game closes (tray.js restoreAfterGame).
const { app } = require('electron');
const state = require('./state');
const tray = require('./tray');
const { minimizeWindow } = require('./window');
const { canMinimize } = require('../util/desktop');

const waiting = new Map(); // instance id -> { mayQuit }

// a start by the person; mayQuit: nothing needs Havi Hub open until the game ends
function expect(id, { mayQuit = true } = {}) {
  waiting.set(id, { mayQuit });
}
function forget(id) {
  waiting.delete(id);
}

function onRunning(payload) {
  if (!payload || !waiting.has(payload.id)) return;
  if (!payload.running) return void waiting.delete(payload.id);
  if (payload.preparing === false) go(payload.id).catch((e) => console.error('away', e.message));
}

// Closing with something being downloaded or installed, or with another profile
// still starting, would leave it half done: it closes after that. (No question,
// as on closing it by hand: it would jump in front of the game.) A game that
// ended meanwhile leaves Havi Hub open.
const AGAIN_MS = 3000;
function quitWhenFree(id) {
  const { launcher, tasks } = state.services || {};
  if (launcher && !launcher.isRunning(id)) return;
  const starting = launcher && (launcher.starting.size || [...launcher.running.values()].some((r) => r.hidden && r.preparing));
  if (starting || (tasks && tasks.running().length)) setTimeout(() => quitWhenFree(id), AGAIN_MS).unref();
  else app.quit();
}

async function go(id) {
  const w = waiting.get(id);
  if (!waiting.delete(id) || state.windowless) return;
  const c = state.config.get();
  if (c.closeOnLaunch) {
    if (w.mayQuit) setTimeout(() => quitWhenFree(id), 1500);
    return;
  }
  // where the desktop can't minimize the window would stay, frozen: the tray does
  if (c.trayOnLaunch || (c.minimizeOnLaunch && !canMinimize())) {
    const inst = state.services && (await state.services.instances.get(id).catch(() => null));
    // (a game that ended in the meantime would leave it hidden)
    if (state.services && state.services.launcher.isRunning(id)) tray.hideToTray({ gameName: (inst && inst.name) || '', reason: 'game' });
  } else if (c.minimizeOnLaunch && minimizeWindow()) tray.minimizedForGame();
}

module.exports = { expect, forget, onRunning, go };
