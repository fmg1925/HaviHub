// What the content of a profile can do (mods, resource packs, shaders, data
// packs), the same in both layouts: the CurseForge-style tab
// (pages/instance/ContentTab.jsx, one kind at a time) and the Modrinth-style
// one (modrinth/MrContent.jsx, every kind together). Each item says its kind
// (item.kind) and, for a data pack, its world (item.world); where it doesn't,
// the `kind` and `world` given stand for it.
import { call } from './api.js';
import { t, tm } from './i18n.js';
import { checkModPerms } from './sandboxPerms.js';
import { toTrash, askForever } from './trash.js';
import { namesList } from '../components/DepTag.jsx';
import { compatText, loaderDisplayName } from './compatText.js';
import { offerPack, profileOptions } from './actions.js';
import PickWorldDialog from '../dialogs/PickWorldDialog.jsx';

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

// The updates known, also by the other name of each file (one turned off ends
// in .disabled): the same map with both, for the list until it is read again
export function bothNames(updates, list, key = (i, f) => f) {
  const out = { ...updates };
  for (const i of list) {
    const u = updates[key(i, i.fileName)];
    if (u) for (const f of [i.baseName, `${i.baseName}.disabled`]) out[key(i, f)] = u;
  }
  return out;
}

// Turns them on or off; an error is shown, the others still change
export async function setEnabled(app, instance, list, enabled, scope = {}) {
  for (const g of groups(list, scope)) {
    await Promise.all(g.items.map((i) => call('content.setEnabled', instance.id, g.kind, i.fileName, enabled, g.opts).catch((e) => app.showError(e))));
  }
}

// A link the game can't follow: the file it leads to, copied in its place.
// Where it leads is shown (a mod can leave a link to anything). True when done
export async function copyLinked(app, instance, item, { kind, world } = {}) {
  const ok = await app.confirm({
    title: t('¿Copiar {name} al perfil?', { name: item.name }),
    message: t('Ahora es un enlace a {to}, que el juego no puede leer. Se pone una copia del archivo en su lugar.', { to: item.to }),
    confirmLabel: t('Copiar'),
    icon: 'link',
  });
  if (!ok) return false;
  try {
    const k = kindOf(item, kind);
    await call('content.copyLinked', instance.id, k, item.fileName, item.to, optsOf(k, worldOf(item, world)));
    app.toast(t('Agregado: {list}', { list: item.baseName }), { type: 'success' });
    return true;
  } catch (e) {
    app.showError(e);
    return false;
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
      title: orphans.length === 1 ? t('¿Quitar también {name}?', { name: orphans[0].name }) : t('¿Quitar también {n} mods?', { n: orphans.length }),
      message:
        orphans.length === 1
          ? t('Ya ningún otro mod lo necesita.')
          : t('Ya ningún otro mod los necesita: {list}', { list: namesList(orphans.map((o) => o.name)) }),
      confirmLabel: t('Quitar'),
      cancelLabel: t('No quitar'),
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
    try {
      target = await call('content.projectOf', instance.id, k, i.fileName, optsOf(k, w));
    } catch (e) {
      app.showError(e); // (not "added by hand": nobody answered)
      return;
    } finally {
      if (onLooking) onLooking(false);
    }
  }
  if (!target) {
    app.toast(t('{name} se agregó a mano: no tiene página en CurseForge ni en Modrinth.', { name: i.name }), { type: 'info' });
    return;
  }
  app.navigate({ page: 'project', source: target.source, id: target.projectId, instanceId: instance.id, world: w || undefined });
}

