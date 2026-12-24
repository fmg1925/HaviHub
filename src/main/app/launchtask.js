// What the hidden engine downloads before a game opens (prism/launch.js
// watchHidden) shown with the other downloads: how much it has brought, and a
// way to stop it. Nothing for a start that has little to download.
const state = require('./state');
const { tr, UserError } = require('../../shared/usertext');

const FROM = 5 * 1024 * 1024; // settings and logs are written in every start
const tasks = new Map(); // instance id -> its task, or null while it is being made

async function onDownload(id, bytes) {
  if (bytes < FROM || !state.services || !state.services.tasks) return;
  if (!tasks.has(id)) {
    tasks.set(id, null);
    const inst = await state.services.instances.get(id).catch(() => null);
    if (!tasks.has(id)) return; // the game opened, or ended, meanwhile
    const task = state.services.tasks.create(tr('Preparando {name}', { name: (inst && inst.name) || id }), { kind: 'launch', instanceId: id });
    task.onCancel(() => state.services.launcher.stop(id));
    tasks.set(id, task);
  }
  const task = tasks.get(id);
  if (task && !task.cancelled()) task.set({ detail: tr('Descargando los archivos de Minecraft · {n} MB', { n: Math.round(bytes / 1048576) }) });
}

function onRunning(payload) {
  if (!payload || !tasks.has(payload.id) || (payload.running && payload.preparing !== false)) return;
  const task = tasks.get(payload.id);
  tasks.delete(payload.id);
  if (!task) return;
  if (payload.running) task.done(tr('Listo: el juego se abrió'));
  else if (payload.failed || payload.error) task.fail(new UserError('No se pudo iniciar el juego'));
  else task.fail(Object.assign(new Error('cancelled'), { code: 'CANCELLED' })); // the person stopped it
}

module.exports = { onDownload, onRunning };
