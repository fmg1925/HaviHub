// The game folder (.minecraft) belongs to the game: an isolated game, and any
// mod in it, can change anything there at any moment, links included. What
// Havi Hub reads or writes there from outside the sandbox goes through here,
// so nothing follows a link out of the folder:
//   - the folder first: opened, and where it really is asked of what was
//     opened. From there on everything goes through that open folder (Linux),
//     so changing it for a link meanwhile, however fast, leads nowhere;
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
const { UserError } = require('../../shared/usertext');

const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
// (opening a pipe waits for whoever writes into it: with this it never does)
const PLAIN = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0);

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

// A folder of the game folder, held while it is used: { self, at(name), close }
// (paths to it and to what is in it), or null when it isn't there or isn't
// really inside. follow: it may be a link to another folder in there. make: the
// folders on the way are made, each one inside the one before.
// Linux: the paths go through the open folder (/proc/self/fd), which stays the
// one that was checked whatever is put in its place. Elsewhere they are its
// own, looked at right before.
const HELD = process.platform === 'linux';
const FOLDER = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0);

async function holdDir(root, dir, { follow = true, make = false } = {}) {
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  if (!inside(path.resolve(dir), path.resolve(root))) return null;
  if (make) await fsp.mkdir(root, { recursive: true });
  const real = await realOf(root);
  if (!real) return null;
  if (!HELD) {
    if (make) {
      const d = await whereIs(dir);
      if (!d || !inside(d, real)) return null;
      await fsp.mkdir(dir, { recursive: true });
    }
    if (!follow && !(await fsp.lstat(dir).then((st) => st.isDirectory(), () => false))) return null;
    if (!(await safeDir(root, dir))) return null;
    return { self: dir, at: (name) => path.join(dir, name), close: async () => {} };
  }
  const open = async (p, flags) => {
    const fh = await fsp.open(p, flags);
    const at = await fsp.readlink(`/proc/self/fd/${fh.fd}`).catch(() => null);
    if (at && inside(at, real)) return fh;
    await fh.close().catch(() => {});
    return null;
  };
  const last = follow ? FOLDER : FOLDER | NOFOLLOW;
  let fh;
  if (!make) fh = await open(dir, last).catch(() => null);
  else {
    fh = await open(real, FOLDER);
    for (const name of rel.split(path.sep).filter(Boolean)) {
      if (!fh) return null;
      const up = fh;
      try {
        const p = `/proc/self/fd/${up.fd}/${name}`;
        await fsp.mkdir(p).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
        fh = await open(p, FOLDER);
      } finally {
        await up.close().catch(() => {});
      }
    }
  }
  if (!fh) return null;
  const self = `/proc/self/fd/${fh.fd}`;
  return { self, at: (name) => `${self}/${name}`, close: () => fh.close().catch(() => {}) };
}

// ---- the profile's own content folders (mods/, saves/, resourcepacks/…) ----
// Havi Hub only changes what is in one of them where this profile's game may
// write too. For a folder that is a link to somewhere else (the person's worlds
// on another disk, say): linkTargets(game) gives the folders outside
// its own that this profile's game may write (Ajustes → Otras carpetas
// permitidas, read and write), or null when it isn't isolated (it can write
// anywhere by itself). A game folder that is a link as a whole (a synced
// profile, a games folder on another disk) is not one of these: the game can't
// change that link, and both sides are compared where they really are.
let linkTargets = () => [];
function configure(opts) {
  if (opts.linkTargets) linkTargets = opts.linkTargets;
}

// Where p really is; what doesn't exist yet, under its deepest folder that
// does. null: a link on the way leads nowhere.
async function whereIs(p) {
  const rest = [];
  for (let cur = path.resolve(p); ; cur = path.dirname(cur)) {
    const real = await realOf(cur);
    if (real) return path.join(real, ...rest);
    if (await fsp.lstat(cur).then(() => true, () => false)) return null;
    if (path.dirname(cur) === cur) return null;
    rest.unshift(path.basename(cur));
  }
}

// `dir`, a folder of the game folder about to be changed (it may not exist
// yet): itself, or an error when it leads where this game may not write
async function ownDir(game, dir) {
  const [g, d] = await Promise.all([whereIs(game), whereIs(dir)]);
  if (g && d && inside(path.resolve(dir), path.resolve(game))) {
    if (inside(d, g)) return dir;
    const ok = await linkTargets(path.resolve(game));
    if (ok === null) return dir;
    for (const t of ok) {
      const r = await realOf(t);
      if (r && inside(d, r)) return dir;
    }
  }
  throw new UserError('La carpeta {folder} de este perfil es un enlace a otro lugar, así que no se cambió nada. Si el enlace es tuyo, agrega el lugar al que lleva en Ajustes → Privacidad → Otras carpetas permitidas, con lectura y escritura.', { folder: path.relative(game, dir) || path.basename(dir) }, { code: 'LINKED_FOLDER' });
}

