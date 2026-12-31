// API: what the terminal (src/cli) needs to know of the settings and the
// accounts, and no more than that.
const state = require('../state');
const env = require('../env');
const { need } = require('../services');
const { settingsOf } = require('../../sandbox');

const handlers = {
  'terminal.info': async () => {
    const sb = settingsOf(state.config.get());
    // (encrypted accounts that can't be opened now are as good as none)
    const accounts = await need('accounts')
      .list()
      .catch(() => []);
    const account = accounts.find((a) => a.active) || accounts[0];
    const launcher = need('launcher');
    const { starting, running } = launcher;
    const preparing = [...starting, ...[...running].filter(([, r]) => r.preparing).map(([id]) => id)];
    return { version: env.APP_VERSION, language: state.config.get().language || '', account: account ? account.name : '', sandbox: { on: sb.enabled, off: sb.off }, preparing, closing: await launcher.quitting() };
  },
};

module.exports = handlers;
