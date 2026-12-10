// The game folder (.minecraft) belongs to the game: an isolated game, and any
// mod in it, can change anything there at any moment, links included. What
// Havi Hub reads or writes there from outside the sandbox goes through here,
// so nothing follows a link out of the folder:
//   - reading: only a plain file (not a link), in a folder that is really
//     inside the game folder, opened without following links and checked to
//     be the same file that was looked at;
//   - writing: to a new file next to it, then renamed over it (a rename
//     replaces a link instead of writing where it leads);
//   - listing: only a real folder inside the game folder.
// A path that fails these is treated as missing (null / []), never followed.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function realOf(p) {
  try {
    return await fsp.realpath(p);
  } catch {
    return null;
  }
}

// The folder `dir` is the game folder or really inside it (where its links lead included)
async function safeDir(root, dir) {
  const [r, d] = await Promise.all([realOf(root), realOf(dir)]);
  if (!r || !d) return false;
  if (!inside(path.resolve(dir), path.resolve(root))) return false;
  return inside(d, r);
}

// A plain file of the game folder (no link, nothing else): its lstat, or null
async function stat(root, file) {
  let st;
  try {
    st = await fsp.lstat(file);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  if (!(await safeDir(root, path.dirname(file)))) return null;
  return st;
}

// The file opened for reading, checked: { fh, st } or null. The caller closes fh.
async function openRead(root, file) {
  const st = await stat(root, file);
  if (!st) return null;
  let fh;
  try {
    fh = await fsp.open(file, fs.constants.O_RDONLY | NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const now = await fh.stat();
    if (!now.isFile() || now.ino !== st.ino || now.dev !== st.dev) throw new Error('changed');
    return { fh, st: now };
  } catch {
    await fh.close().catch(() => {});
    return null;
  }
}

// The file's bytes (at most `max`: the last ones with tail, else the first
// ones), or null when it isn't a plain file of the game folder
async function readFile(root, file, { max = Infinity, tail = false } = {}) {
  const o = await openRead(root, file);
  if (!o) return null;
  try {
    const size = o.st.size;
    const len = Math.min(size, max);
    const buf = Buffer.alloc(len);
    let got = 0;
    const from = tail ? size - len : 0;
    while (got < len) {
      const { bytesRead } = await o.fh.read(buf, got, len - got, from + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return buf.subarray(0, got);
  } finally {
    await o.fh.close().catch(() => {});
  }
}

async function readText(root, file, opts) {
  const buf = await readFile(root, file, opts);
  return buf === null ? null : buf.toString('utf8');
}

// A real folder's entries (Dirent: a link shows as a link), or []
async function readdir(root, dir) {
  try {
    const st = await fsp.lstat(dir);
    if (!st.isDirectory()) return [];
  } catch {
    return [];
  }
  if (!(await safeDir(root, dir))) return [];
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// Write `data` as `file`: a new file in its folder (created, never opened
// through a link), renamed over the old one. The folder must be inside the
// game folder; one that's missing is made (each part checked).
async function writeFile(root, file, data) {
  const dir = path.dirname(file);
  if (!inside(path.resolve(dir), path.resolve(root))) throw new Error(`outside the game folder: ${file}`);
  await fsp.mkdir(dir, { recursive: true });
  if (!(await safeDir(root, dir))) throw new Error(`not inside the game folder: ${dir}`);
  const old = await fsp.lstat(file).catch(() => null);
  if (old && old.isDirectory()) throw new Error(`a folder, not a file: ${file}`);
  const tmp = path.join(dir, `.${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const fh = await fsp.open(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, 0o644);
  try {
    await fh.writeFile(data);
  } finally {
    await fh.close();
  }
  try {
    await renameOver(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

// Windows can refuse a rename over a file that is open a moment: a few tries
async function renameOver(from, to) {
  for (let i = 0; ; i++) {
    try {
      return await fsp.rename(from, to);
    } catch (e) {
      if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
}

module.exports = { safeDir, stat, openRead, readFile, readText, readdir, writeFile, inside };
