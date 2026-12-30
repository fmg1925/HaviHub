// Havi Hub's own updates, for this copy: what appupdate.js needs to know of
// it, and when it looks (at start and every 6 hours, never during a game).
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { AppUpdater, ownAppImage, TRY_ARG, versionLine, RECHECK_MS } = require('../appupdate');
const state = require('./state');
const env = require('./env');
const events = require('./events');
const { installChannel, installKind } = require('./system');
const { ownEnv, ownArgs } = require('./second-launch');

// Started only to see whether it works: its version, and out
function answerTry(argv) {
  if (!argv.includes(TRY_ARG)) return;
  try {
    fs.writeSync(1, `${versionLine(env.APP_VERSION)}\n`);
  } catch {
    /* nobody is listening any more */
  }
  process.exit(0);
}

// A game starting or open, or a measurement or test that opens several
function gameOpen() {
  const { launcher, lab } = state.services || {};
  if (launcher && launcher.runningIds().length) return true;
  if (require('./bench').status()) return true;
  const st = lab && lab.status();
  return Boolean(st && !['done', 'cancelled'].includes(st.phase));
}

// The window about a new version waits until there is one of Havi Hub to show
// it in (not minimized, nor in the tray, nor in its welcome), with no game open
function sayWhenSeen(channel, payload) {
  const { win } = state;
  const seen = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && state.config.get().welcomeDone;
  if (seen && !(channel === 'update:available' && gameOpen())) return events.emit(channel, { ...payload, gameOpen: gameOpen() });
  if (!state.quitting) setTimeout(() => sayWhenSeen(channel, payload), 2000).unref();
}

async function start() {
  // tests: a stand-in for the AppImage (not for the installed program)
  const testFile = !app.isPackaged && process.env.HAVIHUB_MOCK_NET ? process.env.HAVIHUB_MOCK_APPIMAGE : '';
  // (the .zip is a folder of the person's own: updated by hand)
  const channel = testFile ? 'appimage' : installKind() === 'unpacked' && process.platform === 'win32' ? 'unpacked' : installChannel();
  const updater = new AppUpdater({
    version: env.APP_VERSION,
    channel,
    file: testFile || (channel === 'portable' ? process.env.PORTABLE_EXECUTABLE_FILE : ownAppImage()),
    dir: path.join(app.getPath('userData'), 'updates'),
    stateFile: path.join(app.getPath('userData'), 'update.json'),
    autoUpdate: () => state.config.get().appUpdateCheck !== false,
    gameOpen,
    emit: (channel, payload) => (channel === 'update:status' ? events.emit(channel, payload) : sayWhenSeen(channel, payload)),
    tryEnv: ownEnv,
    tryArgs: ownArgs,
  });
  state.updater = await updater.load();
  updater.emitStatus();
  if (updater.mode === 'none') return;
  // (Windows: an installer that was left ready)
  if (updater.ready) sayWhenSeen('update:ready', { version: updater.ready });
  setTimeout(() => updater.check(), process.env.HAVIHUB_MOCK_NET ? 1500 : 8000).unref();
  setInterval(() => updater.check(), RECHECK_MS).unref();
}

module.exports = { answerTry, start };
