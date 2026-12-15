// What the content of a profile can do (mods, resource packs, shaders, data
// packs), the same in both layouts: the CurseForge-style tab
// (pages/instance/ContentTab.jsx, one kind at a time) and the Modrinth-style
// one (modrinth/MrContent.jsx, every kind together). Each item says its kind
// (item.kind) and, for a data pack, its world (item.world); where it doesn't,
// the `kind` and `world` given stand for it.
import { call } from './api.js';
import { t } from './i18n.js';
import { checkModPerms } from './sandboxPerms.js';

// what Modrinth / CurseForge add about an item (content.enrich): author, icon, categories, env
export const extraOf = (extra, i) => (i && i.meta ? extra[`${i.meta.provider}:${i.meta.projectId}`] || null : null);
export const iconOf = (extra, i) => i.icon || (extraOf(extra, i) || {}).icon || null;
export const authorOf = (extra, i) => i.authors[0] || (extraOf(extra, i) || {}).author || '';

const kindOf = (i, kind) => i.kind || kind;
const worldOf = (i, world) => (i.world !== undefined ? i.world : world) || '';
export const optsOf = (kind, world) => (kind === 'datapacks' && world ? { world } : {});

// the items by kind and world, each group with its options for the API
function groups(list, { kind, world } = {}) {
  const out = new Map();
  for (const i of list) {
    const k = kindOf(i, kind);
    const w = k === 'datapacks' ? worldOf(i, world) : '';
    const key = `${k}|${w}`;
    if (!out.has(key)) out.set(key, { kind: k, opts: optsOf(k, w), items: [] });
    out.get(key).items.push(i);
  }
  return [...out.values()];
}

// Turns them on or off; an error is shown, the others still change
export async function setEnabled(app, instance, list, enabled, scope = {}) {
  for (const g of groups(list, scope)) {
    await Promise.all(g.items.map((i) => call('content.setEnabled', instance.id, g.kind, i.fileName, enabled, g.opts).catch((e) => app.showError(e))));
  }
}

// To the trash, once the person confirms; false when they didn't
export async function removeItems(app, instance, list, scope = {}) {
  if (!list.length) return false;
  const ok = await app.confirm({
    title: list.length === 1 ? t('Eliminar {name}', { name: list[0].name }) : t('Eliminar {n} elementos', { n: list.length }),
    message: t('Se moverán a la papelera.'),
    confirmLabel: t('Eliminar'),
    danger: true,
  });
  if (!ok) return false;
  for (const g of groups(list, scope)) {
    try {
      await call(
        'content.remove',
        instance.id,
        g.kind,
        g.items.map((i) => i.fileName),
        g.opts,
      );
    } catch (e) {
      app.showError(e);
    }
  }
  return true;
}

// A locked file stays on its version: update checks and "Actualizar todo"
// skip it. (A folder, a resource pack not zipped, has no version to keep.)
// Returns the items it was done for.
export async function lockItems(app, instance, list, locked, scope = {}) {
  const files = list.filter((i) => !i.isDir);
  if (!files.length) return [];
  let failed = false;
  for (const g of groups(files, scope)) {
    try {
      await call(
        'content.setLocked',
        instance.id,
        g.kind,
        g.items.map((i) => i.fileName),
        locked,
        g.opts,
      );
    } catch (e) {
      failed = true;
      app.showError(e);
    }
  }
  if (!failed) {
    const one = files.length === 1;
    app.toast(locked ? (one ? t('{name} queda en esta versión: no se actualizará.', { name: files[0].name }) : t('{n} elementos quedan en su versión.', { n: files.length })) : t('Se volverá a buscar actualizaciones para {name}.', { name: one ? files[0].name : t('{n} elementos', { n: files.length }) }), { type: 'success' });
  }
  return files;
}

// Its page on Modrinth / CurseForge (a file added by hand is looked up by
// its hash first); onLooking(true/false) while that is under way
export async function openProject(app, instance, i, { kind, world, onLooking } = {}) {
  const k = kindOf(i, kind);
  const w = worldOf(i, world);
  let target = i.meta && i.meta.projectId ? { source: i.meta.provider, projectId: i.meta.projectId } : null;
  if (!target) {
    if (onLooking) onLooking(true);
    target = await call('content.projectOf', instance.id, k, i.fileName, optsOf(k, w)).catch(() => null);
    if (onLooking) onLooking(false);
  }
  if (!target) {
    app.toast(t('{name} no está en CurseForge ni en Modrinth (se agregó a mano), así que no tiene página.', { name: i.name }), { type: 'info' });
    return;
  }
  app.navigate({ page: 'project', source: target.source, id: target.projectId, instanceId: instance.id, world: w || undefined });
}

// Files into the profile (paths: dropped on it; none: the person picks them)
export async function addFiles(app, instance, kind, { world, paths } = {}) {
  try {
    const added = await call('content.addFiles', instance.id, kind, { ...optsOf(kind, world), ...(paths ? { paths } : {}) });
    if (added && added.length) app.toast(t('Agregado: {list}', { list: added.join(', ') }), { type: 'success' });
    // a new mod may ask for permissions in the sandbox (microphone…)
    if (added && added.length && kind === 'mods') await checkModPerms(app, instance.id);
    return added || [];
  } catch (e) {
    app.showError(e);
    return [];
  }
}

// The updates known (cached) for these kinds, keyed by key(kind, fileName)
export async function cachedUpdates(instance, kinds, { world, key = (k, f) => `${k}|${f}` } = {}) {
  const out = {};
  for (const k of kinds) {
    const r = await call('content.cachedUpdates', instance.id, k, optsOf(k, world)).catch(() => null);
    for (const [f, u] of Object.entries((r && r.updates) || {})) out[key(k, f)] = u;
  }
  return out;
}
