// The page calls the API with one IPC channel: window.havihub.call(method,
// ...args) in preload.js. Errors go back as { ok: false, error } with what the
// interface needs to translate them (shared/usertext.js).
const { ipcMain } = require('electron');
const env = require('./env');

function fromOwnPage(event) {
  const frame = event && event.senderFrame;
  if (!frame || frame.parent) return false;
  try {
    const u = new URL(frame.url);
    return u.protocol === 'havihub:' && u.host === 'app';
  } catch {
    return false;
  }
}

function registerIpc(api) {
  ipcMain.handle('api', async (event, method, args) => {
    // only Havi Hub's own page, in its main frame, may call: never a web page
    // or a frame inside it
    if (!fromOwnPage(event)) return { ok: false, error: { message: 'Llamada no permitida', code: 'NOT_ALLOWED' } };
    if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(api, method) || typeof api[method] !== 'function') {
      return { ok: false, error: { message: `Método desconocido: ${String(method).slice(0, 80)}`, code: 'NO_METHOD' } };
    }
    if (args != null && !Array.isArray(args)) return { ok: false, error: { message: 'Llamada no permitida', code: 'NOT_ALLOWED' } };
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

module.exports = { registerIpc, fromOwnPage };
