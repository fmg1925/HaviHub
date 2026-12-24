// The copies of worlds a person made are in the profile's backups/ folder, and
// deleting a profile is for good: before that, they are moved to a folder of
// their own, <data>/havihub-world-copies/<profile's name>/.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('../util/gamefs');
const { inTurn, safeName, isMissing } = require('../util/fsx');
const { UserError } = require('../../shared/usertext');

// Havi Hub's ("World_2026-12-24-10-00-00.zip") and the game's own
// ("2026-12-24_10-00-00_World.zip"). Not the ones made by themselves before
// updates (havihub-saves_…): those are every world each, and nobody asked for them
const COPY = [/_\d{4}(-\d\d){5}\.zip$/i, /^\d{4}(-\d\d){2}_\d\d(-\d\d){2}_.*\.zip$/i];
const isCopy = (n) => !n.startsWith('havihub-saves_') && COPY.some((r) => r.test(n));

async function freeName(dir, name) {
  const { name: stem, ext } = path.parse(name);
  for (let i = 1; ; i++) {
    const p = path.join(dir, i === 1 ? name : `${stem} (${i})${ext}`);
    if (await fsp.lstat(p).then(() => false, isMissing)) return p;
  }
}

async function move(from, dir) {
  const to = await freeName(dir, path.basename(from));
  try {
    await gamefs.renameOver(from, to);
    return;
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
  }
  // another disk: whole there before it goes from here
  const part = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.part`);
  try {
    await fsp.copyFile(from, part, fs.constants.COPYFILE_EXCL);
    const fh = await fsp.open(part, 'r+');
    await fh.sync().finally(() => fh.close());
    await gamefs.renameOver(part, to);
  } catch (e) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw e;
  }
  await fsp.rm(from, { force: true });
}

// Gives back the folder they are in now, or null when there was none. An
// error: some couldn't be moved, and the profile must stay.
async function keepCopies({ game, name, dataDir }) {
  // (a synced profile's folder stays for the others, with its copies)
  if (!(await fsp.lstat(game).then((st) => st.isDirectory(), () => false))) return null;
  const from = path.join(game, 'backups');
  const files = [];
  for (const e of await gamefs.readdir(game, from)) {
    if (e.isFile() && isCopy(e.name) && (await gamefs.stat(game, path.join(from, e.name)))) files.push(path.join(from, e.name));
  }
  if (!files.length) return null;
  const dir = path.join(dataDir, 'havihub-world-copies', safeName(name));
  return inTurn(`copies|${dir}`, async () => {
    try {
      await fsp.mkdir(dir, { recursive: true });
      for (const f of files) await move(f, dir);
    } catch (e) {
      throw new UserError('No se pudieron guardar tus copias de mundos en otra carpeta, así que el perfil no se eliminó: {error}', { error: e.message });
    }
    return dir;
  });
}

module.exports = { keepCopies };
