// Updating mods, packs and shaders, from the "Actualizar proyectos" window
// or straight away (lib/updateProjects.js)
import { call } from './api.js';

// Installs each entry's new version (or the one picked in targets), one by one
export async function runUpdates({ instance, kind, world, entries, targets = {}, backup, onProgress = () => {} }) {
  const out = { installed: [], skipped: [], blocked: [], failed: [] };
  // a point in the profile's history to come back to (a world's data packs aren't in it)
  if (!world && entries.length) await call('history.beforeUpdate', instance.id).catch(() => {});
  if (backup) {
    onProgress({ done: -1, total: entries.length, name: '' });
    await call('worlds.backupAll', instance.id);
  }
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    onProgress({ done: i, total: entries.length, name: e.item.name });
    const target = targets[e.item.fileName] || e.upd;
    try {
      const r = await call('content.update', instance.id, kind, e.item.fileName, { source: target.source, projectId: target.projectId, versionId: target.versionId, versionNumber: target.versionNumber }, world ? { world } : {});
      for (const k of Object.keys(out)) out[k].push(...(r[k] || []));
    } catch (err) {
      if (err && err.code === 'CANCELLED') break;
      out.failed.push({ title: e.item.name, reason: err.message });
    }
  }
  return out;
}
