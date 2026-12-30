// Shared content store: each mod, resource pack or shader file is kept once,
// by its SHA-1, and every profile that has it holds a hard link to that one
// copy. Ten profiles with the same 40 mods use the disk of one; installing a
// file some profile already has needs no download at all.
//
// Hard links need the profile and the store on the same disk, on a file
// system that has them (NTFS, ext4, btrfs, APFS…). Where they cannot be made
// (another disk, FAT32/exFAT, a network share) the profile simply gets its
// own copy, as before: nothing fails because of the store.
//
// A file in the store that no profile uses any more (its link count is 1) is
// cache: kept for a quick reinstall, and removed oldest first once those go
// over the limit set in Ajustes.
//
// One file for many profiles must not be changed by any of them: in the
// game sandbox these files are read-only (sandbox.js, Linux; the Windows
// helper's readOnlyShared). And a copy in the store is trusted only after its
// SHA-1 is checked again, each time it is given to a profile: one changed
// somehow is taken out of the store, never handed on. A profile whose game is
// running gets a copy instead of a link (its sandbox was made before the file
// arrived).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const gamefs = require('./util/gamefs');
const crypto = require('node:crypto');
const http = require('./util/http.js');

const SHA1 = /^[0-9a-f]{40}$/;
// the folders of a profile whose files are shared
const SHARED_DIRS = ['mods', 'resourcepacks', 'shaderpacks'];
const SHARED_FILE = /\.(jar|zip|litemod)(\.disabled)?$/i;
// links that cannot be made here: not tried again for this pair of places
const NO_LINK = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL', 'EACCES', 'EMLINK']);

// busy(file): the file is in the game folder of a game running now
let settings = { root: () => null, enabled: () => false, limitBytes: () => 2 * 1024 ** 3, busy: () => false };
const unlinkable = new Set(); // "storeRoot|dir" pairs that refused a link

function configure(s) {
  settings = { ...settings, ...s };
}

// a file in the game folder of a game running now: a copy goes there, never a link
const inUse = (file) => settings.busy(file);

function root() {
  const r = settings.root();
  return r ? path.join(r, 'havihub-store') : null;
}

function enabled() {
  return Boolean(settings.enabled() && root());
}

const storePath = (sha1) => path.join(root(), 'files', sha1.slice(0, 2), sha1);

function hashFile(file, algo = 'sha1') {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

// Windows: a file whose path is this long is always a copy of the profile's own,
// never one that other profiles share (the system's limit is 259; 240 leaves
// room for the names files have while they are being put in place)
const tooLong = (p, platform = process.platform) => platform === 'win32' && path.resolve(p).length > 240;

const statOrNull = (p) => fsp.stat(p).catch(() => null);

// The store's copy of id, only if it still is what its name says (it is
// taken out of the store otherwise): its stat, or null
async function trusted(id) {
  const from = storePath(id);
  const st = await fsp.lstat(from).catch(() => null);
  if (!st || !st.isFile() || !st.size) return null;
  const real = await hashFile(from).catch(() => null);
  if (real === id) return st;
  console.error('store: a changed file was taken out', id);
  await fsp.rm(from, { force: true }).catch(() => {});
  return null;
}

// a copy of its own (copy-on-write where the file system can: btrfs, XFS, APFS, ReFS)
async function copyOver(from, dest, id) {
  const tmp = `${dest}.${crypto.randomBytes(6).toString('hex')}.part`;
  try {
    await fsp.copyFile(from, tmp, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
    if ((await hashFile(tmp)) !== id) throw new Error('changed');
    await http.putInPlace(tmp, dest);
    return true;
  } catch {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    return false;
  }
}

// dest becomes a hard link to `from` (replaced in one step: a profile never
// sees half a file). false when this disk or file system has no hard links.
// as: dest's own path, when it goes through an open folder (gamefs.js hold)
async function linkOver(from, dest, as = dest) {
  if (tooLong(as)) return false;
  const key = `${path.parse(from).root}|${path.dirname(as)}`;
  if (unlinkable.has(key)) return false;
  const tmp = `${dest}.${crypto.randomBytes(6).toString('hex')}.part`;
  try {
    await fsp.link(from, tmp);
  } catch (e) {
    if (e && NO_LINK.has(e.code)) unlinkable.add(key);
    return false;
  }
  try {
    await http.putInPlace(tmp, dest);
    return true;
  } catch {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    return false;
  }
}

// Put a profile's file in the store (or link it to the copy already there).
// Returns how many bytes this saved (0 when it is the first copy).
async function adopt(file, sha1, as = file) {
  if (!enabled() || settings.busy(as) || tooLong(as)) return 0;
  const st = await fsp.lstat(file).catch(() => null);
  if (!st || !st.isFile() || !st.size) return 0;
  // the profile's file, as it is now (a SHA-1 given is checked, not taken)
  const id = await hashFile(file);
  if (sha1 && String(sha1).toLowerCase() !== id) return 0;
  const target = storePath(id);
  const there = await fsp.lstat(target).catch(() => null);
  if (there) {
    // the very same file already (linked before)
    if (there.ino === st.ino && there.dev === st.dev && there.ino) return 0;
    // a store copy that isn't what its name says is taken out: this one goes in
    if (!(await trusted(id))) return (await fsp.lstat(target).catch(() => null)) ? 0 : adopt(file, id, as);
    return (await linkOver(target, file, as)) ? st.size : 0;
  }
  await fsp.mkdir(path.dirname(target), { recursive: true });
  try {
    await fsp.link(file, target);
  } catch (e) {
    if (e && e.code === 'EEXIST') return adopt(file, id, as);
    if (e && NO_LINK.has(e.code)) unlinkable.add(`${path.parse(target).root}|${path.dirname(as)}`);
  }
  return 0;
}

// http.download for content files: from the store when it has the file
// (no download), otherwise downloaded and then put in the store.
async function download(url, dest, opts = {}) {
  const sha1 = opts.sha1 || (opts.hashAlgo === 'sha1' || !opts.hashAlgo ? opts.hash : null);
  const id = sha1 && SHA1.test(String(sha1).toLowerCase()) ? String(sha1).toLowerCase() : null;
  const as = opts.as || dest;
  const busy = settings.busy(as);
  if (enabled() && id) {
    const from = storePath(id);
    const st = await trusted(id);
    if (st) {
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      // (a running game's profile: a copy, see above)
      if (!busy && (await linkOver(from, dest, as))) {
        if (opts.onProgress) opts.onProgress(st.size, st.size);
        return { fromStore: true };
      }
      // another disk: a copy of it is still quicker than the internet
      if (await copyOver(from, dest, id)) {
        if (opts.onProgress) opts.onProgress(st.size, st.size);
        return { fromStore: true };
      }
    }
  }
  const { sha1: _ignored, ...rest } = opts;
  const r = await http.download(url, dest, rest);
  // its SHA-1 trusted only when the download was checked against it
  const checked = rest.hash && (rest.hashAlgo || 'sha1') === 'sha1' ? id : null;
  if (enabled() && !busy) await adopt(dest, checked, as).catch((e) => console.error('store', e.message));
  return r;
}

async function* walk(dir) {
  let list;
  try {
    list = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const d of list) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) yield* walk(p);
    else if (d.isFile()) yield p;
  }
}

