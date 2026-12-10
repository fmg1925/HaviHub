// A .mrpack opened with Havi Hub (a double click in the file manager, "Open
// with", or dropped on its icon): Havi Hub comes to the front and its page asks
// whether to import that pack ('app.takePendingPack'); nothing is imported
// until the person says so.
//   Windows / Linux: the file comes as an argument (to this copy, or to the one
//   already open through 'second-instance'); macOS: the 'open-file' event.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const events = require('./events');
const tray = require('./tray');

let pendingPack = null;

// the .mrpack among a command line's arguments (a path, or a file:// address
// from a Linux file manager)
function packArg(argv) {
  for (const raw of (argv || []).slice(1)) {
    let a = String(raw || '');
    if (!/\.mrpack$/i.test(a)) continue;
    if (/^file:\/\//i.test(a)) {
      try {
        a = fileURLToPath(a);
      } catch {
        continue;
      }
    }
    if (!path.isAbsolute(a)) continue;
    try {
      if (fs.statSync(a).isFile()) return a;
    } catch {
      /* not there */
    }
  }
  return null;
}

function openPack(file) {
  if (!file) return false;
  pendingPack = { path: file, at: Date.now() };
  tray.showWindow();
  events.emit('app:open-pack', { path: file });
  return true;
}

function openPackFromArgs(argv) {
  return openPack(packArg(argv));
}

// the pack waiting for the page's question (taken once)
function takePendingPack() {
  const p = pendingPack;
  pendingPack = null;
  return p && Date.now() - p.at < 10 * 60 * 1000 ? p.path : null;
}

module.exports = { openPack, openPackFromArgs, takePendingPack, packArgForTests: packArg };
