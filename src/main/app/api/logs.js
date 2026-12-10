// API: a profile's logs (read, follow live, zip, upload) and screenshots.
const { shell } = require('electron');
const { need } = require('../services');
const { trash } = require('../helpers');

const handlers = {
  // ---- logs & screenshots ----
  'logs.list': async (id) => need('logs').list(id),
  'logs.read': async (id, rel) => need('logs').read(id, rel),
  'logs.watch': async (id, rel) => need('logs').watch(id, rel),
  'logs.unwatch': async (id) => need('logs').unwatch(id),
  'logs.zip': async (id) => {
    const dest = await need('logs').createZip(id);
    shell.showItemInFolder(dest);
    return dest;
  },
  'logs.upload': async (text) => need('logs').upload(text),
  'screenshots.list': async (id) => need('screenshots').list(id),
  'screenshots.all': async () => need('screenshots').listAll(),
  'screenshots.remove': async (id, name) => need('screenshots').remove(id, name, trash),
};

module.exports = handlers;
