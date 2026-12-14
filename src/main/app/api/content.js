// API: what is installed in a profile (mods, resource packs, shaders, data
// packs): listing, turning on and off, adding, removing, and their updates
// and versions.
const { shell } = require('electron');
const fsp = require('node:fs/promises');
const { need } = require('../services');
const { trash, pickFiles } = require('../helpers');

const store = require('../../contentStore');
const { tr } = require('../../../shared/usertext');

const handlers = {
  // ---- shared content store (Ajustes → Launcher) ----
  'store.stats': async () => store.stats(),
  // every profile's mods, resource packs and shaders: identical files become one
  'store.dedupe': async () =>
    need('tasks').run(tr('Juntando archivos repetidos'), { kind: 'generic', cancelable: false }, async (task) => {
      const list = await need('instances').list();
      const dirs = (list.instances || list || []).map((i) => i.gameDir).filter(Boolean);
      const r = await store.dedupe(dirs, (done, total) => task.progress(total ? done / total : 0, tr('Revisando archivos ({done}/{total})', { done, total })));
      await store.prune();
      return r;
    }),
  // files no profile uses: down to the limit, or all of them
  'store.prune': async (all = false) => store.prune(all ? 0 : undefined),
  // ---- content ----
  // Havi Hub's notes about mods (telemetry, ads, incompatible…), for the cards
  'modnotes.list': async () => need('modnotes').get(),
  // and about servers (pay to win, scams…), for the server lists
  'servernotes.list': async () => need('servernotes').get(),
  'content.list': async (id, kind, opts) => need('content').list(id, kind, opts),
  // "provider:projectId" of what a profile has, including the files that came
  // without metadata (a modpack's), recognized by their hash (platforms/adopt.js)
  'content.installedKeys': async (id, kind, opts) => need('platforms').installedKeys(id, kind, { world: opts && typeof opts.world === 'string' ? opts.world : undefined }),
  'content.setEnabled': async (id, kind, files, enabled, opts) => {
    for (const f of [].concat(files)) await need('content').setEnabled(id, kind, f, enabled, opts);
  },
  // locked files are never updated: the pending update for them goes away
  'content.setLocked': async (id, kind, files, locked, opts = {}) => {
    for (const f of [].concat(files)) await need('content').setLocked(id, kind, f, locked, opts);
    const cache = await need('platforms').cachedUpdates(id, kind, opts.world).catch(() => null);
    if (cache && locked) for (const f of [].concat(files)) delete cache.updates[f];
    return locked;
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
  'content.updateAll': async (id, kind, opts) => {
    // the profile before updating all of a kind, in its history (history.js)
    await need('history').snapshot(String(id || ''), { reason: 'update' }).catch((e) => console.error('history', e.message));
    return need('platforms').updateAll(id, kind, opts);
  },
  'content.enrich': async (items) => need('platforms').enrich(items),
  'content.projectOf': async (id, kind, fileName, opts) => need('platforms').projectOf(id, kind, fileName, opts || {}),
  'content.versions': async (id, kind, fileName, opts) => need('platforms').versionsFor(id, kind, fileName, opts || {}),
  'content.switchVersion': async (id, kind, fileName, target, opts) => need('platforms').switchVersion(id, kind, fileName, target, opts || {}),
  'content.previousVersions': async (id) => need('platforms').previousVersions(id),
  'platforms.changelog': async (source, projectId, versionId) => need('platforms').changelog(source, projectId, versionId),
};

module.exports = handlers;
