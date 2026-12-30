// To the system's trash, or an error with code NO_TRASH and nothing deleted:
// there may be no trash there (a USB stick, a folder of another computer), or
// no room in it. Deleting for good is only for a person who was asked again
// (forever), and for what has no trash function (tests).
const fsp = require('node:fs/promises');
const { UserError } = require('../../shared/usertext');
const { isMissing } = require('./fsx');
const { fileError } = require('./fileerror');

const noTrash = () => new UserError('No se pudo mover a la papelera. No se borró nada.', {}, { code: 'NO_TRASH' });

// real: its own path, when `file` goes through an open folder (gamefs.js hold):
// the trash keeps it, to put the file back there
async function toTrash(file, trashFn, { forever = false, real = file } = {}) {
  if (forever || !trashFn) return fsp.rm(file, { recursive: true, force: true });
  if (real !== file) {
    const [a, b] = await Promise.all([file, real].map((p) => fsp.lstat(p).catch(() => null)));
    if (a && !(b && a.ino === b.ino && a.dev === b.dev)) throw noTrash();
  }
  try {
    await trashFn(real);
  } catch (e) {
    if (await fsp.lstat(file).then(() => false, isMissing)) return; // (it isn't there any more)
    console.error('trash', e && e.message);
    // Windows: one the game has open can't go anywhere (nor be deleted for good)
    if (process.platform === 'win32') {
      await fsp.rename(file, file).catch((err) => {
        if (['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw fileError(err, file);
      });
    }
    throw noTrash();
  }
}

module.exports = { toTrash, noTrash };
