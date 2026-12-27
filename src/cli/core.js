// Havi Hub's core in the terminal: the services and the API of the window
// (src/main/app), started in the order of src/main/main.js without what only
// a window needs. Only the owner of the data starts it (session.js).
const path = require('node:path');
const { app } = require('electron');
const { AppConfig } = require('../main/appconfig');
const applog = require('../main/applog');
const env = require('../main/app/env');
const state = require('../main/app/state');
const events = require('../main/app/events');
const curseforgeKey = require('../main/app/curseforge-key');
const { initPrism, sealAccounts } = require('../main/app/services');
const { unreadableText, recoveredText } = require('../main/app/settings-notice');
const { api } = require('../main/app/api');
const { languageNow } = require('./place');

const ENGINE_CHECK = 30 * 1000; // a new version of the engine is looked for after this long open

const LOOK = 2000; // on leaving, how often a game that got stuck is looked for

async function startCore() {
  // what the core says goes to its log only: the screen is the person's
  for (const k of ['log', 'info', 'warn', 'error']) console[k] = () => {};
  env.start();
  env.settleFolders();
  curseforgeKey.install();
  const config = new AppConfig(app.getPath('userData'));
  const es = languageNow() === 'es';
  try {
    await config.load();
  } catch (e) {
    const { title, detail } = unreadableText(es, config.file, e);
    throw Object.assign(new Error(`${title}\n${detail}`), { code: 'SETTINGS' });
  }
  applog.install(path.join(app.getPath('userData'), 'logs'), { version: `${env.APP_VERSION}${env.BUILD_COMMIT ? ` (${env.BUILD_COMMIT})` : ''} cli` });
  for (const m of env.xdg.moved) applog.write('INFO', [`[folders] ${m.from} -> ${m.to}`]);
  state.windowless = true;
  state.config = config;
  if (process.env.HAVIHUB_PRISM_DIR) await config.update({ dataDir: process.env.HAVIHUB_PRISM_DIR });
  if (process.env.HAVIHUB_TEST_CF_KEY) await config.update({ curseforgeApiKey: process.env.HAVIHUB_TEST_CF_KEY });
  await initPrism().catch((e) => console.error('initPrism', e));
  require('../main/app/firewall')
    .start()
    .catch((e) => console.error('firewall', e.message));
  if (state.engine) setTimeout(() => state.engine.check(), ENGINE_CHECK).unref();

  const opening = () => {
    const { launcher } = state.services || {};
    return Boolean(launcher && (launcher.starting.size || [...launcher.running.values()].some((r) => r.preparing)));
  };
  // A game the player quit that hasn't ended yet. Nobody would look after it
  // once this terminal is gone, so one that got stuck is closed first
  // (prism/hunggames.js), as the window does while it is open
  let since = 0;
  let looking = null;
  let looked = 0;
  const closing = async () => {
    const { launcher } = state.services || {};
    if (!launcher || !(await launcher.quitting()).length) return false;
    since = since || Date.now();
    if (Date.now() - since >= launcher.closing.limit) return false;
    if (!looking && Date.now() - looked > LOOK) {
      looked = Date.now();
      looking = Promise.resolve(launcher.closeHung())
        .catch((e) => console.error('hung games', e.message))
        .finally(() => (looking = null));
    }
    await new Promise((r) => setTimeout(r, launcher.closing.every));
    return true;
  };
  const recovered = config.recovered ? recoveredText(es, config.recovered) : null;
  return {
    notice: recovered ? `${recovered.title}\n${recovered.detail}` : '',
    call: async (method, ...args) => {
      if (!Object.hasOwn(api, method)) throw Object.assign(new Error(`Método desconocido: ${method}`), { code: 'NO_METHOD' });
      return api[method](...args);
    },
    subscribe: events.subscribe,
    // something that must not be cut half way: a download or an install, a
    // game that is not open yet (once it is, it goes on by itself), or what is
    // kept of one that has just ended
    busy: () => {
      const { tasks } = state.services || {};
      return Boolean(tasks && tasks.running().length) || opening() || events.unfinished();
    },
    // of that, what is waited for also on leaving: a game another terminal is
    // opening (this one's own has been given up by then), 'game', or 'closing'
    unfinished: async () => (opening() ? 'others' : events.unfinished() ? 'game' : (await closing()) ? 'closing' : ''),
    stop: async () => {
      await events.settled();
      await sealAccounts();
      await Promise.resolve(config.last).catch(() => {});
    },
  };
}

module.exports = { startCore };
