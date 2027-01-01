// Resource packs and shaders in every profile ("En todos los perfiles").
//
// The pack is kept once in <data>/havihub-shared/<kind>/ and each profile
// gets a hard link to it: no extra space (a copy where links can't be made:
// another disk, FAT32, a folder pack). A profile made later gets it too, the
// next time its content is listed or its game starts.
//
// Nothing is forced: a profile that already had a file with that name keeps
// its own; removing the pack from one profile takes it out of that profile
// only, and it does not come back there. "Quitar de los otros perfiles"
// moves the copies it placed to the trash (undoable) and leaves the profile
// it came from as it is.
//
// Kept in <data>/havihub-shared/shared.json:
//   { packs: [{ id, kind, fileName, name, from, placed: {profileId: true},
//               skip: {profileId: 'had' | 'removed'}, at }] }
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('../util/gamefs');
const { tooLong, inUse } = require('../contentStore');
const { readJsonState, writeJson, setAside, withFile } = require('../util/fsx');
const { toTrash } = require('../util/trash');
const { UserError } = require('../../shared/usertext');

const KINDS = ['resourcepacks', 'shaderpacks'];
const MAX = 200;

const baseOf = (fileName) => (/\.disabled$/i.test(fileName) ? fileName.slice(0, -'.disabled'.length) : fileName);
const dirOf = (root) => path.join(root, 'havihub-shared');
const fileOf = (root) => path.join(dirOf(root), 'shared.json');
const masterOf = (root, p) => path.join(dirOf(root), p.kind, p.fileName);
const safeName = (n) => typeof n === 'string' && n && n === path.basename(n) && n !== '.' && n !== '..' && !/[\\/]/.test(n);

// (a damaged list keeps what can be got back; one that can't be read now is an
// error: taken as empty, the next change would forget every shared pack)
async function load(root) {
  const { value: j, state } = await readJsonState(fileOf(root));
  const packs = j && Array.isArray(j.packs) ? j.packs.filter((p) => p && KINDS.includes(p.kind) && safeName(p.fileName) && typeof p.id === 'string') : [];
  for (const p of packs) {
    p.placed = p.placed && typeof p.placed === 'object' ? p.placed : {};
    p.skip = p.skip && typeof p.skip === 'object' ? p.skip : {};
  }
  return { packs, damaged: state === 'damaged' };
}

const read = async (root) => ({ packs: (await load(root)).packs });

async function write(root, data) {
  if (data.damaged) await setAside(fileOf(root));
  data.damaged = false;
  await writeJson(fileOf(root), { packs: data.packs }, 2, { durable: true });
}

// read, changed and written as one step
const edit = (root, fn) => withFile(fileOf(root), async () => fn(await load(root)));

const lexists = (p) =>
  fsp.lstat(p).then(
    () => true,
    () => false,
  );

// from → dest: a hard link for a file (a copy if it can't be, or on Windows if
// the path is too long: contentStore.js), a copy for a folder
// as: dest's own path, when it goes through an open folder (gamefs.js hold)
async function place(from, dest, as = dest) {
  const st = await fsp.stat(from);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  if (st.isDirectory()) {
    await fsp.cp(from, dest, { recursive: true, errorOnExist: true, force: false });
    return 'copy';
  }
  try {
    // (a game that is open could write in a link, and change it for every profile)
    if (tooLong(as) || inUse(as)) throw new Error('a copy');
    await fsp.link(from, dest);
    return 'link';
  } catch (e) {
    if (e && e.code === 'EEXIST') throw e;
    await fsp.copyFile(from, dest, fs.constants.COPYFILE_EXCL);
    return 'copy';
  }
}

// does a profile already have it (turned on or off)?
async function has(gameDir, p) {
  const dir = path.join(gameDir, p.kind);
  return (await lexists(path.join(dir, p.fileName))) || lexists(path.join(dir, `${p.fileName}.disabled`));
}

// put the shared packs a profile is missing in it; true if something changed
async function fill(root, data, inst) {
  let changed = false;
  for (const p of data.packs) {
    if (!inst || !inst.id || !inst.gameDir || inst.id === p.from || p.placed[inst.id] || p.skip[inst.id]) continue;
    const master = masterOf(root, p);
    if (!(await lexists(master))) continue;
    if (await has(inst.gameDir, p)) {
      p.skip[inst.id] = 'had';
    } else {
      try {
        const dir = path.join(inst.gameDir, p.kind);
        await gamefs.holding(inst.gameDir, dir, { make: true }, (h) => place(master, path.join(h.path, p.fileName), path.join(dir, p.fileName)));
        p.placed[inst.id] = true;
      } catch (e) {
        console.error('shared pack', p.fileName, inst.id, e.message);
        continue;
      }
    }
    changed = true;
  }
  return changed;
}

