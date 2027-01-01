// Havi Hub's data folder (the profiles, accounts and points): opening the one
// in the settings, and looking at one the person picks before it is saved.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { exists, isMissing } = require('./util/fsx');
const { IniFile } = require('./util/ini');
const { dataDirCandidates } = require('./prism/paths');
const { THEME_ID } = require('./engine');
const { UserError } = require('../shared/usertext');

const DENIED = new Set(['EACCES', 'EPERM', 'EROFS']);

// The folder in the settings, ready to be used, or an error with `why`:
// 'missing', 'denied' or the system's code. One the person chose is never made
// here: its disk may not be connected, and an empty folder in its place would
// look like everything was lost (app.setDataDir makes it, once).
async function openDataDir(dir, chosen) {
  const instances = path.join(dir, 'instances');
  try {
    if (!chosen) await fsp.mkdir(instances, { recursive: true });
    await fsp.readdir(instances);
  } catch (e) {
    // (EEXIST: a link in its place that leads nowhere)
    e.why = isMissing(e) || e.code === 'EEXIST' ? 'missing' : DENIED.has(e.code) ? 'denied' : e.code || 'other';
    throw e;
  }
}

// The same folder, also through links or with other capitals on Windows
async function sameFolder(a, b) {
  const [x, y] = await Promise.all([a, b].map((p) => fsp.realpath(p).catch(() => path.resolve(p))));
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

// Prism Launcher's own folder (or PolyMC's, MultiMC's): Havi Hub's engine
// would write its settings over the ones there
async function isOtherLauncher(dir) {
  for (const c of dataDirCandidates()) if (await sameFolder(c, dir)) return true;
  const mine = path.join(dir, 'prismlauncher.cfg');
  if (await exists(mine)) return (await IniFile.load(mine)).get('ApplicationTheme') !== THEME_ID;
  return (await exists(path.join(dir, 'polymc.cfg'))) || (await exists(path.join(dir, 'multimc.cfg')));
}

// A folder the person picked: made, and tried by writing in it
async function prepareNew(dir) {
  if (await isOtherLauncher(dir)) throw new UserError('Esa carpeta es de otro launcher, y sus ajustes cambiarían. Para usar esos perfiles, impórtalos o ve a "Sincronizar perfiles".');
  const instances = path.join(dir, 'instances');
  const probe = path.join(dir, `.havihub-${process.pid}-${Date.now()}.tmp`);
  let made;
  try {
    made = await fsp.mkdir(instances, { recursive: true });
    await fsp.writeFile(probe, '', { flag: 'wx' });
    await fsp.rm(probe);
  } catch (e) {
    console.error('data folder', dir, e.message);
    await fsp.rm(probe, { force: true }).catch(() => {});
    if (made) await fsp.rmdir(instances).catch(() => {});
    throw new UserError('No se puede escribir en esa carpeta. Elige otra.', undefined, { code: e.code });
  }
}

module.exports = { openDataDir, prepareNew };
