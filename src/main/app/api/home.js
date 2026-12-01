// API: the Home page's extras — Havikun's channels (social.js) and the
// game's own pictures for the interface (mcassets.js).
const { socialFeed } = require('../../social');
const { getMcAssets } = require('../game-assets');
const { socialAutoload, openSocialSignIn } = require('../social-windows');

const handlers = {
  // Havikun's channels in the Modrinth layout's side column (social.js)
  'social.signIn': async (id) => openSocialSignIn(String(id)),
  'mc.textures': async (names) => getMcAssets().textures(names),
  // the game's pictures: at hand yet? (the welcome waits for them)
  'mc.status': async () => {
    const mc = getMcAssets();
    if (!mc.lastKey) await mc.recheck().catch(() => null);
    return mc.status();
  },
  // try the download of the game's files again now (after a failure, or with only a game from before 1.13)
  'mc.fetch': async () => {
    const mc = getMcAssets();
    const key = await mc.recheck().catch(() => null);
    if (!key || !mc.current) mc.fetchLatest({ force: true });
    return mc.status();
  },
  // `auto`: asked for without the person opening the channel (the panel showing
  // up, the check for a live stream). While the automatic loading is off (or not
  // answered yet), those get only what is already on disk and nothing connects.
  'social.feed': async (id, opts) => socialFeed(String(id), { force: Boolean(opts && opts.force), cachedOnly: Boolean(opts && opts.auto) && !socialAutoload() }),
};

module.exports = handlers;
