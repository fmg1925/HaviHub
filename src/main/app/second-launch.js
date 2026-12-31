// Havi Hub opened again while it is already open (a click on its icon, the
// menu entry, the .exe): the window that is open comes to the front, and
// nothing is asked. A launch that carries something to do (a shortcut's game, a
// .mrpack) goes to the open copy, see launch-args.js and open-pack.js.
// Also here: starting the program again once this copy has quit (restart), for
// an update that is ready (app/update.js). It quits the way the tray's "Salir"
// does: asking first while something is downloading or installing. The new copy
// is started only when this one really quits: if that question is answered with
// "no", nothing is left waiting. Games stay open (they are detached).
const { app } = require('electron');
const { spawn } = require('node:child_process');
const tray = require('./tray');
const { selfCommand } = require('./system');

let startNewOnQuit = false;
let forget = null;
let startIt = null; // what starts the new one, when it isn't started as this one was

function handleSecondLaunch() {
  tray.bringToFront();
}

// start(): what opens the new version (Windows' installer), if it is another program
function restart({ quit = tray.quitApp, start = null } = {}) {
  startNewOnQuit = true;
  startIt = start;
  // a quit that never comes (the question about tasks left unanswered) leaves nothing waiting
  clearTimeout(forget);
  forget = setTimeout(cancelNewOnQuit, 10 * 60 * 1000);
  forget.unref();
  quit();
}

// the quit was called off (the question about running tasks was answered "no")
function cancelNewOnQuit() {
  startNewOnQuit = false;
  startIt = null;
}

// 'before-quit': this copy is going, the new one starts after it
function onQuit() {
  if (!startNewOnQuit) return;
  startNewOnQuit = false;
  if (startIt) return startIt();
  const { exe, preArgs: own } = selfCommand();
  const preArgs = [...own, ...ownArgs()];
  if (process.platform === 'win32' || process.platform === 'darwin') return app.relaunch({ execPath: exe, args: preArgs });
  startAfterExit(exe, preArgs);
}

// Linux: app.relaunch starts the new copy with "no new privileges", and with
// that the AppImage can't mount itself (fusermount is setuid: "Cannot mount
// AppImage, please check your FUSE setup"). So a small shell, started from here
// with this process's own privileges, waits for this process to end (the lock
// is released then) and starts the program.
function startAfterExit(exe, args) {
  const script = 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"';
  const child = spawn('/bin/sh', ['-c', script, String(process.pid), exe, ...args], { detached: true, stdio: 'ignore', env: ownEnv() });
  child.on('error', (e) => console.error('start new copy', e.message));
  child.unref();
}

// Where Chromium's own sandbox can't work, the person (or the AppImage's own
// start script) opened this copy without it: another copy needs the same
function ownArgs() {
  return process.argv.filter((a) => a === '--no-sandbox');
}

// The environment for another copy: without what this one's AppImage set up
// for itself (the new one sets up its own)
function ownEnv() {
  const env = { ...process.env };
  const mount = env.APPDIR;
  for (const k of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
    if (mount && env[k]) env[k] = env[k].split(':').filter((d) => d && !d.startsWith(mount)).join(':');
    if (!env[k]) delete env[k];
  }
  for (const k of ['APPDIR', 'ARGV0', 'OWD']) delete env[k];
  // opened with --appimage-extract-and-run (no FUSE): the other one can't mount itself either
  if (mount && /\/appimage_extracted_[^/]*\/?$/.test(mount)) env.APPIMAGE_EXTRACT_AND_RUN = '1';
  return env;
}

module.exports = { handleSecondLaunch, restart, cancelNewOnQuit, onQuit, ownEnv, ownArgs };
