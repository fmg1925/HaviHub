// Deleting something: to the trash, and when that can't be done (there is none
// there, or no room in it) nothing is deleted until the person says it can go
// for good.
import { t } from './i18n.js';

export const askForever = (app) =>
  app.confirm({
    title: t('No se pudo mover a la papelera'),
    message: t('¿Borrar para siempre? No se podrá recuperar.'),
    confirmLabel: t('Eliminar para siempre'),
    danger: true,
  });

// remove(opts): the call, with opts at the end. Gives back { value } (what
// it answered), or null when the person kept it; any other error is thrown.
export async function toTrash(app, remove) {
  try {
    return { value: await remove({}) };
  } catch (e) {
    if (e.code !== 'NO_TRASH') throw e;
  }
  if (!(await askForever(app))) return null;
  return { value: await remove({ forever: true }) };
}