// A plain file of the game folder (no link, nothing else): its lstat, or null
async function stat(root, file) {
  const dir = await holdDir(root, path.dirname(file));
  if (!dir) return null;
  try {
    const st = await fsp.lstat(dir.at(path.basename(file)));
    return st.isFile() ? st : null;
  } catch {
    return null;
  } finally {
    await dir.close();
  }
}

// Whether a file that openRead didn't give is still there, a plain file (then
// it can't be read), or is gone or something else (then it is left out)
async function stillThere(root, file) {
  try {
    if (!(await fsp.lstat(file)).isFile()) return false;
  } catch (e) {
    return e.code !== 'ENOENT' && e.code !== 'ENOTDIR';
  }
  return safeDir(root, path.dirname(file));
}

// The file opened for reading, checked: { fh, st } or null. The caller closes fh.
async function openRead(root, file) {
  const dir = await holdDir(root, path.dirname(file));
  if (!dir) return null;
  let fh;
  try {
    const st = await fsp.lstat(dir.at(path.basename(file)));
    if (!st.isFile()) return null;
    fh = await fsp.open(dir.at(path.basename(file)), PLAIN | NOFOLLOW);
    const now = await fh.stat();
    if (!now.isFile() || now.ino !== st.ino || now.dev !== st.dev) throw new Error('changed');
    return { fh, st: now };
  } catch {
    if (fh) await fh.close().catch(() => {});
    return null;
  } finally {
    await dir.close();
  }
}

// A plain file anywhere, links followed (a picture of a world on another disk):
// { fh, st } or null. Never waits for a pipe. The caller closes fh.
async function openPlain(file) {
  let fh;
  try {
    if (!(await fsp.stat(file)).isFile()) return null;
    fh = await fsp.open(file, PLAIN);
    const st = await fh.stat();
    if (st.isFile()) return { fh, st };
  } catch {
    /* none */
  }
  if (fh) await fh.close().catch(() => {});
  return null;
}

// its bytes, or null when there is none or it has more than `max`
async function readPlain(file, max) {
  const o = await openPlain(file);
  if (!o) return null;
  try {
    return o.st.size > max ? null : await readBytes(o.fh, 0, o.st.size);
  } finally {
    await o.fh.close().catch(() => {});
  }
}

async function readBytes(fh, from, len) {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const { bytesRead } = await fh.read(buf, got, len - got, from + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return buf.subarray(0, got);
}

// The file's bytes (at most `max`: the last ones with tail, else the first
// ones), or null when it isn't a plain file of the game folder
async function readFile(root, file, { max = Infinity, tail = false } = {}) {
  const o = await openRead(root, file);
  if (!o) return null;
  try {
    const size = o.st.size;
    const len = Math.min(size, max);
    return await readBytes(o.fh, tail ? size - len : 0, len);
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
  const held = await holdDir(root, dir, { follow: false });
  if (!held) return [];
  try {
    return await fsp.readdir(held.self, { withFileTypes: true });
  } catch {
    return [];
  } finally {
    await held.close();
  }
}

// Write `data` as `file`: a new file in its folder (created, never opened
// through a link), renamed over the old one. The folder must be inside the
// game folder; one that's missing is made (each part checked).
async function writeFile(root, file, data) {
  const dir = path.dirname(file);
  if (!inside(path.resolve(dir), path.resolve(root))) throw new Error(`outside the game folder: ${file}`);
  const held = await holdDir(root, dir, { make: true });
  if (!held) throw new Error(`not inside the game folder: ${dir}`);
  const target = held.at(path.basename(file));
  const tmp = held.at(`.${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    const old = await fsp.lstat(target).catch(() => null);
    if (old && old.isDirectory()) throw new Error(`a folder, not a file: ${file}`);
    const fh = await fsp.open(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, 0o644);
    try {
      try {
        await fh.writeFile(data);
      } finally {
        await fh.close();
      }
      await renameOver(tmp, target);
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  } finally {
    await held.close();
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

module.exports = { configure, ownDir, safeDir, stat, stillThere, openRead, openPlain, readPlain, readFile, readText, readdir, writeFile, inside, renameOver };
