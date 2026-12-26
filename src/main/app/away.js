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

async function go(id) {
  const w = waiting.get(id);
  if (!waiting.delete(id) || state.windowless) return;
  const c = state.config.get();
  if (c.closeOnLaunch) {
    if (w.mayQuit) setTimeout(() => app.quit(), 1500);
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
