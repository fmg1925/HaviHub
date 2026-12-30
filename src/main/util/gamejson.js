// Havi Hub's own small lists inside the game folder (.havihub/, .index/): read
// and changed as one step, so two changes at once are both kept. The folder is
// the game's too (gamefs.js): a damaged list is renamed next to it, which
// never follows a link, before another is written.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('./gamefs');
const { inTurn } = require('./fsx');

const MAX = 4 * 1024 * 1024;

// { value, damaged }: no value when it isn't there or can't be understood
async function readList(root, file) {
  const text = await gamefs.readText(root, file, { max: MAX });
  if (!text || !text.trim()) return { damaged: false };
  try {
    return { value: JSON.parse(text), damaged: false };
  } catch {
    return { damaged: true };
  }
}

async function putAside(file) {
  await gamefs.renameOver(file, `${file}.damaged`).catch(() => gamefs.renameOver(file, `${file}.damaged-${crypto.randomBytes(3).toString('hex')}`));
}

// clean(value): what to work with, whatever the file said. change(data) gives
// what editList gives back; false: nothing to write. text(data) null: no file
async function editList(root, file, clean, change, text = (d) => JSON.stringify(d, null, 2)) {
  // (where it really is: it can come through an open folder, gamefs.js hold)
  const dir = await fsp.realpath(path.dirname(file)).catch(() => path.resolve(path.dirname(file)));
  return inTurn(`list|${path.join(dir, path.basename(file))}`, async () => {
    const r = await readList(root, file);
    const data = clean(r.value);
    const out = change(data);
    if (out === false) return out;
    if (r.damaged) await putAside(file);
    const t = text(data);
    if (t === null) await fsp.rm(file, { force: true });
    else await gamefs.writeFile(root, file, t);
    return out;
  });
}

module.exports = { readList, editList, putAside };