// Share one pack of a profile with all the others. instances: [{id, gameDir}]
async function share(root, { kind, from, gameDir, fileName, name }, instances) {
  if (!KINDS.includes(kind)) throw new UserError('Esto no se puede poner en todos los perfiles.');
  const base = baseOf(String(fileName || ''));
  if (!safeName(base)) throw new UserError('Esto no se puede poner en todos los perfiles.');
  return edit(root, (data) => shareNow(root, data, { kind, from, gameDir, fileName, name, base }, instances));
}

async function shareNow(root, data, { kind, from, gameDir, fileName, name, base }, instances) {
  if (data.packs.some((p) => p.kind === kind && p.fileName.toLowerCase() === base.toLowerCase())) throw new UserError('Ya está en todos tus perfiles.');
  if (data.packs.length >= MAX) throw new UserError('Ya hay demasiados packs en todos los perfiles.');
  const src = path.join(gameDir, kind, fileName);
  if (!(await lexists(src))) throw new UserError('Ese archivo ya no está en el perfil.');
  const p = { id: crypto.randomBytes(6).toString('hex'), kind, fileName: base, name: String(name || base).slice(0, 120), from, placed: {}, skip: {}, at: Date.now() };
  const master = masterOf(root, p);
  await fsp.rm(master, { recursive: true, force: true });
  await place(src, master);
  data.packs.push(p);
  for (const inst of instances) await fill(root, data, inst);
  await write(root, data);
  return { id: p.id, placed: Object.keys(p.placed).length, had: Object.keys(p.skip).length };
}

// a profile seen now: it gets what it is missing
function sync(root, inst) {
  return edit(root, async (data) => {
    if (!data.packs.length) return 0;
    const before = data.packs.reduce((n, p) => n + Object.keys(p.placed).length, 0);
    if (await fill(root, data, inst)) await write(root, data);
    return data.packs.reduce((n, p) => n + Object.keys(p.placed).length, 0) - before;
  });
}

// Back to one profile only (keep: its id): the copies placed in the others
// go to the trash (trashFn); the ones that had their own keep it, and so
// does the profile it came from unless the person removes it there
// Where the trash doesn't take them they stay, still shared, and it is an
// error with code NO_TRASH; forever: they go without the trash (util/trash.js)
function unshare(root, id, instances, trashFn, keep, opts) {
  return edit(root, async (data) => {
    const p = data.packs.find((x) => x.id === id);
    if (!p) return { removed: 0 };
    let removed = 0;
    let failed = null;
    for (const inst of instances) {
      if (inst.id === keep || !p.placed[inst.id] || !inst.gameDir) continue;
      const dir = path.join(inst.gameDir, p.kind);
      const h = await gamefs.hold(inst.gameDir, dir).catch(() => null);
      if (!h && (await lexists(dir))) continue;
      try {
        for (const n of h ? [p.fileName, `${p.fileName}.disabled`] : []) {
          const f = path.join(h.path, n);
          if (!(await lexists(f))) continue;
          await toTrash(f, trashFn, { ...opts, real: path.join(dir, n) });
          removed++;
        }
        // (if the others can't go now, it doesn't come back to this one)
        delete p.placed[inst.id];
        p.skip[inst.id] = 'removed';
      } catch (e) {
        failed = failed || e;
      } finally {
        if (h) await h.close();
      }
    }
    if (failed) {
      await write(root, data);
      throw failed;
    }
    await fsp.rm(masterOf(root, p), { recursive: true, force: true }).catch(() => {});
    data.packs = data.packs.filter((x) => x !== p);
    await write(root, data);
    return { removed };
  });
}

// The person removed it from one profile: there it stays removed
function forget(root, instId, kind, fileNames) {
  return edit(root, async (data) => {
    let changed = false;
    for (const f of [].concat(fileNames)) {
      const base = baseOf(String(f)).toLowerCase();
      const p = data.packs.find((x) => x.kind === kind && x.fileName.toLowerCase() === base);
      if (!p || p.from === instId) continue;
      delete p.placed[instId];
      p.skip[instId] = 'removed';
      changed = true;
    }
    if (changed) await write(root, data);
  });
}

// The profile was deleted: a new one by its name is another profile
function forgetProfile(root, instId) {
  return edit(root, async (data) => {
    let changed = false;
    for (const p of data.packs) {
      if (p.from !== instId && !p.placed[instId] && !p.skip[instId]) continue;
      delete p.placed[instId];
      delete p.skip[instId];
      if (p.from === instId) p.from = '';
      changed = true;
    }
    if (changed) await write(root, data);
  });
}

// items of a profile's list: the shared ones get `shared` ({id, origin})
async function mark(root, instId, kind, items) {
  if (!KINDS.includes(kind)) return items;
  const data = await read(root);
  const by = new Map(data.packs.filter((p) => p.kind === kind).map((p) => [p.fileName.toLowerCase(), p]));
  for (const it of items) {
    const p = by.get(baseOf(it.fileName).toLowerCase());
    if (p && (p.from === instId || p.placed[instId])) it.shared = { id: p.id, origin: p.from === instId };
  }
  return items;
}

module.exports = { KINDS, read, share, sync, unshare, forget, forgetProfile, mark };
