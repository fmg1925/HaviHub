// What "Actualizar" and "Actualizar todo" do: open the "Actualizar proyectos"
// window (pick which, read the changes) or update straight away, as chosen the
// first time and in Ajustes → Addons → Descargas (config.reviewUpdates; null:
// not asked yet).
import { t } from './i18n.js';
import { runUpdates } from './updates.js';
import UpdateProjectsDialog from '../dialogs/UpdateProjectsDialog.jsx';
import UpdateReviewDialog from '../dialogs/UpdateReviewDialog.jsx';

const running = new Set();

// Resolves to the result for showInstallResult, or null if nothing was
// updated (cancelled). onBusy(fileNames) marks the rows being updated
// straight away, and onBusy([]) when done.
export async function updateProjects(app, { instance, kind, world, entries, onBusy = () => {} }) {
  let review = app.config ? app.config.reviewUpdates : null;
  if (review !== true && review !== false) {
    const choice = await app.openDialog(UpdateReviewDialog, {});
    if (choice !== true && choice !== false) return null;
    review = choice;
    app.updateConfig({ reviewUpdates: choice });
  }
  if (review) return app.openDialog(UpdateProjectsDialog, { instance, kind, world, entries });

  const key = `${instance.id}|${kind}|${world || ''}`;
  if (running.has(key)) return null;
  running.add(key);
  const note = app.toast(entries.length === 1 ? t('Actualizando {name}…', { name: entries[0].item.name }) : t('Actualizando {n} proyectos…', { n: entries.length }), { type: 'info', duration: 30 * 60 * 1000 });
  onBusy(entries.map((e) => e.item.fileName));
  try {
    return await runUpdates({ instance, kind, world, entries, backup: Boolean(app.config && app.config.backupWorldsBeforeUpdate) });
  } catch (err) {
    app.showError(err);
    return null;
  } finally {
    app.dismissToast(note);
    running.delete(key);
    onBusy([]);
  }
}
