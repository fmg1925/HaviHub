// Whether a profile is being played, also from another launcher: a profile
// shared with Prism Launcher opened there, or one synced with CurseForge.
// Looked at before its worlds or its folder are changed whole (on Windows it
// asks the system, about a second: not for lists).
const path = require('node:path');
const fsp = require('node:fs/promises');
const { PrismContext } = require('../prism/paths');
const { gameDirOf } = require('../prism/instances');
const { gameOpenIn } = require('../prism/hunggames');
const { UserError } = require('../../shared/usertext');
const { need } = require('./services');
const state = require('./state');

// the folders its game may have been opened with: the profile's own, where its
// game folder really is, and the synced ones of the other launchers
async function foldersOf(id) {
  const realOf = (p) => fsp.realpath(p).catch(() => null);
  const root = await need('instances').locate(id);
  const [realRoot, real] = await Promise.all([root, gameDirOf(root)].map(realOf));
  const out = [root, realRoot, real];
  for (const g of (state.config.get().sync || {}).groups || []) {
    // (g.store too: on Windows it can be written another way than the real one, RUNNER~1)
    if (real && g.store && (await realOf(g.store)) === real) out.push(g.store, ...(g.members || []).map((m) => m.dir));
  }
  return out.filter(Boolean);
}

// error: one of its own for what was being done
async function refuseOpen(id, error = new UserError('Cierra el juego antes')) {
  if (need('launcher').isRunning(id) || (await gameOpenIn(await foldersOf(id)))) throw error;
}

// profiles about to be moved out of a Prism Launcher's folder
async function refuseOpenThere(prismDir, ids) {
  const { instanceDirs } = await new PrismContext(prismDir, null).dirs();
  if (await gameOpenIn(instanceDirs.flatMap((d) => (ids || []).map((id) => path.join(d, String(id)))))) throw new UserError('Cierra el juego antes');
}

module.exports = { refuseOpen, refuseOpenThere };
