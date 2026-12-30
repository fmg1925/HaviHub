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

// the packs waiting for the page's question, in the order they were opened
let pending = [];

// the .mrpack files among a command line's arguments (a path, or a file://
// address from a Linux file manager)
function packArgs(argv) {
  const out = [];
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
      if (fs.statSync(a).isFile()) out.push(a);
    } catch {
      /* not there */
    }
  }
  return out;
}

function openPack(file) {
  if (!file) return false;
  // (an impatient double click opens the same one twice)
  pending = [...pending.filter((p) => p.path !== file), { path: file, at: Date.now() }];
  tray.showWindow();
  events.emit('app:open-pack', { path: file });
  return true;
}

function openPackFromArgs(argv) {
  return packArgs(argv).map(openPack).length > 0;
}

// the next pack waiting for the page's question (each is taken once)
function takePendingPack() {
  pending = pending.filter((p) => Date.now() - p.at < 10 * 60 * 1000);
  const p = pending.shift();
  return p ? p.path : null;
}

module.exports = { openPack, openPackFromArgs, takePendingPack, packArgsForTests: packArgs };
