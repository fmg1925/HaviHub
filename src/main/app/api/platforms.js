// API: Modrinth and CurseForge — search, project pages, versions, installing
// content and modpacks, the files that must be downloaded by hand — and the
// versions of Minecraft and its loaders (meta).
const { modrinth } = require('../../platforms/modrinth');
const { need } = require('../services');
const { emit } = require('../events');
const { getBlockedDownloads, readDownloadsFolder, cancelBlockedDownloads } = require('../curseforge-site');
const { UserError } = require('../../../shared/usertext');

const handlers = {
  // ---- platforms ----
  'platforms.search': async (opts) => need('platforms').search(opts),
  'platforms.discover': async (opts) => need('platforms').discover(opts),
  'platforms.categories': async (source, type) => need('platforms').categories(source, type),
  'platforms.project': async (source, id) => need('platforms').project(source, id),
  'platforms.projectsByIds': async (list) => need('platforms').projectsByIds(list),
  'platforms.modpacksWith': async (source, id, opts = {}) => need('platforms').modpacksWith(source === 'curseforge' ? 'curseforge' : 'modrinth', String(id || ''), { title: String((opts && opts.title) || '').slice(0, 120), loaders: Array.isArray(opts && opts.loaders) ? opts.loaders.map(String).slice(0, 6) : [] }),
  'platforms.counterpart': async (source, id) => need('platforms').counterpart(source === 'curseforge' ? 'curseforge' : 'modrinth', String(id || '')),
  'platforms.resolveLink': async (link) => need('platforms').resolveLink(String(link)),
  'platforms.versions': async (source, id, opts) => need('platforms').versions(source, id, opts),
  'platforms.install': async (opts) => need('platforms').install(opts),
  'platforms.resolveBlocked': async (entries, mode) => {
    await readDownloadsFolder();
    return getBlockedDownloads().resolve(Array.isArray(entries) ? entries.filter((e) => e && e.key && e.resume) : [], mode === 'browser' ? 'browser' : 'window');
  },
  'platforms.cancelBlocked': async () => {
    cancelBlockedDownloads();
    return true;
  },
  // what a modpack brings, to choose before installing it
  'platforms.modpackContents': async (opts = {}) => need('modpacks').contents({ source: opts.source === 'curseforge' ? 'curseforge' : 'modrinth', projectId: String(opts.projectId || ''), versionId: opts.versionId ? String(opts.versionId) : undefined, light: opts.light === true }),
  // a packwiz modpack's pack.toml: what it is, before installing it (platforms/packwiz.js)
  'platforms.packwizInfo': async (url) => {
    const pw = require('../../platforms/packwiz');
    const h = await pw.readHead(pw.packUrl(String(url || '').slice(0, 2048)));
    return { url: h.url, name: h.name, author: h.author, version: h.version, mcVersion: h.mcVersion, loader: h.loader };
  },
  'platforms.installModpack': async (opts) => {
    const exclude = Array.isArray(opts && opts.exclude) ? opts.exclude.filter((x) => typeof x === 'string' && x.length < 1024).slice(0, 5000) : undefined;
    const r = await need('modpacks').install({ ...opts, exclude });
    emit('instances:changed', {});
    return r;
  },
  // a modpack profile: whether a newer version of its pack is out, and updating it when the person asks
  'modpacks.checkUpdate': async (id) => need('modpacks').checkUpdate(String(id || '')),
  // what that version changes in the profile, before updating (modpacks.previewUpdate)
  'modpacks.preview': async (id, versionId) => {
    if (typeof versionId !== 'string' || !versionId || versionId.length > 128) throw new UserError('Elige una versión del modpack');
    return need('modpacks').previewUpdate(String(id || ''), versionId);
  },
  'modpacks.update': async (id, versionId) => {
    id = String(id || '');
    if (typeof versionId !== 'string' || !versionId || versionId.length > 128) throw new UserError('Elige una versión del modpack');
    if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes de actualizar el modpack');
    // the profile as it was, in its history (history.js)
    await need('history').snapshot(id, { reason: 'pack-update' }).catch((e) => console.error('history', e.message));
    if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes de actualizar el modpack'); // (opened meanwhile)
    const r = await need('modpacks').update(id, versionId);
    emit('instances:changed', {});
    emit('content:changed', { instanceId: id });
    return r;
  },
  // files an unfinished update left only in the backup (an unfinished one is undone first), and putting them back
  'modpacks.packBackup': async (id) => {
    id = String(id || '');
    if (need('launcher').isRunning(id)) return { leftovers: 0 };
    return need('modpacks').packBackup(id);
  },
  'modpacks.restoreBackup': async (id) => {
    id = String(id || '');
    if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes de recuperar los archivos');
    const r = await need('modpacks').restorePackBackup(id);
    emit('content:changed', { instanceId: id });
    return r;
  },
  'platforms.gameVersions': async () => modrinth.gameVersions(),

  // ---- meta ----
  'meta.minecraft': async () => need('meta').minecraftVersions(),
  'meta.loaderVersions': async (loader, mc) => need('meta').loaderVersions(loader, mc),
  'meta.loadersFor': async (mc) => need('meta').loadersFor(mc),
};

module.exports = handlers;
