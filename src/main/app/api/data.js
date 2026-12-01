// API: where Havi Hub's profiles live and what runs them — profiles shared
// with Prism Launcher, the engine, imports from other launchers and the
// engine's own settings (prismlauncher.cfg).
const { shell } = require('electron');
const { findJavas } = require('../../java');
const { cleanEnv } = require('../../../shared/envvars');
const { UserError } = require('../../../shared/usertext');
const state = require('../state');
const { initPrism, need, refreshPrismCfgCache, setupWatchers } = require('../services');
const { emit } = require('../events');

const handlers = {
  // ---- profiles shared with Prism Launcher ----
  'share.status': async () => state.sharing.status(),
  'share.preview': async (dir) => {
    const p = await state.sharing.preview(dir);
    state.extraRoots.add(state.sharing.ownDirs().iconsDir);
    state.extraRoots.add(p.iconsDir);
    await refreshPrismCfgCache();
    return p;
  },
  'share.enable': async (opts) => {
    const r = await state.sharing.enable(opts);
    await initPrism();
    emit('instances:changed', {});
    emit('config:changed', state.config.get());
    return r;
  },
  'share.disable': async () => {
    const r = await state.sharing.disable();
    await initPrism();
    emit('instances:changed', {});
    emit('config:changed', state.config.get());
    return r;
  },

  // ---- engine (Prism Launcher, updated automatically) ----
  'engine.status': async () => state.engine.status(),
  'engine.check': async () => state.engine.check({ force: true }),

  // ---- import from Prism Launcher ----
  'import.detect': async () => need('importer').detect(),
  'import.list': async (dir) => {
    const r = await need('importer').list(dir);
    await refreshPrismCfgCache();
    return r;
  },
  'import.sizes': async (dir, ids) => need('importer').sizes(dir, ids),
  'import.run': async (opts) => {
    const r = await need('importer').run(opts);
    await state.config.update({ importPromptDone: true });
    await setupWatchers();
    emit('instances:changed', {});
    return r;
  },
  // CurseForge, Modrinth and Prism Launcher in one dialog
  'import.detectAll': async () => need('importer').detectAll(),
  'import.listFrom': async (source, dir) => {
    const r = await need('importer').listFrom(source, dir);
    await refreshPrismCfgCache();
    return r;
  },
  'import.sizesFrom': async (source, dir, ids) => need('importer').sizesFrom(source, dir, ids),
  'import.runFrom': async (opts) => {
    const r = await need('importer').runFrom(opts);
    await state.config.update({ importPromptDone: true });
    await setupWatchers();
    emit('config:changed', state.config.get());
    return r;
  },
  // ---- prism settings ----
  'prism.getSettings': async () => {
    if (!state.ctx) return {};
    return (await state.ctx.loadCfg()).toObject();
  },
  'prism.setSettings': async (patch) => {
    if (!state.ctx) throw Object.assign(new UserError('Prism no configurado'), { code: 'NO_PRISM' });
    const cfg = await state.ctx.loadCfg();
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) cfg.remove(k);
      else cfg.set(k, k === 'Env' ? cleanEnv(v) : v); // environment variables: always a clean JSON object
    }
    await cfg.save();
    await refreshPrismCfgCache();
    return cfg.toObject();
  },
  'prism.findJava': async () => {
    const javaDir = state.ctx ? (await state.ctx.dirs()).javaDir : null;
    return findJavas(javaDir);
  },
  'prism.openDataDir': async () => state.ctx && shell.openPath(state.ctx.dataDir),
};

module.exports = handlers;
