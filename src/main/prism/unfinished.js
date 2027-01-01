// A profile being made (a modpack downloading, an import copying) has this
// note in its folder until all of it is there. If Havi Hub closes in the
// middle (the computer went off), the folder looks like a normal profile with
// half of its files: the next start finds the note and takes it out.
const fsp = require('node:fs/promises');
const path = require('node:path');
const groups = require('./groups');
const { exists, listDir, readJson, writeJson } = require('../util/fsx');

const NOTE = '.havihub-installing';

// copy: all of it comes from another place that stays as it was.
// worlds: the ones the modpack brings, by folder.
const begin = (root, { copy = false, worlds = [] } = {}) => writeJson(path.join(root, NOTE), { copy, worlds }, 4, { durable: true });
// (it must go: with it, a whole profile would be taken for half of one)
const end = (root) => fsp.rm(path.join(root, NOTE), { force: true, maxRetries: 6, retryDelay: 250 });
const isUnfinished = (root) => exists(path.join(root, NOTE));

// Out of the disk. It stops being a profile first and the note goes last: cut
// in the middle too, the next start goes on.
async function remove(root) {
  const rm = (p) => fsp.rm(p, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  await rm(path.join(root, 'instance.cfg'));
  for (const ent of await listDir(root)) if (ent.name !== NOTE) await rm(path.join(root, ent.name));
  await rm(root);
}

// Something of the person's in it: Prism Launcher, with the profiles shared,
// may have played it meanwhile
async function played(root, note) {
  if (!note || note.copy === true) return false;
  for (const name of ['minecraft', '.minecraft']) {
    if (await exists(path.join(root, name, 'logs'))) return true;
    const brought = new Set(Array.isArray(note.worlds) ? note.worlds : []);
    for (const ent of await listDir(path.join(root, name, 'saves'))) if (ent.isDirectory() && !brought.has(ent.name)) return true;
  }
  return false;
}

// When Havi Hub starts, before anything is being made: how many went
async function clean(ctx) {
  // (looked up first: one that begins to be made meanwhile is not half made)
  const found = [];
  for (const dir of (await ctx.dirs()).instanceDirs) {
    for (const ent of await listDir(dir)) if (ent.isDirectory() && (await isUnfinished(path.join(dir, ent.name)))) found.push(path.join(dir, ent.name));
  }
  let n = 0;
  for (const root of found) {
    try {
      if (await played(root, await readJson(path.join(root, NOTE), {}))) await end(root);
      else {
        await remove(root);
        await groups.removeInstance(ctx, path.basename(root)).catch(() => {});
        n++;
      }
    } catch (e) {
      console.error('unfinished profile', e.message);
    }
  }
  return n;
}

module.exports = { NOTE, begin, end, isUnfinished, remove, clean };
