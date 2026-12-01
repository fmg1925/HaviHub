// API: a profile's worlds (backups, copies, imports) and its servers, plus
// the server directory and pings from this computer.
const { shell } = require('electron');
const serverDirectory = require('../../platforms/servers');
const { LIMITS, cleanText } = require('../../../shared/limits.js');
const { need } = require('../services');
const { emit } = require('../events');
const { pingServer } = require('../ping');
const { trash, pickFiles } = require('../helpers');

const handlers = {
  // ---- worlds & servers ----
  'worlds.list': async (id) => need('worlds').list(id),
  'worlds.remove': async (id, folder) => need('worlds').remove(id, folder, trash),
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
  'servers.list': async (id) => need('worlds').listServers(id),
  // the server directory (Modrinth) and pings from this computer
  'servers.discover': async (opts) => serverDirectory.search(opts || {}),
  'servers.ping': async (address) => pingServer(address),
  'servers.link': async (id, projectId) => {
    await need('instances').setSettings(id, { HaviHubServer: projectId || undefined });
    emit('instances:changed', {});
  },
  'servers.add': async (id, s) => need('worlds').addServer(id, { ...s, name: cleanText(s && s.name, LIMITS.serverName), ip: cleanText(s && (s.ip || s.address), LIMITS.serverAddress) || (s && s.ip) }),
  'servers.edit': async (id, index, s) => need('worlds').editServer(id, index, s),
  'servers.remove': async (id, index) => need('worlds').removeServer(id, index),
};

module.exports = handlers;
