// API: what is installed in a profile (mods, resource packs, shaders, data
// packs): listing, turning on and off, adding, removing, and their updates
// and versions.
const fsp = require('node:fs/promises');
const path = require('node:path');
const autodeps = require('../../prism/deps');
const folders = require('../../prism/folders');
const { whatIs } = require('../../prism/whatis');
const misplaced = require('../../prism/misplaced');
const { isVanilla, KINDS } = require('../../prism/content');
const folderwatch = require('../../util/folderwatch');
const shared = require('../../prism/sharedpacks');
const state = require('../state');
const { gameDirOf, readPack } = require('../../prism/instances');
const { need } = require('../services');
const { emit } = require('../events');
const { trash, pickFiles, openPath } = require('../helpers');

const store = require('../../contentStore');
const { tr } = require('../../../shared/usertext');

const gameOf = async (id) => gameDirOf((await need('instances').get(id)).root);
// where Prism keeps its data (the shared packs live next to the profiles)
const dataRoot = () => state.ctx && state.ctx.dataDir;
const allGames = async () => {
  const l = await need('instances').list();
  return (l.instances || l || []).filter((i) => i && i.root && !i.broken).map((i) => ({ id: i.id, gameDir: i.gameDir || gameDirOf(i.root) }));
};

// the list being watched: its number, so one asked for before it is not started after it
let watching = 0;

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
  'content.list': async (id, kind, opts) => {
    const root = dataRoot();
    const isShared = root && shared.KINDS.includes(kind);
    // a profile made after a pack was put in all of them gets it now
    if (isShared) await shared.sync(root, { id, gameDir: await gameOf(id) }).catch((e) => console.error('shared packs', e.message));
    const r = await need('content').list(id, kind, opts);
    if (isShared) await shared.mark(root, id, kind, r.items).catch(() => {});
    return r;
  },
  // "Poner en todos los perfiles": one copy, linked into every profile
  'content.shareAll': async (id, kind, fileName) => {
    const root = dataRoot();
    if (!root) throw new Error('no data dir');
    const item = ((await need('content').list(id, kind)).items || []).find((i) => i.fileName === fileName);
    return shared.share(root, { kind, from: id, gameDir: await gameOf(id), fileName, name: item ? item.name : fileName }, await allGames());
  },
  // "Dejar solo en este perfil": out of the others (to the trash)
  // forever: the page asked again, after NO_TRASH (util/trash.js)
  'content.unshareAll': async (id, packId, opts) => {
    const root = dataRoot();
    if (!root) throw new Error('no data dir');
    return shared.unshare(root, String(packId), await allGames(), trash, id, { forever: Boolean(opts && opts.forever === true) });
  },
  'content.sharedCount': async () => {
    const root = dataRoot();
    return root ? (await allGames()).length : 0;
  },
  // "provider:projectId" of what a profile has, including the files that came
  // without metadata (a modpack's), recognized by their hash (platforms/adopt.js)
  'content.installedKeys': async (id, kind, opts) => need('platforms').installedKeys(id, kind, { world: opts && typeof opts.world === 'string' ? opts.world : undefined }),
  'content.setEnabled': async (id, kind, files, enabled, opts) => {
    for (const f of [].concat(files)) {
      await need('content').setEnabled(id, kind, f, enabled, opts);
      await need('platforms').fileRenamed(id, kind, f, enabled ? f.replace(/\.disabled$/i, '') : `${f}.disabled`, opts && opts.world);
    }
  },
  // locked files are never updated: the pending update for them goes away
  'content.setLocked': async (id, kind, files, locked, opts = {}) => {
    for (const f of [].concat(files)) await need('content').setLocked(id, kind, f, locked, opts);
    const cache = await need('platforms').cachedUpdates(id, kind, opts.world).catch(() => null);
    if (cache && locked) for (const f of [].concat(files)) delete cache.updates[f];
    return locked;
  },
  // Returns the mods that came with another and that, after this, nothing
  // needs (orphans), so the page can offer to remove them too, and the files
  // the trash didn't take (noTrash), which stay unless the page asks again and
  // calls with opts.forever
  'content.remove': async (id, kind, files, opts) => {
    const content = need('content');
    const list = [].concat(files);
    const unusedNow = async () => (kind === 'mods' ? (await content.list(id, kind, opts).catch(() => ({ items: [] }))).items : []);
    const before = await unusedNow();
    const gone = new Set(list.map((f) => String(f).toLowerCase()));
    const wasUnused = new Set(before.filter((i) => i.unused).map((i) => i.fileName));
    const noTrash = [];
    for (const f of list) {
      await content.remove(id, kind, f, opts, trash).catch((e) => {
        if (e.code !== 'NO_TRASH') throw e;
        noTrash.push(f);
        gone.delete(String(f).toLowerCase());
      });
    }
    const removedNow = list.filter((f) => !noTrash.includes(f));
    // a pack that was in every profile: here it stays removed
    if (dataRoot() && shared.KINDS.includes(kind)) await shared.forget(dataRoot(), id, kind, removedNow).catch(() => {});
    if (kind !== 'mods') return { orphans: [], noTrash };
    const removed = before.filter((i) => gone.has(i.fileName.toLowerCase()));
    if (removed.length) await autodeps.forgetAuto(path.dirname(path.dirname(removed[0].path)), removed.map(autodeps.keyOf)).catch(() => {});
    const orphans = (await unusedNow()).filter((i) => i.unused && !wasUnused.has(i.fileName)).map((i) => ({ fileName: i.fileName, name: i.name, autoFor: i.autoFor }));
    return { orphans, noTrash };
  },
  // Folders to sort what a profile has (prism/folders.js)
  'content.folders': async (id, kind) => folders.forKind(await folders.read(await gameOf(id)), kind).folders,
  'content.folderCreate': async (id, kind, name) => folders.create(await gameOf(id), kind, name),
  'content.folderRename': async (id, folderId, name) => folders.rename(await gameOf(id), folderId, name),
  'content.folderRemove': async (id, folderId) => folders.remove(await gameOf(id), folderId),
  'content.moveToFolder': async (id, kind, keys, folderId) => {
    const want = new Set([].concat(keys).map(String));
    const { items } = await need('content').list(id, kind);
    const old = items.filter((i) => want.has(i.key)).map(autodeps.fileKey);
    return folders.move(await gameOf(id), kind, [...want], folderId || null, old);
  },
  // opts.paths: files dropped on the profile; none, the person picks them. Each
  // goes where its contents say (prism/content.js); null when none was picked
  'content.addFiles': async (id, kind, opts = {}) => {
    const files = opts.paths || (await pickFiles({ multi: true, filters: [{ name: 'Archivos', extensions: ['jar', 'zip', 'litemod', 'mrpack'] }] }));
    if (!files.length) return null;
    const r = await need('content').addFiles(id, kind || null, files, opts, trash);
    const left = [];
    for (const l of r.left) {
      // a world goes with the others; a modpack is for the page to ask about
      if (l.code === 'world') {
        try {
          r.added.push({ name: await need('worlds').importZip(id, l.path), kind: 'worlds' });
          continue;
        } catch (e) {
          Object.assign(l, { message: e.message, i18n: e.i18n, code: e.code || '' });
        }
      }
      if (l.code === 'pack') l.info = await need('modpacks').packInfo(l.path);
      left.push(l);
    }
    return { ...r, left };
  },
  // a link the game can't follow, changed for the file it leads to (to: where the page said it led)
  'content.copyLinked': async (id, kind, fileName, to, opts) => need('content').copyLinked(id, kind, String(fileName), String(to), opts || {}),
  // The folders of the list on screen: 'content:changed' when something else
  // moves files in or out of them (util/folderwatch.js). One list at a time.
  'content.watch': async (id, kinds, opts) => {
    const mine = ++watching;
    folderwatch.stop();
    const content = need('content');
    const root = await need('instances').locate(id);
    const dirs = [];
    for (const k of [].concat(kinds).filter((x) => KINDS[x])) dirs.push(await content.folderFor(id, k, opts || {}));
    if (mine !== watching || !state.win) return;
    folderwatch.watch({ root, game: gameDirOf(root), dirs }, () => emit('content:changed', { instanceId: id }));
  },
  'content.unwatch': async () => {
    watching++;
    folderwatch.stop();
  },
  // What the profile's page warns about before the game does: mods where the
  // game doesn't look (prism/misplaced.js), mods in a profile that loads none,
  // two game folders
  'content.notices': async (id) => {
    const root = await need('instances').locate(id);
    const { files, folders: two } = await misplaced.find(root);
    const vanilla = isVanilla(await readPack(root)) ? files.length + (await need('instances').counts(id)).mods : 0;
    return { misplaced: vanilla ? [] : files.map((f) => ({ name: f.name, where: f.where })), vanilla, folders: two };
  },
  'content.moveMisplaced': async (id) => misplaced.move(need('content'), id, trash),
  // the modpacks among some files dropped where there is no profile
  'content.packs': async (paths) => {
    const out = [];
    for (const p of [].concat(paths).slice(0, 50).map(String)) if ((await whatIs(p).catch(() => ({}))).is === 'pack') out.push(await need('modpacks').packInfo(p));
    return out;
  },
  'content.openFolder': async (id, kind, opts) => {
    const folder = await need('content').folderFor(id, kind, opts || {});
    await fsp.mkdir(folder, { recursive: true });
    return openPath(folder);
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
  'content.switchVersion': async (id, kind, fileName, target, opts) => {
    // (a world's data packs aren't in the history)
    if (!(opts && opts.world)) await need('history').snapshot(String(id || ''), { reason: 'update' }).catch((e) => console.error('history', e.message));
    return need('platforms').switchVersion(id, kind, fileName, target, opts || {});
  },
  'content.previousVersions': async (id) => need('platforms').previousVersions(id),
  'platforms.changelog': async (source, projectId, versionId) => need('platforms').changelog(source, projectId, versionId),
};

module.exports = handlers;
