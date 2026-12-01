// The game's own files on this computer, for the interface: Minecraft's
// textures (mcassets.js) and its sounds for the seasonal effects (mcsounds.js).
// Both are made the first time they are asked for.
const { app } = require('electron');
const path = require('node:path');
const { McAssets } = require('../mcassets');
const { McSounds } = require('../mcsounds');
const state = require('./state');
const { defaultDataDir } = require('./system');
const events = require('./events');

let mcAssets = null;
let mcSounds = null;

function getMcAssets() {
  if (!mcAssets) {
    mcAssets = new McAssets({
      dataDir: () => (state.ctx && state.ctx.dataDir) || state.config.get().dataDir || defaultDataDir(),
      cacheDir: path.join(app.getPath('userData'), 'cache', 'mc'),
      http: require('../util/http'),
      emit: events.emit,
      allowDownload: !process.env.HAVIHUB_MOCK_NET || Boolean(process.env.HAVIHUB_MC_FETCH),
    });
  }
  return mcAssets;
}

// the textures, only if something already asked for them (null otherwise)
function currentMcAssets() {
  return mcAssets;
}

// a sound of the game (fireworks, the scare), or null if it is not on this computer
function gameSound(name) {
  if (!mcSounds) mcSounds = new McSounds(() => [state.ctx && state.ctx.dataDir, state.config.get().legacyPrismDir]);
  return mcSounds.get(name);
}

Object.assign(module.exports, { getMcAssets, currentMcAssets, gameSound });
