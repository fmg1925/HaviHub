// CurseForge's API key: the person's own (Ajustes → Addons), one they put in
// the engine's settings, or the one Havi Hub is built with. install() hands it
// to the CurseForge client and to the downloads from its file servers, and
// tells the client whether it may use the mirror when there is no key.
const crypto = require('node:crypto');
const http = require('../util/http');
const { setKeyProvider, setMirrorProvider } = require('../platforms/curseforge');
const { setModrinthFallback } = require('../platforms/blocked');
const { asBool } = require('../util/ini');
const { CF_BUILD_KEY } = require('../buildinfo');
const { UserError } = require('../../shared/usertext');
const state = require('./state');

// A short fingerprint of a CurseForge key: what config.json keeps of the key
// Havi Hub last wrote into the engine's settings (the key itself is not kept)
const keyMark = (key) => (key ? crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16) : '');

function curseforgeKey() {
  return (state.config && state.config.get().curseforgeApiKey) || state.prismCfgKey || CF_BUILD_KEY || '';
}
function curseforgeKeySource() {
  if (state.config && state.config.get().curseforgeApiKey) return 'app';
  if (state.prismCfgKey) return 'prism';
  return CF_BUILD_KEY ? 'builtin' : '';
}

// CurseForge's file servers (edge/mediafilez.forgecdn.net) want the API key with each download
// (required since July 16, 2026). It is sent to them only.
const isForgeCdn = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)forgecdn\.net$/i.test(u.hostname);
  } catch {
    return false;
  }
};

function install() {
  setKeyProvider(curseforgeKey);
  // with no key, CurseForge's data through the mirror, unless turned off in Ajustes → Addons
  setMirrorProvider(() => Boolean(state.config) && state.config.get().curseforgeMirror !== false);
  // Ajustes → Descargas (kept with the engine's settings): on unless turned off
  setModrinthFallback(async () => {
    const cfg = state.ctx ? await state.ctx.loadCfg().catch(() => null) : null;
    return !cfg || asBool(cfg.get('FallbackMRBlockedMods'), true);
  });
  http.setHostRules({
    headers: (url) => {
      const key = isForgeCdn(url) ? curseforgeKey() : '';
      return key ? { 'x-api-key': key } : null;
    },
    explain: (status, url) =>
      (status === 401 || status === 403) && isForgeCdn(url)
        ? Object.assign(new UserError('CurseForge no aceptó la descarga. Revisa tu API key en Ajustes → Addons.'), { code: 'CF_KEY' })
        : null,
  });
}

module.exports = { keyMark, curseforgeKey, curseforgeKeySource, install, CF_BUILD_KEY };
