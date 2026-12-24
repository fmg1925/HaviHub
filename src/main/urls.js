const os = require('node:os');
const path = require('node:path');
const { isInside } = require('./util/fsx');

// Local files are exposed to the renderer through the custom havihub:// protocol.
// The protocol handler (main.js) only serves files inside allowed roots.
function fileUrl(absPath, version) {
  if (!absPath) return null;
  const v = version ? `?v=${Math.round(version)}` : '';
  return `havihub://local/${encodeURIComponent(absPath)}${v}`;
}

function pathFromUrl(url) {
  const u = new URL(url);
  return decodeURIComponent(u.pathname.replace(/^\//, ''));
}

// A folder that is too much to show files from: a whole disk, the person's
// folder, or one that holds it (a setting may say any of them)
function tooWide(dir, home = os.homedir()) {
  const d = path.resolve(dir);
  return path.parse(d).root === d || isInside(home, d);
}

module.exports = { fileUrl, pathFromUrl, tooWide };
