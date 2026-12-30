// Opening a folder (or a picture) with the system's own program, and saying so
// when it can't: with where it is, so the person can go there by hand.
const fs = require('node:fs');
const path = require('node:path');
const { UserError } = require('../../shared/usertext');

// Linux: whatever happens there, Electron answers that it went well, also when
// the program it needs is not installed
function hasXdgOpen(env = process.env) {
  return String(env.PATH || '').split(':').some((d) => {
    try {
      fs.accessSync(path.join(d, 'xdg-open'), fs.constants.X_OK);
      return Boolean(d);
    } catch {
      return false;
    }
  });
}

async function openWith(shell, file, { platform = process.platform, env } = {}) {
  if (platform === 'linux' && !hasXdgOpen(env)) throw new UserError('Falta el programa xdg-open (paquete xdg-utils) para abrir carpetas. Está en {path}', { path: file });
  const error = await shell.openPath(file);
  if (error) {
    console.error('open', file, error);
    throw new UserError('No se pudo abrir. Está en {path}', { path: file });
  }
  return '';
}

module.exports = { openWith, hasXdgOpen };
