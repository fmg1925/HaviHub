// The page calls the API with one IPC channel: window.havihub.call(method,
// ...args) in preload.js. Errors go back as { ok: false, error } with what the
// interface needs to translate them (shared/usertext.js).
const { ipcMain } = require('electron');
const env = require('./env');

function registerIpc(api) {
  ipcMain.handle('api', async (event, method, args) => {
    const fn = api[method];
    if (!fn) return { ok: false, error: { message: `Método desconocido: ${method}`, code: 'NO_METHOD' } };
    // HAVIHUB_TRACE=1: when each call from the page started (ms since the app started) and how long it took
    const t0 = process.env.HAVIHUB_TRACE ? process.uptime() * 1000 : 0;
    try {
      const value = await fn(...(args || []));
      if (t0) console.error(`[trace] ${Math.round(t0)} +${Math.round(process.uptime() * 1000 - t0)} ${method}`);
      return { ok: true, value };
    } catch (e) {
      if (env.isDev) console.error(method, e);
      // i18n: the template and values the interface translates (shared/usertext.js)
      return { ok: false, error: { message: String((e && e.message) || e), code: (e && e.code) || 'ERROR', data: e && e.data, i18n: e && e.i18n } };
    }
  });
}

module.exports = { registerIpc };
