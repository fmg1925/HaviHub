// API: Modrinth and CurseForge — search, project pages, versions, installing
// content and modpacks, the files that must be downloaded by hand — and the
// versions of Minecraft and its loaders (meta).
const { modrinth } = require('../../platforms/modrinth');
const { need } = require('../services');
const { emit } = require('../events');
const { getBlockedDownloads, cancelBlockedDownloads } = require('../curseforge-site');

const handlers = {
  // ---- platforms ----
  'platforms.search': async (opts) => need('platforms').search(opts),
  'platforms.discover': async (opts) => need('platforms').discover(opts),
  'platforms.categories': async (source, type) => need('platforms').categories(source, type),
  'platforms.project': async (source, id) => need('platforms').project(source, id),
  'platforms.resolveLink': async (link) => need('platforms').resolveLink(String(link)),
  'platforms.versions': async (source, id, opts) => need('platforms').versions(source, id, opts),
  'platforms.install': async (opts) => need('platforms').install(opts),
  'platforms.resolveBlocked': async (entries, mode) => getBlockedDownloads().resolve(Array.isArray(entries) ? entries.filter((e) => e && e.key && e.resume) : [], mode === 'browser' ? 'browser' : 'window'),
  'platforms.cancelBlocked': async () => {
    cancelBlockedDownloads();
    return true;
  },
  'platforms.installModpack': async (opts) => {
    const r = await need('modpacks').install(opts);
    emit('instances:changed', {});
    return r;
  },
  'platforms.gameVersions': async () => modrinth.gameVersions(),

  // ---- meta ----
  'meta.minecraft': async () => need('meta').minecraftVersions(),
  'meta.loaderVersions': async (loader, mc) => need('meta').loaderVersions(loader, mc),
  'meta.loadersFor': async (mc) => need('meta').loadersFor(mc),
};

module.exports = handlers;
