// What the person reads when a file can't be read, written or moved, instead
// of the system's own words: { code: 'IN_USE' | 'NO_ROOM' | 'NO_PERMISSION' }
const path = require('node:path');
const { UserError } = require('../../shared/usertext');

const DENIED = ['EBUSY', 'EPERM', 'EACCES', 'EROFS'];

function fileError(e, file, { reading = false } = {}) {
  if (!e || e instanceof UserError || !e.code) return e;
  const name = path.basename(file);
  if (e.code === 'ENOSPC' || e.code === 'EDQUOT') return new UserError('No queda espacio en el disco para {name}.', { name }, { code: 'NO_ROOM' });
  if (!DENIED.includes(e.code)) return e;
  if (reading) return new UserError('No tienes permiso para leer {name}.', { name }, { code: 'NO_PERMISSION' });
  // Windows: a file the game has open can't be moved, replaced or deleted
  if (process.platform === 'win32') return new UserError('{name} está en uso: cierra el juego y prueba otra vez.', { name }, { code: 'IN_USE' });
  return new UserError('No tienes permiso para cambiar {name}.', { name }, { code: 'NO_PERMISSION' });
}

module.exports = { fileError };
