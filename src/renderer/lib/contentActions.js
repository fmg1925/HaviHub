// What the content of a profile can do (mods, resource packs, shaders, data
// packs), the same in both layouts: the CurseForge-style tab
// (pages/instance/ContentTab.jsx, one kind at a time) and the Modrinth-style
// one (modrinth/MrContent.jsx, every kind together). Each item says its kind
// (item.kind) and, for a data pack, its world (item.world); where it doesn't,
// the `kind` and `world` given stand for it.
import { call } from './api.js';
import { t } from './i18n.js';
import { checkModPerms } from './sandboxPerms.js';
import { toTrash, askForever } from './trash.js';
import { namesList } from '../components/DepTag.jsx';

// what Modrinth / CurseForge add about an item (content.enrich): author, icon, categories, env
export const extraOf = (extra, i) => (i && i.meta ? extra[`${i.meta.provider}:${i.meta.projectId}`] || null : null);

// An installed file as the project it comes from (for favorites), or null when it came from no site
const PROJECT_TYPE = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader', datapacks: 'datapack' };
export function asProject(i, kind, extra = {}) {
  if (!i || !i.meta || !i.meta.projectId || !['curseforge', 'modrinth'].includes(i.meta.provider)) return null;
  const x = extraOf(extra, i) || {};
  return { source: i.meta.provider, id: String(i.meta.projectId), title: i.name, icon: x.icon || i.icon || '', author: (x.authors || i.authors || [])[0] || '', description: i.description || '', type: PROJECT_TYPE[i.kind || kind] || 'mod' };
}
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

// Resource packs and shaders can be in every profile at once (one copy on
// disk: prism/sharedpacks.js)
export const SHAREABLE = ['resourcepacks', 'shaderpacks'];

// "Poner en todos los perfiles". Returns true when done.
export async function shareEverywhere(app, instance, item, scope = {}) {
  const kind = kindOf(item, scope.kind);
  const total = await call('content.sharedCount').catch(() => 0);
  const others = Math.max(0, total - 1);
  const ok = await app.confirm({
    title: t('Poner {name} en todos los perfiles', { name: item.name }),
    message: others
      ? others === 1
        ? t('Se agrega a tu otro perfil y a los nuevos, sin ocupar más espacio.')
        : t('Se agrega a tus otros {n} perfiles y a los nuevos, sin ocupar más espacio.', { n: others })
      : t('También lo tendrán los perfiles nuevos, sin ocupar más espacio.'),
    confirmLabel: t('Poner en todos'),
  });
  if (!ok) return false;
  try {
    const r = await call('content.shareAll', instance.id, kind, item.fileName);
    app.toast(r.placed ? (r.placed === 1 ? t('Listo: {name} está en 1 perfil más.', { name: item.name }) : t('Listo: {name} está en {n} perfiles más.', { name: item.name, n: r.placed })) : t('Listo: tus perfiles nuevos también lo tendrán.'), { type: 'success' });
    return true;
  } catch (e) {
    app.showError(e);
    return false;
  }
}

// "Dejar solo en este perfil": out of the others, to the trash
export async function shareOnlyHere(app, instance, item) {
  if (!item.shared) return false;
  const ok = await app.confirm({
    title: t('Dejar {name} solo en este perfil', { name: item.name }),
    message: t('Aquí se queda. En los otros perfiles va a la papelera.'),
    confirmLabel: t('Dejar solo aquí'),
  });
  if (!ok) return false;
  try {
    const done = await toTrash(app, (opts) => call('content.unshareAll', instance.id, item.shared.id, opts));
    if (!done) return true; // (some may be out already)
    const r = done.value;
    app.toast(r.removed ? (r.removed === 1 ? t('Se quitó de 1 perfil.') : t('Se quitó de {n} perfiles.', { n: r.removed })) : t('Listo: ahora está solo en este perfil.'), { type: 'success' });
    return true;
  } catch (e) {
    app.showError(e);
    return false;
  }
}

// Turns them on or off; an error is shown, the others still change
export async function setEnabled(app, instance, list, enabled, scope = {}) {
  for (const g of groups(list, scope)) {
    await Promise.all(g.items.map((i) => call('content.setEnabled', instance.id, g.kind, i.fileName, enabled, g.opts).catch((e) => app.showError(e))));
  }
}

// Out of the profile: to the trash, or for good if it doesn't take them and
// the person says so. Gives back the mods nothing needs after it.
async function removeFiles(app, instance, kind, files, opts) {
  const r = await call('content.remove', instance.id, kind, files, opts);
  const orphans = (r && r.orphans) || [];
  if (r && r.noTrash && r.noTrash.length && (await askForever(app))) {
    const again = await call('content.remove', instance.id, kind, r.noTrash, { ...opts, forever: true });
    orphans.push(...((again && again.orphans) || []));
  }
  return orphans;
}

// To the trash, once the person confirms; false when they didn't. When a mod
// other mods need is in the list, the question says which; afterwards, the
// mods that came with the ones removed and that nothing needs anymore are
// offered to go too.
export async function removeItems(app, instance, list, scope = {}) {
  if (!list.length) return false;
  const going = new Set(list.map((i) => i.name));
  const needed = list.filter((i) => i.requiredBy && i.requiredBy.some((n) => !going.has(n)));
  const users = [...new Set(needed.flatMap((i) => i.requiredBy.filter((n) => !going.has(n))))];
  const ok = await app.confirm({
    title: list.length === 1 ? t('Eliminar {name}', { name: list[0].name }) : t('Eliminar {n} elementos', { n: list.length }),
    message: needed.length
      ? needed.length === 1
        ? t('Sin {name}, estos mods pueden no abrir: {list}. Se moverá a la papelera.', { name: needed[0].name, list: namesList(users) })
        : t('Sin estos, otros mods pueden no abrir: {list}. Se moverán a la papelera.', { list: namesList(users) })
      : t('Se moverán a la papelera.'),
    confirmLabel: needed.length ? t('Eliminar igual') : t('Eliminar'),
    danger: true,
  });
  if (!ok) return false;
  const orphans = [];
  for (const g of groups(list, scope)) {
    try {
      orphans.push(
        ...(await removeFiles(
          app,
          instance,
          g.kind,
          g.items.map((i) => i.fileName),
          g.opts,
        )),
      );
    } catch (e) {
      app.showError(e);
    }
  }
  if (orphans.length) {
    const more = await app.confirm({
      title: orphans.length === 1 ? t('¿Quitar también {name}?', { name: orphans[0].name }) : t('¿Quitar también {n} dependencias?', { n: orphans.length }),
      message:
        orphans.length === 1
          ? t('Ya ningún mod la necesita.')
          : t('Ya ningún mod las necesita: {list}', { list: namesList(orphans.map((o) => o.name)) }),
      confirmLabel: t('Quitar'),
      cancelLabel: t('Dejarlas'),
    });
    if (more) {
      await removeFiles(
        app,
        instance,
        'mods',
        orphans.map((o) => o.fileName),
        {},
      ).catch((e) => app.showError(e));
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
    app.toast(t('{name} se agregó a mano: no tiene página en CurseForge ni en Modrinth.', { name: i.name }), { type: 'info' });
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
