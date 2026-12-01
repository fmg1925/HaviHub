// API: what is installed in a profile (mods, resource packs, shaders, data
// packs): listing, turning on and off, adding, removing, and their updates
// and versions.
const { shell } = require('electron');
const fsp = require('node:fs/promises');
const { need } = require('../services');
const { trash, pickFiles } = require('../helpers');

const handlers = {
  // ---- content ----
  'content.list': async (id, kind, opts) => need('content').list(id, kind, opts),
  'content.setEnabled': async (id, kind, files, enabled, opts) => {
    for (const f of [].concat(files)) await need('content').setEnabled(id, kind, f, enabled, opts);
  },
  'content.remove': async (id, kind, files, opts) => {
    for (const f of [].concat(files)) await need('content').remove(id, kind, f, opts, trash);
  },
  'content.addFiles': async (id, kind, opts = {}) => {
    const exts = kind === 'mods' ? ['jar', 'zip', 'litemod'] : ['zip', 'jar'];
    const files = opts.paths || (await pickFiles({ multi: true, filters: [{ name: 'Archivos', extensions: exts }] }));
    if (!files.length) return [];
    return need('content').addFiles(id, kind, files, opts);
  },
  'content.openFolder': async (id, kind, opts) => {
    const folder = await need('content').folderFor(id, kind, opts || {});
    await fsp.mkdir(folder, { recursive: true });
    return shell.openPath(folder);
  },
  'content.checkUpdates': async (id, kind, opts) => need('platforms').checkUpdates(id, kind, opts),
  'content.cachedUpdates': async (id, kind, opts = {}) => need('platforms').cachedUpdates(id, kind, opts.world),
  'content.update': async (id, kind, fileName, upd, opts) => need('platforms').applyUpdate(id, kind, fileName, upd, opts),
  'content.updateAll': async (id, kind, opts) => need('platforms').updateAll(id, kind, opts),
  'content.enrich': async (items) => need('platforms').enrich(items),
  'content.projectOf': async (id, kind, fileName, opts) => need('platforms').projectOf(id, kind, fileName, opts || {}),
  'content.versions': async (id, kind, fileName, opts) => need('platforms').versionsFor(id, kind, fileName, opts || {}),
  'content.switchVersion': async (id, kind, fileName, target, opts) => need('platforms').switchVersion(id, kind, fileName, target, opts || {}),
  'content.previousVersions': async (id) => need('platforms').previousVersions(id),
  'platforms.changelog': async (source, projectId, versionId) => need('platforms').changelog(source, projectId, versionId),
};

module.exports = handlers;
