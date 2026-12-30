// Where a world is put together before it takes its place in saves/: a point
// brought back, one opened apart, a world from a .zip, a copy. In saves/ a
// world that stops half way (a full disk, the computer turned off) would look
// like a real one, and a mod could change its folders while they are written.
// So it is made in a folder next to the game folder, where no game can write
// (a sandboxed one has only the game folder), and one rename puts it in place.
//
//   <next to the game folder>/.havihub-world-<which>-<random>/
//     0, 1…          the new world, or worlds
//     old/<name>     the world it replaces, until it is in the trash
//     only/<name>    the same, when no other copy of it could be kept
//
// What a sudden stop leaves there is put right the next time (tidy).
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('../util/gamefs');
const { inTurn, uniqueDirName } = require('../util/fsx');
const { UserError } = require('../../shared/usertext');

const NAME = '.havihub-world-';
const OLD = ['old', 'only'];
const active = new Set(); // the folders in use now
const HOUR = 3600 * 1000;

const linkedSaves = () => new UserError('La carpeta de mundos es un enlace a otro sitio: no se pueden guardar puntos ni copias');
const closeFirst = () => new UserError('Cierra el juego antes');

// the synced profiles share the folder their game folders are in: each finds its own
const which = (game) => crypto.createHash('sha1').update(path.basename(game)).digest('hex').slice(0, 8);

const there = (p) => fsp.lstat(p).then(
  () => true,
  (e) => {
    if (e.code === 'ENOENT') return false;
    throw e;
  },
);

// A new folder for it, on the same disk as saves/. When there is none outside
// the game folder (the person's saves/ on another disk, a game folder that is
// a disk of its own), it goes in saves/ itself, and then only with the game closed.
async function makeStage(game, saves, isRunning = () => false) {
  await gamefs.ownDir(game, saves);
  await fsp.mkdir(saves, { recursive: true });
  const [g, s] = await Promise.all([fsp.realpath(game), fsp.realpath(saves)]);
  const name = `${NAME}${which(g)}-${crypto.randomBytes(6).toString('hex')}`;
  if (gamefs.inside(s, g)) {
    const stage = path.join(path.dirname(g), name);
    try {
      await fsp.mkdir(stage);
      const [a, b] = await Promise.all([fsp.stat(stage), fsp.stat(s)]);
      if (a.dev === b.dev) {
        active.add(stage);
        return stage;
      }
      await fsp.rmdir(stage);
    } catch {
      /* not a folder Havi Hub can write in */
    }
  }
  if (isRunning()) throw closeFirst();
  const stage = path.join(s, name);
  await fsp.mkdir(stage);
  active.add(stage);
  return stage;
}

// Where to read worlds from for a copy or a point: { root, saves }, root being
// what nothing may lead out of. A saves/ that is the person's own link to
// another disk (gamefs.ownDir) is read where it really is.
async function readFrom(game, saves) {
  if (await gamefs.safeDir(game, saves)) return { root: game, saves };
  const own = await gamefs.ownDir(game, saves).then(() => fsp.realpath(saves), () => null).catch(() => null);
  if (!own) throw linkedSaves();
  return { root: own, saves: own };
}

// What is left of it goes, but for a world that could not go anywhere else
async function dropStage(stage) {
  for (const e of await fsp.readdir(stage).catch(() => [])) {
    if (!OLD.includes(e)) await fsp.rm(path.join(stage, e), { recursive: true, force: true }).catch(() => {});
    else await fsp.rmdir(path.join(stage, e)).catch(() => {});
  }
  await fsp.rmdir(stage).catch(() => {});
  active.delete(stage);
}

// One of its worlds into saves/, with that name or the next free one
function place(from, game, saves, name) {
  return inTurn(`place|${saves}`, async () => {
    await gamefs.ownDir(game, saves);
    const dest = await uniqueDirName(saves, name);
    await gamefs.renameOver(from, path.join(saves, dest));
    return dest;
  });
}

// One of its worlds in the place of `world`. Gives back where the one that
// was there is now (null: there was none). If it can't be done, everything
// stays as it was.
async function swap(stage, from, world, { only = false } = {}) {
  let old = null;
  if (await there(world)) {
    old = path.join(stage, only ? 'only' : 'old', path.basename(world));
    await fsp.mkdir(path.dirname(old));
    await gamefs.renameOver(world, old);
  }
  try {
    await gamefs.renameOver(from, world);
  } catch (e) {
    // (if it can't go back now, tidy does it)
    if (old) await gamefs.renameOver(old, world).catch((x) => console.error('world', x.message));
    throw e;
  }
  return old;
}

// What an earlier Havi Hub that stopped half way left: a world that was taken
// out of saves/ goes back, and the rest goes. Only with the game closed.
async function tidy(game, saves) {
  const g = await fsp.realpath(game).catch(() => null);
  if (!g) return;
  const s = await fsp.realpath(saves).catch(() => null);
  const own = `${NAME}${which(g)}-`;
  const found = []; // the folders left: { dir, worlds: [{ kind, name, whole }] }
  for (const dir of new Set([path.dirname(g), s].filter(Boolean))) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const stage = path.join(dir, e.name);
      if (!e.isDirectory() || active.has(stage)) continue;
      // (up to December 2026, in saves/: only ever a copy of a point)
      const before = dir === s && /^\.havihub-restore-[0-9a-f]+$/.test(e.name);
      if (!before && !e.name.startsWith(own)) continue;
      const worlds = [];
      for (const kind of before ? [] : OLD) {
        for (const w of await fsp.readdir(path.join(stage, kind), { withFileTypes: true }).catch(() => [])) {
          if (w.isDirectory()) worlds.push({ stage, kind, name: w.name, whole: await there(path.join(stage, kind, w.name, 'level.dat')).catch(() => false) });
        }
      }
      found.push({ stage, worlds });
    }
  }
  // The whole ones first: of two stops, one can have left a world that was
  // being deleted, and it must not take the place of the one that was there
  const failed = new Set();
  for (const w of found.flatMap((f) => f.worlds).sort((a, b) => Number(b.whole) - Number(a.whole))) {
    try {
      // (a whole one goes next to the one that is there: it may have come
      // back here from the trash, where the person looked for it)
      if (w.kind !== 'only' && !w.whole && (await there(path.join(saves, w.name)))) continue;
      await fsp.mkdir(saves, { recursive: true });
      await place(path.join(w.stage, w.kind, w.name), game, saves, w.name);
    } catch (x) {
      failed.add(w.stage);
      console.error('world left half way', x.message);
    }
  }
  for (const { stage } of found) {
    if (failed.has(stage)) continue;
    // (an hour: another Havi Hub, on the same folder, may be using it)
    try {
      if (Date.now() - (await fsp.stat(stage)).mtimeMs > HOUR) await fsp.rm(stage, { recursive: true, force: true });
    } catch (x) {
      console.error('world left half way', x.message);
    }
  }
}

module.exports = { makeStage, readFrom, dropStage, place, swap, tidy, linkedSaves, closeFirst, STAGE_NAME: NAME };
