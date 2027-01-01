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
// and readTargets(game), the ones outside its own that it can read
let readTargets = () => [];
function configure(opts) {
  if (opts.linkTargets) linkTargets = opts.linkTargets;
  if (opts.readTargets) readTargets = opts.readTargets;
}

// Where a link in the game folder leads: { to: the file or null when it isn't
// there, seen: whether this profile's game can read it }
async function leadsTo(game, file) {
  const [to, g] = await Promise.all([realOf(file), realOf(game)]);
  if (!to || !g) return { to, seen: false };
  const ok = inside(to, g) ? null : await readTargets(path.resolve(game));
  if (ok === null) return { to, seen: true };
  for (const t of ok) {
    const r = await realOf(t);
    if (r && inside(to, r)) return { to, seen: true };
  }
  return { to, seen: false };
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
  throw linkedFolder(game, dir);
}

// ---- a folder held open while it is changed ----
// A check of where a folder leads is only good for that moment: a mod in an
// open game can put a link in its place right after it, and what Havi Hub then
// deletes or writes by its path would be somewhere else. On Linux the folder is
// opened, looked at where it really is once open, and what is done in it goes
// through that (/proc/self/fd/<n>/<name>), whatever takes its name meanwhile.
// On Windows a sandboxed game can only make links to where it may write
// already, so its path is checked again and used.
const HOLDS = process.platform === 'linux' && fs.existsSync('/proc/self/fd');
const FOLDER = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0);
const through = (fh) => `/proc/self/fd/${fh.fd}`;

const linkedFolder = (game, dir) => new UserError('La carpeta {folder} de este perfil es un enlace a otro lugar, así que no se cambió nada. Si el enlace es tuyo, agrega el lugar al que lleva en Ajustes → Privacidad → Otras carpetas permitidas, con lectura y escritura.', { folder: path.relative(game, dir) || path.basename(dir) }, { code: 'LINKED_FOLDER' });

async function mayWrite(game, realGame, real) {
  if (inside(real, realGame)) return true;
  const ok = await linkTargets(path.resolve(game));
  if (ok === null) return true;
  for (const t of ok) {
    const r = await realOf(t);
    if (r && inside(real, r)) return true;
  }
  return false;
}

// { path: what to use for the names in it, real: its path as it is, close() }.
// make: the folders that aren't there are made. An error when it leads where
// this game may not write (LINKED_FOLDER), or it isn't there (ENOENT).
async function hold(game, dir, { make = false } = {}) {
  const parts = path.relative(path.resolve(game), path.resolve(dir));
  if (!inside(path.resolve(dir), path.resolve(game))) throw linkedFolder(game, dir);
  if (!HOLDS) {
    await ownDir(game, dir);
    if (make) await fsp.mkdir(dir, { recursive: true });
    else await fsp.access(dir);
    return { path: await ownDir(game, dir), real: dir, close: async () => {} };
  }
  if (make) await fsp.mkdir(game, { recursive: true });
  let fh = await fsp.open(game, FOLDER);
  try {
    const realGame = await fsp.readlink(through(fh));
    for (const part of parts.split(path.sep).filter(Boolean)) {
      const next = `${through(fh)}/${part}`;
      if (make) await fsp.mkdir(next).catch((e) => e.code !== 'EEXIST' && Promise.reject(e));
      const n = await fsp.open(next, FOLDER).catch(async (e) => {
        // (a link that leads nowhere)
        throw e.code === 'ENOENT' && !(await fsp.lstat(next).then(() => true, () => false)) ? e : linkedFolder(game, dir);
      });
      await fh.close();
      fh = n;
      if (!(await mayWrite(game, realGame, await fsp.readlink(through(fh))))) throw linkedFolder(game, dir);
    }
    const held = fh;
    return { path: through(held), real: await fsp.readlink(through(held)), close: () => held.close().catch(() => {}) };
  } catch (e) {
    await fh.close().catch(() => {});
    throw e;
  }
}

