// Windows: what lets the engine open a game with no window at all. Its Qt
// draws through a plugin; the engine's own package only has the one that opens
// windows (qwindows.dll). Qt's own "offscreen" one, of the same build, comes
// with Havi Hub (scripts/fetch-offscreen.mjs) and is put beside it, so that the
// engine can be opened with "-platform offscreen", as on Linux. An engine with
// another Qt (a version the person chose, or the MinGW build, for computers
// without Microsoft's runtime: engine.js buildsFor) has its windows, and they
// are hidden as soon as they appear, in some milliseconds (winhelper.js coverWindows).
const path = require('node:path');
const fsp = require('node:fs/promises');

// The Qt it is of: when the engine's changes (engine.js TESTED_VERSION), this
// and the file in scripts/fetch-offscreen.mjs change with it.
const QT = '6.11.2';
const BUILD = Buffer.from(`Qt ${QT} (x86_64-little_endian-llp64 shared (dynamic) release build; by MSVC`);
const PLUGIN = 'qoffscreen.dll';

const checked = new Map(); // the engine's folder → whether its Qt is this one

async function sameQt(dir) {
  if (!checked.has(dir)) {
    const core = await fsp.readFile(path.join(dir, 'Qt6Core.dll')).catch(() => null);
    if (!core) return false;
    checked.set(dir, core.includes(BUILD));
  }
  return checked.get(dir);
}

// Whether this engine can work without windows, with its plugin in place
async function ready(exe, plugin) {
  if (!plugin) return false;
  const dir = path.dirname(exe);
  const own = await fsp.stat(plugin).catch(() => null);
  if (!own || !(await sameQt(dir))) return false;
  const target = path.join(dir, 'platforms', PLUGIN);
  const there = await fsp.stat(target).catch(() => null);
  if (there && there.size === own.size) return true;
  try {
    await fsp.copyFile(plugin, target);
    return true;
  } catch (e) {
    console.error('engine without windows', e.message);
    return false;
  }
}

module.exports = { ready, QT, PLUGIN, BUILD };