// Files into the profile (paths: dropped on it; none: the person picks them).
// Each goes where its contents say (main: prism/content.js addFiles); kind and
// world are the list on screen, if there is one. What couldn't be added, or may
// not work, is said with the step that fixes it. Returns what was added.
const PLACE = { mods: () => t('Mods'), resourcepacks: () => t('Resource packs'), shaderpacks: () => t('Shaders'), datapacks: () => t('Data packs'), worlds: () => t('Mundos') };
export async function addFiles(app, instance, kind, { world, paths, inside } = {}) {
  let r;
  try {
    r = await call('content.addFiles', instance.id, kind, { ...optsOf(kind, world), ...(paths ? { paths } : {}), ...(inside ? { inside } : {}) });
  } catch (e) {
    app.showError(e);
    return [];
  }
  if (!r) return [];
  const { added, left, notes } = r;
  for (const k of [...new Set(added.map((a) => a.kind))]) {
    const list = namesList(added.filter((a) => a.kind === k).map((a) => a.name), 6);
    app.toast(k === kind ? t('Agregado: {list}', { list }) : t('Agregado en {place}: {list}', { place: PLACE[k](), list }), { type: 'success' });
  }
  const mods = added.some((a) => a.kind === 'mods');
  if (mods && app.running && app.running.has(instance.id)) app.toast(t('El juego está abierto: los mods nuevos se cargan la próxima vez que lo abras.'), { type: 'info' });
  sayNotes(app, instance, notes);
  // (one after another: each may ask something)
  const more = await askAbout(app, instance, left, { kind, world });
  // a new mod may ask for permissions in the sandbox (microphone…)
  if (mods) await checkModPerms(app, instance.id);
  return [...added, ...more];
}

function sayNotes(app, instance, notes) {
  const change = (fn) => () => fn().then(app.bumpContent, app.showError);
  for (const n of notes.slice(0, 4)) {
    if (n.code === 'loader') {
      app.toast(t('{name} es para {a} y este perfil usa {b}: el juego no lo cargará.', { name: n.name, a: loaderDisplayName(n.loaders[0]), b: n.mine }), {
        type: 'warning',
        action: { label: t('Quitar'), onClick: change(() => removeFiles(app, instance, 'mods', [n.name], {})) },
      });
    } else if (n.code === 'twice') {
      app.toast(t('{name} ya estaba, en {file}. Con dos copias el juego puede no abrir.', { name: n.name, file: n.other }), {
        type: 'warning',
        action: { label: t('Desactivar la anterior'), onClick: change(() => call('content.setEnabled', instance.id, 'mods', n.other, false)) },
      });
    } else app.toast(t('Puede que el juego no reconozca {name}: le faltan archivos.', { name: n.name }), { type: 'warning' });
  }
}

async function askAbout(app, instance, left, scope) {
  const of = (code) => left.filter((l) => l.code === code);
  const added = [];
  const again = async (list, opts = {}) => added.push(...(await addFiles(app, instance, scope.kind, { world: scope.world, paths: list.map((l) => l.path), ...opts })));
  const rest = left.filter((l) => !['vanilla', 'jars', 'pack', 'datapack'].includes(l.code));
  if (rest.length > 3) app.toast(t('No se agregaron {n} archivos: {list}', { n: rest.length, list: namesList(rest.map((l) => l.name)) }), { type: 'error' });
  else for (const l of rest) app.toast(tm(l.message, l.i18n), { type: 'error' });

  const bare = of('vanilla');
  if (bare.length) {
    app.toast(compatText({ code: 'vanilla', type: bare.every((l) => l.kind === 'shaderpacks') ? 'shader' : 'mod' }), {
      type: 'warning',
      // with a loader chosen, they go in
      action: { label: t('Elegir cargador'), onClick: async () => (await profileOptions(app, instance, 'version')) && again(bare).then(app.bumpContent) },
    });
  }
  const full = of('jars');
  if (full.length) {
    const n = full.reduce((sum, l) => sum + l.count, 0);
    const ok = await app.confirm({
      title: n === 1 ? t('¿Agregar el mod que trae {name}?', { name: full[0].name }) : t('¿Agregar los {n} mods que trae {name}?', { n, name: namesList(full.map((l) => l.name), 2) }),
      message: t('El juego no lee los mods dentro de un .zip o una carpeta. Se sacan y se agregan uno por uno.'),
      confirmLabel: t('Agregar'),
      icon: 'puzzle',
    });
    if (ok) await again(full, { inside: full.map((l) => l.path) });
  }
  const data = of('datapack');
  if (data.length) {
    const names = namesList(data.map((l) => l.name));
    const worlds = await call('worlds.list', instance.id).catch(() => []);
    if (!worlds.length) app.toast(t('Un data pack va dentro de un mundo: crea uno en el juego y vuelve a agregar {name}.', { name: names }), { type: 'warning' });
    else {
      const world = await app.openDialog(PickWorldDialog, { worlds, name: names });
      if (world) added.push(...(await addFiles(app, instance, 'datapacks', { world, paths: data.map((l) => l.path) })));
    }
  }
  for (const l of of('pack')) await offerPack(app, l.info).catch(app.showError);
  return added;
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