// What the store holds: every file, those in use, and what sharing saves
async function stats() {
  const out = { enabled: enabled(), files: 0, bytes: 0, inUse: 0, shared: 0, cacheFiles: 0, cacheBytes: 0, savedBytes: 0, limitBytes: settings.limitBytes() };
  if (!root()) return out;
  for await (const p of walk(path.join(root(), 'files'))) {
    const st = await statOrNull(p);
    if (!st) continue;
    out.files++;
    out.bytes += st.size;
    if (st.nlink > 1) {
      out.inUse++;
      // the store's copy and two profiles or more
      if (st.nlink > 2) out.shared++;
      // one copy would be there anyway; each other profile using it is saved
      out.savedBytes += st.size * Math.max(0, st.nlink - 2);
    } else {
      out.cacheFiles++;
      out.cacheBytes += st.size;
    }
  }
  return out;
}

// Files no profile uses any more, removed until they fit the limit (all of
// them with limit 0), those left unused longest first
async function prune(limit = settings.limitBytes()) {
  if (!root()) return { removed: 0, freedBytes: 0 };
  const cache = [];
  for await (const p of walk(path.join(root(), 'files'))) {
    const st = await statOrNull(p);
    if (st && st.nlink <= 1) cache.push({ p, size: st.size, at: st.ctimeMs });
  }
  let total = cache.reduce((n, c) => n + c.size, 0);
  cache.sort((a, b) => a.at - b.at);
  let removed = 0;
  let freedBytes = 0;
  for (const c of cache) {
    if (total <= limit) break;
    try {
      // looked at again: a profile may have taken it meanwhile
      const st = await fsp.stat(c.p);
      if (st.nlink > 1) continue;
      await fsp.rm(c.p, { force: true });
      total -= c.size;
      freedBytes += c.size;
      removed++;
    } catch {
      /* gone already */
    }
  }
  return { removed, freedBytes };
}

// Every profile's shared folders, put in the store: identical files become
// one. dirs: the profiles' game folders.
async function dedupe(gameDirs, onProgress) {
  const files = [];
  for (const g of gameDirs) {
    for (const sub of SHARED_DIRS) {
      if (!(await gamefs.ownDir(g, path.join(g, sub)).catch(() => null))) continue;
      let list = [];
      try {
        list = await fsp.readdir(path.join(g, sub), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of list) if (d.isFile() && SHARED_FILE.test(d.name)) files.push(path.join(g, sub, d.name));
    }
  }
  let savedBytes = 0;
  let linked = 0;
  for (let i = 0; i < files.length; i++) {
    try {
      const saved = await adopt(files[i]);
      if (saved) {
        savedBytes += saved;
        linked++;
      }
    } catch (e) {
      console.error('store dedupe', files[i], e.message);
    }
    if (onProgress) onProgress(i + 1, files.length);
  }
  return { scanned: files.length, linked, savedBytes };
}

// The store's copy of a file, checked to still be what its name says, for
// another part of Havi Hub to link to (a profile's history, history.js): its
// path, or null
async function verifiedCopy(sha1) {
  const id = String(sha1 || '').toLowerCase();
  if (!enabled() || !SHA1.test(id)) return null;
  return (await trusted(id)) ? storePath(id) : null;
}

module.exports = { configure, enabled, adopt, download, stats, prune, dedupe, hashFile, verifiedCopy, tooLong, inUse, SHARED_DIRS, _unlinkable: unlinkable };
