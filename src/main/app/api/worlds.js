// API: a profile's worlds (backups, copies, imports) and its servers, plus
// the server directory and pings from this computer.
const { shell } = require('electron');
const serverDirectory = require('../../platforms/servers');
const { cleanText } = require('../../../shared/limits.js');
const { need } = require('../services');
const { emit } = require('../events');
const { pingServer } = require('../ping');
const { trash, pickFiles } = require('../helpers');
const { UserError } = require('../../../shared/usertext');

const closed = (id) => {
  if (need('launcher').isRunning(id)) throw new UserError('Cierra el juego antes');
};

const handlers = {
  // ---- worlds & servers ----
  'worlds.list': async (id) => {
    if (!need('launcher').isRunning(id)) await need('worlds').tidy(id).catch((e) => console.error('worlds', e.message));
    return need('worlds').list(id);
  },
  // forever: the page asked again, after NO_TRASH (util/trash.js)
  'worlds.remove': async (id, folder, opts) => {
    closed(id);
    return need('worlds').remove(id, folder, trash, { forever: Boolean(opts && opts.forever === true) });
  },
  'worlds.duplicate': async (id, folder) => need('worlds').duplicate(id, folder),
  'worlds.backupAll': async (id) => need('worlds').backupAll(id, { keep: 3 }),
  'worlds.backup': async (id, folder) => {
    const dest = await need('worlds').backup(id, folder);
    shell.showItemInFolder(dest);
    return dest;
  },
  'worlds.import': async (id) => {
    const files = await pickFiles({ filters: [{ name: 'Mundo (.zip)', extensions: ['zip'] }] });
    if (!files.length) return null;
    return need('worlds').importZip(id, files[0]);
  },
  // restore points of a world (prism/worldpoints.js)
  'worlds.points': async (id, folder) => need('worldpoints').list(id, folder),
  // the space the points of a world take up together
  'worlds.pointsSize': async (id, folder) => need('worldpoints').used(id, folder),
  'worlds.pointCounts': async (id) => need('worldpoints').counts(id),
  'worlds.savePoint': async (id, folder, name) => need('worldpoints').save(id, folder, { kind: 'mine', name: cleanText(name, 60) }),
  'worlds.restorePoint': async (id, folder, pointId) => {
    closed(id);
    return need('worldpoints').restore(id, folder, pointId, trash);
  },
  'worlds.openPoint': async (id, folder, pointId, label) => need('worldpoints').openAsCopy(id, folder, pointId, cleanText(label, 40)),
  'worlds.renamePoint': async (id, folder, pointId, name) => need('worldpoints').rename(id, folder, pointId, cleanText(name, 60)),
  'worlds.removePoint': async (id, folder, pointId, opts) => need('worldpoints').remove(id, folder, pointId, trash, { forever: Boolean(opts && opts.forever === true) }),
  'servers.list': async (id) => need('worlds').listServers(id),
  // the server directory (Modrinth) and pings from this computer
  'servers.discover': async (opts) => serverDirectory.search(opts || {}),
  'servers.ping': async (address) => pingServer(address),
  'servers.link': async (id, projectId) => {
    await need('instances').setSettings(id, { HaviHubServer: projectId || undefined });
    emit('instances:changed', {});
  },
  'servers.add': async (id, s) => need('worlds').addServer(id, { name: s && s.name, ip: s && (s.ip || s.address) }),
  'servers.edit': async (id, index, s, was) => need('worlds').editServer(id, index, s, was),
  'servers.remove': async (id, index, was) => need('worlds').removeServer(id, index, was),
};

module.exports = handlers;
