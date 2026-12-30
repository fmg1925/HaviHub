// Tells when files are moved in or out of the folders of the list on screen
// by something else (the file manager, a browser's download). One list at a
// time: watching another, or stop(), leaves nothing behind. Where the system
// doesn't tell (a network drive, too many watched already) nothing is said
// here: the page looks again when its window comes back to the front.
//
// Linux: each folder is watched by itself. Windows: a folder that is watched
// can't be renamed nor the ones over it (deleting, sharing or moving the
// profile would fail), so the one that holds the profiles is watched instead,
// with everything in it, and what isn't about these folders is ignored.
const fs = require('node:fs');
const path = require('node:path');

const WAIT = 400; // ms with nothing new: a copy of many files is one change
const MOST = 3000; // but one that goes on is shown as it goes

let current = null;

function stop() {
  const c = current;
  current = null;
  if (!c) return;
  clearTimeout(c.timer);
  close(c);
}

function close(c) {
  for (const w of c.watchers.splice(0)) w.close();
}

// root, game: the profile's folder and its game folder. dirs: the ones of the
// list (some may not exist yet). onChange(): called a moment after a change
function watch({ root, game, dirs }, onChange, { platform = process.platform, wait = WAIT, most = MOST } = {}) {
  stop();
  const c = { watchers: [], timer: 0, first: 0 };
  current = c;
  const same = platform === 'win32' ? (p) => path.resolve(p).toLowerCase() : (p) => path.resolve(p);
  const inDirs = new Set(dirs.map(same));
  const names = new Set([...dirs, game].map((d) => path.basename(d).toLowerCase()));
  // what matters of a name that changed in one of the folders: in the list's,
  // any file that isn't being written under another name; around them, a mod
  // left in the wrong place or one of the folders themselves, when it comes or
  // goes (Windows also says that a folder changed for every file written in it)
  const matters = (type, dir, name) => {
    if (inDirs.has(same(dir))) return !name.startsWith('.') && !/\.(part|tmp|crdownload)$/i.test(name);
    return (same(dir) === same(game) || same(dir) === same(root)) && (/\.jar$/i.test(name) || (type === 'rename' && (/^mods?$/i.test(name) || names.has(name.toLowerCase()))));
  };
  const changed = () => {
    if (current !== c) return;
    const now = Date.now();
    if (!c.timer) c.first = now;
    clearTimeout(c.timer);
    c.timer = setTimeout(() => {
      c.timer = 0;
      if (current !== c) return;
      // (again: a folder that wasn't there may be now)
      arm();
      onChange();
    }, Math.max(0, Math.min(wait, c.first + most - now)));
  };
  const add = (dir, recursive, heard) => {
    try {
      const w = fs.watch(dir, { persistent: false, recursive }, (type, name) => {
        // (no name: too many at once to tell which)
        if (name === null || name === undefined ? true : heard(type, String(name))) changed();
      });
      w.on('error', () => w.close());
      c.watchers.push(w);
    } catch {
      // not there, or it can't be watched
    }
  };
  const arm = () => {
    if (platform === 'win32') {
      if (!c.watchers.length) add(path.dirname(root), true, (type, rel) => matters(type, path.dirname(path.join(path.dirname(root), rel)), path.basename(rel)));
      return;
    }
    close(c);
    for (const dir of new Set([root, game, ...dirs])) add(dir, false, (type, name) => matters(type, dir, name));
  };
  arm();
}

module.exports = { watch, stop, watching: () => (current ? current.watchers.length : 0) };
