// Everything the page can ask the main process for, by name: 'area.method'
// (see ipc.js). Each area lives in its own file of this folder.
const app = require('./app');
const data = require('./data');
const instances = require('./instances');
const content = require('./content');
const worlds = require('./worlds');
const logs = require('./logs');
const accounts = require('./accounts');
const platforms = require('./platforms');
const home = require('./home');
const bench = require('./bench');
const safety = require('./safety');
const terminal = require('./terminal');
const extras = require('./extras');

const api = Object.assign({}, app, data, instances, content, worlds, logs, accounts, platforms, home, bench, safety, terminal, extras);

module.exports = { api };
