// API: Minecraft accounts (Microsoft sign-in through the engine, offline
// ones, capes) and the skin library.
const { fetchPlayerSkin } = require('../../prism/accounts');
const { readSkin } = require('../../prism/skins');
const { startLogin } = require('../../engine');
const { LIMITS, cleanText } = require('../../../shared/limits.js');
const state = require('../state');
const { watchEngineWindows } = require('../system');
const { need, prepareEngineData } = require('../services');
const { emit } = require('../events');
const { decodePng, toBuffer, trash } = require('../helpers');

const handlers = {
  // ---- accounts & skins ----
  'accounts.list': async () => (state.ctx ? need('accounts').list() : []),
  'accounts.setActive': async (pid) => {
    await need('accounts').setActive(pid);
    emit('accounts:changed', {});
  },
  'accounts.addOffline': async (name) => {
    const r = await need('accounts').addOffline(cleanText(name, LIMITS.offlineName));
    emit('accounts:changed', {});
    // its skin comes after: the account is there without waiting for it
    need('accounts')
      .loadOfflineSkin(r.id)
      .then((loaded) => loaded && emit('accounts:changed', {}))
      .catch(() => {});
    return r;
  },
  'accounts.remove': async (pid) => {
    await need('accounts').remove(pid);
    emit('accounts:changed', {});
  },
  'accounts.refresh': async (pid) => need('accounts').refreshProfile(pid),
  // a new Minecraft session without signing in again (prism/msarenew.js).
  // { ok } or { ok: false, kind }: 'signin' (Microsoft refused it: the page
  // then offers to sign in again) or 'network' (it can be tried again later)
  'accounts.renew': async (pid) => {
    const r = await need('accounts')
      .renew(String(pid || ''))
      .then(() => ({ ok: true }))
      .catch((e) => {
        console.warn('session renewal:', e.kind || '', e.message || e);
        return { ok: false, kind: e.kind || 'signin' };
      });
    emit('accounts:changed', {});
    return r;
  },
  // Microsoft sign-in through the engine (resolves when finished or cancelled)
  'accounts.addMicrosoft': async () => {
    if (state.login) state.login.cancel();
    if (state.services && state.services.launcher) state.services.launcher.uncoverAll();
    // (it can be cancelled while the engine is being downloaded too. Always
    // cleared: no session is renewed while there is one, services.js)
    let cancelled = false;
    const waiting = { cancel: () => (cancelled = true) };
    state.login = waiting;
    let exe;
    let dataFile;
    try {
      exe = await state.engine.ensure();
      dataFile = state.ctx.accountsFile();
    } finally {
      if (state.login === waiting) state.login = null;
    }
    if (cancelled) return { cancelled: true };
    const result = await new Promise((resolve) => {
      const login = startLogin({
        exe,
        dataFile,
        prepare: (dir) => prepareEngineData(dir),
        onSpawn: watchEngineWindows,
        onDone: (r) => {
          if (state.login === login) state.login = null;
          resolve(r);
        },
      });
      state.login = login;
    });
    if (result.added) {
      await need('accounts')
        .noteAdded(result.ids)
        .catch((e) => console.error('accounts', e.message));
      emit('accounts:changed', {});
    }
    return result;
  },
  'accounts.cancelLogin': async () => {
    if (state.login) state.login.cancel();
  },
  'accounts.setCape': async (pid, capeId) => need('accounts').setCape(pid, capeId),
  'skins.list': async () => (state.ctx ? need('skins').list() : []),
  'skins.add': async (bytes, opts) => {
    const name = await need('skins').add(toBuffer(bytes), opts);
    emit('skins:changed', {});
    return name;
  },
  'skins.update': async (name, patch) => {
    await need('skins').update(name, patch);
    emit('skins:changed', {});
  },
  // forever: the page asked again, after NO_TRASH (util/trash.js)
  'skins.remove': async (name, opts) => {
    await need('skins').remove(name, trash, { forever: Boolean(opts && opts.forever === true) });
    emit('skins:changed', {});
  },
  'skins.importPlayer': async (username) => {
    const s = await fetchPlayerSkin(username);
    const name = await need('skins').add(s.png, { name: s.name, model: s.model });
    emit('skins:changed', {});
    return name;
  },
  'skins.apply': async (pid, { name, png, model, capeId }) => {
    const buf = readSkin(png ? toBuffer(png) : await need('skins').read(name));
    await need('accounts').uploadSkin(pid, buf, model);
    let list;
    if (capeId !== undefined) list = await need('accounts').setCape(pid, capeId || null);
    list = list || (await need('accounts').list());
    // the library remembers which skin of Mojang's it became, so it is found again
    const acc = list.find((a) => a.id === pid);
    if (name) await need('skins').update(name, { model, capeId: capeId || '', ...(acc && acc.skin.url ? { url: acc.skin.url } : {}) }).catch(() => {});
    emit('accounts:changed', {});
    return list;
  },
  // Which library skin the account is wearing; with keep, a skin of the
  // account's that is not in the library yet (put on elsewhere) is saved into it.
  'skins.current': async (pid, { keep = false } = {}) => {
    const acc = (await need('accounts').list()).find((a) => a.id === pid);
    if (!acc || !acc.skin || !acc.skin.data) return null;
    const png = Buffer.from(String(acc.skin.data).replace(/^data:image\/png;base64,/, ''), 'base64');
    const found = await need('skins').findSame(png, decodePng, acc.skin.url);
    // (an offline account wears that of the player with its name: not one of theirs to keep)
    if (found || !keep || acc.type === 'Offline') return found;
    const added = await need('skins').add(png, { name: acc.name, model: acc.skin.variant === 'SLIM' ? 'SLIM' : 'CLASSIC', url: acc.skin.url || '' });
    emit('skins:changed', {});
    return added;
  },
};

module.exports = handlers;
