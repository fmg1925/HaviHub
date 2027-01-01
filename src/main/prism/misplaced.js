// Mods the person put somewhere the game doesn't look: next to its folders, in
// a "Mods" folder of their own, in a folder inside mods/… The profile's page
// says so, and moves them to mods/ when the person presses the button.
// All of these folders are the game's too: only plain files, never links.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('../util/gamefs');
const { hashFile } = require('../util/hash');
const { resolveInside } = require('../util/safepath');
const { fileError } = require('../util/fileerror');
const { toTrash } = require('../util/trash');
const { listDir, onDisk } = require('../util/fsx');
const { UserError } = require('../../shared/usertext');
const { gameDirOf, readPack } = require('./instances');
const { whatIs } = require('./whatis');

const MAX = 1000;
// folders where people keep mods on purpose, and the ones old Forge and Quilt read
const KEPT = /^[^\p{L}]*(disabled?|off|old|backups?|desactivad\p{L}*|deshabilitad\p{L}*|respaldos?|viejos?|antiguos?)[^\p{L}]*$/iu;
const VERSION = /^[~^<>=]*\d+(\.\d+)+/;

const seen = new Map(); // "path|size|mtime" → whether it is a mod
async function isMod(file, st) {
  const key = `${file}|${st.size}|${st.mtimeMs}`;
  if (!seen.has(key)) {
    if (seen.size > 5000) seen.clear();
    // (OptiFine is the one that has no file of its own to say what it is)
    const what = await whatIs(file).catch(() => null);
    seen.set(key, Boolean(what && what.loaders && what.loaders.length) || /^(preview_)?optifine_/i.test(path.basename(file)));
  }
  return seen.get(key);
}

const real = (p) => fsp.realpath(p).catch(() => null);
const same = async (a, b) => {
  const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b)].map((p) => p.catch(() => null)));
  return Boolean(x && y && x.ino === y.ino && x.dev === y.dev);
};

// the folders to look in. The game folder as a whole may be a link (a synced
// profile): what is under it is looked at where it really is
async function places(root, game, pack) {
  const mods = path.join(game, 'mods');
  const out = [[root, root], [root, path.join(root, 'mods')], [game, game]];
  for (const e of await gamefs.readdir(game, game)) {
    if (!e.isDirectory()) continue;
    const dir = path.join(game, e.name);
    if (/^mods?$/i.test(e.name) && e.name !== 'mods' && !(await same(dir, mods))) out.push([game, dir]);
    if (['resourcepacks', 'shaderpacks', 'saves'].includes(e.name)) out.push([game, dir]);
  }
  const loader = pack.loader ? pack.loader.id : '';
  for (const e of await gamefs.readdir(game, mods)) {
    if (!e.isDirectory() || e.name.startsWith('.') || KEPT.test(e.name)) continue;
    if (['forge', 'cleanroom', 'quilt'].includes(loader) && VERSION.test(e.name)) continue;
    out.push([game, path.join(mods, e.name)]);
  }
  return out;
}

// Both a minecraft/ and a .minecraft/ in the profile: only the first is used
// (the engine chooses the same way). With worlds or options in the other one,
// that is the one the person played in.
async function otherGame(root) {
  const used = gameDirOf(root);
  const other = path.join(root, path.basename(used) === 'minecraft' ? '.minecraft' : 'minecraft');
  if (!(await fsp.lstat(other).catch(() => null))?.isDirectory()) return null;
  const played = (await fsp.stat(path.join(other, 'options.txt')).catch(() => null)) || (await listDir(path.join(other, 'saves'))).length > 0;
  return { used: path.basename(used), other: path.basename(other), dir: other, played: Boolean(played) };
}

async function find(root) {
  const game = await real(gameDirOf(root));
  if (!game) return { files: [], folders: null };
  const pack = await readPack(root);
  const list = await places(root, game, pack);
  const two = await otherGame(root);
  if (two && !two.played) list.push([two.dir, two.dir], [two.dir, path.join(two.dir, 'mods')]);
  const files = [];
  for (const [base, dir] of list) {
    for (const e of (await gamefs.readdir(base, dir)).slice(0, 5000)) {
      if (files.length >= MAX || !e.isFile() || e.name.startsWith('.') || !/\.jar$/i.test(e.name)) continue;
      const file = path.join(dir, e.name);
      const st = await gamefs.stat(base, file);
      if (st && (await isMod(file, st))) files.push({ name: e.name, path: file, base, where: inProfile(root, game, dir) });
    }
  }
  return { files, folders: two && two.played ? { used: two.used, other: two.other } : null };
}

// a folder as the person sees it: from the game's, or else from the profile's
function inProfile(root, game, dir) {
  const name = path.basename(gameDirOf(root));
  if (gamefs.inside(dir, game)) return path.join(name, path.relative(game, dir));
  return path.join(path.basename(root), path.relative(root, dir));
}

// To the profile's mods/, never over another file. Gives back { moved: [names],
// left: [{ name, message, i18n }] }
async function move(content, id, trashFn) {
  const root = await content.instances.locate(id);
  const { files } = await find(root);
  const out = { moved: [], left: [] };
  if (!files.length) return out;
  await content.withFolder(id, 'mods', {}, ({ folder: mods }) => moveTo(mods, files, out, trashFn), { make: true });
  return out;
}

// (mods: the folder held open, and so is the one each file is in: the game may be open)
async function moveTo(mods, files, out, trashFn) {
  for (const f of files) {
    let from = null;
    try {
      from = await gamefs.hold(f.base, path.dirname(f.path)).catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
      const file = from && path.join(from.path, f.name);
      if (!file || !(await fsp.lstat(file).then((st) => st.isFile(), () => false))) continue;
      const to = await resolveInside(mods, f.name);
      const there = [];
      for (const n of [to, `${to}.disabled`]) if (await fsp.lstat(n).catch(() => null)) there.push(n);
      if (there.length) {
        // the very same mod is there already: this copy is one too many
        if (!((await hashFile(there[0])) === (await hashFile(file)))) throw new UserError('Ya hay otro archivo con ese nombre: {name}', { name: f.name });
        await toTrash(file, trashFn, { real: f.path });
      } else await moveFile(file, to);
      out.moved.push(f.name);
    } catch (e) {
      const err = fileError(e, f.path);
      out.left.push({ name: f.name, message: err.message, i18n: err.i18n });
    } finally {
      if (from) await from.close();
    }
  }
}

async function moveFile(from, to) {
  try {
    await gamefs.renameOver(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    // (a mods folder on another disk)
    const part = path.join(path.dirname(to), `.${crypto.randomBytes(6).toString('hex')}.part`);
    try {
      await fsp.copyFile(from, part, fs.constants.COPYFILE_EXCL);
      await onDisk(part);
      await gamefs.renameOver(part, to);
    } finally {
      await fsp.rm(part, { force: true }).catch(() => {});
    }
    await fsp.rm(from, { force: true });
  }
}

module.exports = { find, move };