async function holding(game, dir, opts, fn) {
  const h = await hold(game, dir, opts);
  try {
    return await fn(h);
  } finally {
    await h.close();
  }
}

// A folder of the game folder, held while it is used: { self, at(name), close }
// (paths to it and to what is in it), or null when it isn't there or isn't
// really inside. follow: it may be a link to another folder in there. make: the
// folders on the way are made, each one inside the one before.
// Linux: the paths go through the open folder (/proc/self/fd), which stays the
// one that was checked whatever is put in its place. Elsewhere they are its
// own, looked at right before. (hold(), above: the same for a folder the person
// may have as a link of theirs, to change what is in it.)
async function holdDir(root, dir, { follow = true, make = false } = {}) {
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  if (!inside(path.resolve(dir), path.resolve(root))) return null;
  if (make) await fsp.mkdir(root, { recursive: true });
  const real = await realOf(root);
  if (!real) return null;
  if (!HOLDS) {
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

// A folder the person chose, anywhere, to put a file in: { at(name), close },
// or null when it isn't there. In the game folder, or in one they let the game
// write in, a mod can have put a link in its place since: it is held, and null
// when it leads out of there. Any other is nobody's to change but theirs.
async function holdChosen(game, dir) {
  const full = path.resolve(dir);
  const ok = await linkTargets(path.resolve(game));
  const roots = ok === null ? [] : (await Promise.all([game, ...ok].map(realOf))).filter(Boolean);
  const { root: top } = path.parse(full);
  const parts = path.relative(top, full).split(path.sep).filter(Boolean);
  for (let i = 0; roots.length && i <= parts.length; i++) {
    // (from the first folder on the way that the game may write in)
    const real = await realOf(path.join(top, ...parts.slice(0, i)));
    const root = real && roots.find((r) => inside(real, r));
    if (root) return holdDir(root, path.join(real, ...parts.slice(i)));
  }
  const st = await fsp.stat(full).catch(() => null);
  return st && st.isDirectory() ? { self: full, at: (name) => path.join(full, name), close: async () => {} } : null;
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

// Everything in `from` (a folder of `root`, what nothing may lead out of) copied
// to `to`, which is not the game's: each folder and file as readdir and openRead
// give them. A link goes as a link, to the same place. skip(path): left out.
// check(): called before each file (a cancelled task)
async function copyTree(root, from, to, { skip = () => false, check = () => {} } = {}) {
  await fsp.mkdir(to, { recursive: true });
  for (const e of await readdir(root, from)) {
    const src = path.join(from, e.name);
    const dest = path.join(to, e.name);
    if (skip(src)) continue;
    check();
    if (e.isDirectory()) await copyTree(root, src, dest, { skip, check });
    else if (e.isSymbolicLink()) {
      const link = await fsp.readlink(src).catch(() => null);
      if (link === null) continue;
      const st = process.platform === 'win32' ? await fsp.stat(src).catch(() => null) : null;
      await fsp.symlink(path.resolve(path.dirname(src), link), dest, st && st.isFile() ? 'file' : 'junction');
    } else if (e.isFile()) {
      const o = await openRead(root, src);
      if (!o) {
        if (await stillThere(root, src)) throw new UserError('No se pudo leer {name}', { name: e.name }, { code: 'UNREADABLE' });
        continue;
      }
      try {
        await fsp.copyFile(HOLDS ? through(o.fh) : src, dest);
      } finally {
        await o.fh.close().catch(() => {});
      }
    }
  }
}

// Write `data` as `file`: a new file in its folder (created, never opened
// through a link), renamed over the old one. The folder must be inside the
// game folder; one that's missing is made (each part checked). durable: on the
// disk before it takes its name, or a power cut would leave it empty (false for
// what is written by the hundred and can be made again).
async function writeFile(root, file, data, { durable = true } = {}) {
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
        if (durable) await fh.sync();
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

module.exports = { configure, ownDir, hold, holding, holdDir, holdChosen, copyTree, leadsTo, safeDir, stat, stillThere, openRead, openPlain, readPlain, readFile, readText, readdir, writeFile, inside, renameOver };
