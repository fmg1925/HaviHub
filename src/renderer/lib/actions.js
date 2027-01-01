// Instance actions shared by the library cards, context menus and the instance page.
import BlockedFilesDialog from '../dialogs/BlockedFilesDialog.jsx';
import { call } from './api.js';
import { t, tm } from './i18n.js';
import ImageDialog from '../dialogs/ImageDialog.jsx';
import IconEditorDialog from '../dialogs/IconEditorDialog.jsx';
import { instanceRecipe } from '../components/InstanceImage.jsx';
import { iconPng, recipeKey, parseRecipe, defaultRecipe } from './instance-icons.js';
import ProfileOptionsDialog from '../dialogs/ProfileOptionsDialog.jsx';
import { CloneDialog, ShareDialog, MoveGroupDialog, InstallResultDialog } from '../dialogs/InstanceDialogs.jsx';
import LaunchSettingsDialog from '../dialogs/LaunchSettingsDialog.jsx';
import PackwizDialog from '../dialogs/PackwizDialog.jsx';
import DeleteProfilesDialog from '../dialogs/DeleteProfilesDialog.jsx';
import UpdateModpackDialog from '../dialogs/UpdateModpackDialog.jsx';
import OpenPackDialog from '../dialogs/OpenPackDialog.jsx';
import { packLeftovers } from './packResult.js';

// "Detener": the game's process is ended, with no time to save the world, so
// it is asked first. One still being prepared has nothing to lose.
export async function stopGame(app, id) {
  const inst = app.instances.find((i) => i.id === id);
  if (!(app.launching && app.launching.has(id))) {
    const ok = await app.confirm({
      title: t('¿Detener el juego?'),
      message: t('{name} se cierra de golpe y se pierde lo que el juego no haya guardado. Para guardar todo, sal desde el menú del juego.', { name: inst ? inst.name : id }),
      confirmLabel: t('Detener'),
      danger: true,
    });
    if (!ok) return;
  }
  call('instances.stop', id).catch(app.showError);
}

// Upload a picture of the user's as the instance image (kept at full size).
export async function changeImage(app, inst) {
  const r = await app.openDialog(ImageDialog, { current: inst.icon });
  if (!r) return;
  try {
    if (r.reset) await call('instances.resetImage', inst.id);
    else await call('instances.setImage', inst.id, r.png);
    await app.refreshInstances();
  } catch (e) {
    app.showError(e);
  }
}

// The picture on a group's card: an icon made in the editor or a picture of
// the user's, the same choices a profile has.
export async function editGroupImage(app, name) {
  const current = (app.groupImages || {})[name];
  const r = await app.openDialog(IconEditorDialog, { current: parseRecipe(current && current.recipe) || defaultRecipe(name), allowUpload: true });
  try {
    if (r && r.upload) {
      const p = await app.openDialog(ImageDialog, { current: current && current.url, allowReset: Boolean(current) });
      if (!p) return;
      if (p.reset) await call('instances.resetGroupImage', name);
      else await call('instances.setGroupImage', name, p.png);
    } else if (r && r.recipe) {
      await call('instances.setGroupImage', name, await iconPng(r.recipe), { recipe: recipeKey(r.recipe) });
    } else return;
    await app.refreshInstances();
  } catch (e) {
    app.showError(e);
  }
}

export async function resetGroupImage(app, name) {
  try {
    await call('instances.resetGroupImage', name);
    await app.refreshInstances();
  } catch (e) {
    app.showError(e);
  }
}

// "Cambiar ícono": the icon editor (background + symbol), which also leads to
// uploading a picture of your own.
export async function editIcon(app, inst) {
  const r = await app.openDialog(IconEditorDialog, { current: instanceRecipe(inst), allowUpload: true });
  if (r && r.upload) return changeImage(app, inst);
  if (!r || !r.recipe) return;
  try {
    await call('instances.setImage', inst.id, await iconPng(r.recipe), { recipe: recipeKey(r.recipe) });
    await app.refreshInstances();
  } catch (e) {
    app.showError(e);
  }
}

export async function cloneInstance(app, inst) {
  const id = await app.openDialog(CloneDialog, { instance: inst });
  if (id) {
    await app.refreshInstances();
    app.navigate({ page: 'instance', id, tab: 'content', sub: 'mods' });
  }
}

export async function shareInstance(app, inst) {
  await app.openDialog(ShareDialog, { instance: inst });
}

export async function receiveFromLan(app) {
  const { LanReceiveDialog } = await import('../dialogs/LanDialogs.jsx');
  return app.openDialog(LanReceiveDialog, {});
}

export async function moveToGroup(app, inst) {
  const g = await app.openDialog(MoveGroupDialog, { instance: inst });
  if (g !== null && g !== undefined) await app.refreshInstances();
}

export async function moveManyToGroup(app, list) {
  const g = await app.openDialog(MoveGroupDialog, { instances: list });
  if (g !== null && g !== undefined) await app.refreshInstances();
  return g !== null && g !== undefined;
}

// the copies of worlds of a deleted profile are kept: where they are now
function copiesKept(app, dir) {
  app.toast(t('Tus copias de mundos quedaron en {dir}', { dir }), { type: 'info', duration: 15000, action: { label: t('Abrir carpeta'), onClick: () => call('app.openPath', dir).catch(app.showError) } });
}

// Deleting is for good (not to the trash): asked twice (DeleteProfilesDialog)
export async function deleteMany(app, list) {
  if (!list.length) return false;
  if (!(await app.openDialog(DeleteProfilesDialog, { instances: list }))) return false;
  let gone = 0;
  const copies = new Set();
  for (const inst of list) {
    try {
      const r = await call('instances.remove', inst.id);
      if (r && r.copies) copies.add(r.copies);
      gone++;
    } catch (e) {
      app.showError(e);
    }
  }
  await app.refreshInstances();
  if (gone) app.toast(gone === 1 ? t('Perfil eliminado') : t('Perfiles eliminados'), { type: 'success' });
  for (const dir of copies) copiesKept(app, dir);
  return gone > 0;
}

export async function profileOptions(app, inst, section) {
  const changed = await app.openDialog(ProfileOptionsDialog, { instance: inst, initialSection: section });
  if (changed) await app.refreshInstances();
  return changed;
}

export async function deleteInstance(app, inst) {
  if (!(await app.openDialog(DeleteProfilesDialog, { instances: [inst] }))) return false;
  try {
    const r = await call('instances.remove', inst.id);
    await app.refreshInstances();
    app.toast(t('Perfil eliminado'), { type: 'success' });
    if (r && r.copies) copiesKept(app, r.copies);
    if (app.route.page === 'instance') app.navigate({ page: 'library' }, { replace: true });
    return true;
  } catch (e) {
    app.showError(e);
    return false;
  }
}

// ---- modpack updates (both layouts) ----
// what each modpack profile has out, looked up at most every 15 minutes
const packChecks = new Map();
export function packUpdateOf(inst) {
  if (!inst || !inst.managed || !inst.managed.id) return Promise.resolve(null);
  const key = `${inst.id}|${inst.managed.versionId}`;
  const kept = packChecks.get(key);
  if (kept && Date.now() - kept.at < 15 * 60 * 1000) return kept.promise;
  const promise = call('modpacks.checkUpdate', inst.id)
    .then((r) => (r && r.latest ? r.latest : null))
    .catch(() => {
      packChecks.delete(key); // no answer isn't "up to date": asked again the next time
      return null;
    });
  packChecks.set(key, { at: Date.now(), promise });
  return promise;
}

// Choose a version of the profile's modpack and update to it, only if the person says so
export async function updateModpack(app, inst) {
  if (app.running && app.running.has(inst.id)) {
    app.toast(t('Cierra el juego antes de actualizar el modpack'), { type: 'error' });
    return false;
  }
  const versionId = await app.openDialog(UpdateModpackDialog, { instance: inst });
  if (!versionId) return false;
  app.toast(t('Actualizando {name}… puedes seguir usando la app.', { name: inst.name }));
  try {
    const r = await call('modpacks.update', inst.id, versionId);
    for (const k of [...packChecks.keys()]) if (k.startsWith(`${inst.id}|`)) packChecks.delete(k);
    await app.refreshInstances();
    app.bumpContent();
    if (packLeftovers(r)) await showPackResult(app, r, t('Modpack actualizado a {v}', { v: r.to }));
    else {
      app.toast(r.kept && r.kept.length ? t('Se mantuvieron los fijados: {list}', { list: r.kept.join(', ') }) : t('{name} quedó en la versión {v}.', { name: inst.name, v: r.to }), { type: 'success', title: t('Modpack actualizado a {v}', { v: r.to }) });
    }
    return true;
  } catch (e) {
    app.showError(e);
    return false;
  }
}

export async function repairInstance(app, inst) {
  try {
    app.toast(t('Reparando {name}…', { name: inst.name }));
    const r = await call('instances.repair', inst.id);
    const lines = [];
    lines.push(r.ok === 1 ? t('1 archivo revisado: está bien.') : t('{n} archivos revisados: están bien.', { n: r.ok }));
    if (r.redownloaded.length) lines.push(t('Se volvieron a descargar: {list}', { list: r.redownloaded.join(', ') }));
    if (r.removedMetadata.length) lines.push(t('Se borraron datos de mods que ya no están: {list}', { list: r.removedMetadata.join(', ') }));
    if (r.problems.length) lines.push(t('Problemas: {list}', { list: r.problems.map((p) => (typeof p === 'string' ? p : `${p.file}: ${tm(p.error)}`)).join('; ') }));
    lines.push(t('Los archivos de apoyo del juego se preparan de nuevo cuando vuelvas a jugar.'));
    await app.confirm({ title: t('Perfil reparado'), message: lines.join('\n\n'), confirmLabel: t('Listo'), cancelLabel: false, icon: 'wrench' });
    app.bumpContent();
  } catch (e) {
    app.showError(e);
  }
}

export async function createShortcut(app, inst) {
  try {
    const r = await call('instances.shortcut', inst.id);
    const files = (r && r.files) || [];
    const menu = files.length > 1;
    app.toast(menu ? t('Está en el escritorio y en el menú de aplicaciones.', { name: inst.name }) : t('Al abrirlo, se inicia {name}.', { name: inst.name }), {
      type: 'success',
      title: t('Acceso directo creado'),
    });
  } catch (e) {
    app.showError(e);
  }
}

export async function createLogsZip(app, inst) {
  try {
    await call('logs.zip', inst.id);
  } catch (e) {
    app.showError(e);
  }
}

// (updated: they were there already, in another version)
export async function showInstallResult(app, result, title, { updated = false } = {}) {
  if (!result) return;
  // files that only CurseForge's own page may hand out: fetched from there
  // right now, and installed (dialogs/BlockedFilesDialog.jsx)
  const auto = (result.blocked || []).filter((b) => b.key && b.resume);
  if (auto.length) {
    const r = (await app.openDialog(BlockedFilesDialog, { entries: auto })) || { done: [] };
    const got = new Set(r.done.map((e) => e.key));
    result = {
      ...result,
      skipped: result.skipped || [],
      blocked: result.blocked.filter((b) => !got.has(b.key)),
      installed: [...(result.installed || []), ...r.done.map((e) => ({ title: e.title, fileName: e.fileName, version: '', isDep: false }))],
    };
  }
  const onlyOk = !result.blocked.length && !result.failed.length && !result.skipped.length;
  if (onlyOk && result.installed.length) {
    const deps = result.installed.filter((i) => i.isDep).length;
    const names = result.installed.filter((i) => !i.isDep).map((i) => i.title).join(', ');
    if (updated && names) app.toast(!deps ? t('Actualizado {name}', { name: names }) : deps === 1 ? t('Actualizado {name} y 1 mod que necesita', { name: names }) : t('Actualizado {name} y {n} mods que necesita', { name: names, n: deps }), { type: 'success' });
    else app.toast(deps === 1 ? t('Instalado {name} y 1 mod que necesita', { name: result.installed[0].title }) : deps ? t('Instalado {name} y {n} mods que necesita', { name: result.installed[0].title, n: deps }) : t('Instalado {name}', { name: result.installed.map((i) => i.title).join(', ') }), { type: 'success' });
    return;
  }
  return app.openDialog(InstallResultDialog, { result, title, updated });
}

// After a modpack is in: what failed or is still to be fetched, if anything.
// Before going to the profile or starting its game
export async function showPackResult(app, r, title) {
  for (let left = packLeftovers(r); left; ) {
    if ((await showInstallResult(app, left, title)) !== 'retry') return;
    // the same version again: only what is missing is downloaded
    app.toast(t('Descargando lo que falta… puedes seguir usando la app.'));
    try {
      const again = await call('modpacks.update', left.id, left.retry);
      app.bumpContent();
      left = packLeftovers(again);
      if (!left) app.toast(t('Ya no falta ningún archivo.'), { type: 'success' });
    } catch (e) {
      app.showError(e); // (and the list again: nothing else says what is missing)
      left = { ...left, blocked: [] };
    }
  }
}

// "Exportar diagnóstico": a ZIP with Havi Hub's logs, the engine's and the
// recent profiles', with private details covered, for a bug report. Returns
// its path, or '' if the person closed the save dialog.
export async function exportDiagnostics(app) {
  try {
    const file = await call('app.exportDiagnostics');
    if (file) app.toast(t('Diagnóstico guardado: {file}', { file: file.split(/[\\/]/).pop() }), { type: 'success', duration: 9000 });
    return file;
  } catch (e) {
    app.showError(e);
    return '';
  }
}

// A packwiz modpack from its pack.toml's address (dialogs/PackwizDialog.jsx).
// Returns the install's result ({ id, failed, blocked }), or null.
export async function importPackwiz(app, opts = {}) {
  const pick = await app.openDialog(PackwizDialog, { group: opts.group || '' });
  if (!pick) return null;
  const r = await call('platforms.installModpack', { source: 'packwiz', projectId: pick.url, name: pick.name, group: pick.group });
  if (r) await app.refreshInstances();
  return r;
}

// The newest Minecraft, without mods, in a profile of its own, and started:
// the first game of someone new (StartPanel)
const START_ICON = { bg: 'sky', symbol: 'grass-block' };
export async function playNewest(app) {
  try {
    const newest = (await call('meta.minecraft')).find((v) => v.type === 'release');
    if (!newest) return;
    const recipe = START_ICON;
    const id = await call('instances.create', { name: `Minecraft ${newest.version}`, group: '', mcVersion: newest.version, loader: 'vanilla', imagePng: await iconPng(recipe), iconRecipe: recipeKey(recipe) });
    await app.refreshInstances();
    app.navigate({ page: 'instance', id });
    app.launch(id);
  } catch (e) {
    app.showError(e);
  }
}

// The version of a loader to take when nobody chose one
export const bestLoader = (list) => list.find((x) => x.recommended) || list.find((x) => x.type === 'release') || list[0];

// A profile with a friend's Minecraft and loader, to join their game with
// (JoinGameDialog). Returns its id
export async function profileLike(app, { mc, loader }) {
  const modded = loader && loader !== 'vanilla';
  let loaderVersion;
  if (modded) {
    const v = bestLoader(await call('meta.loaderVersions', loader, mc));
    if (!v) throw new Error(t('No hay {loader} para Minecraft {v}', { loader, v: mc }));
    loaderVersion = v.version;
  }
  const id = await call('instances.create', { name: `Minecraft ${mc}`, group: '', mcVersion: mc, loader: modded ? loader : 'vanilla', loaderVersion, imagePng: await iconPng(START_ICON), iconRecipe: recipeKey(START_ICON) });
  await app.refreshInstances();
  return id;
}

// What JoinGameDialog answered: the game started in that server, or, when
// that profile's game is already open, the address to join with from there
export async function enterWith(app, { id, server, open }) {
  if (!open) return app.launch(id, { server });
  await navigator.clipboard.writeText(server).catch(() => {});
  return app.toast(t('Ese perfil ya está abierto. Copié la dirección: entra desde Multijugador → Conexión directa.'), { duration: 15000 });
}

// Import a modpack or an exported instance (.mrpack / .zip) chosen by the
// person. A Prism instance that would run something on this computer when it
// starts is shown first (LaunchSettingsDialog). Returns the result, or null.
export async function importArchive(app, opts = {}) {
  let r = await call('instances.import', opts);
  if (r && r.confirm === 'launchSettings') {
    const choice = await app.openDialog(LaunchSettingsDialog, { file: r.path.split(/[\\/]/).pop(), settings: r.settings });
    if (!choice) return null;
    r = await call('instances.import', { ...opts, path: r.path, launchSettings: choice });
  }
  if (r) await app.refreshInstances();
  return r;
}

// A modpack's file dropped on Havi Hub (info: main's packInfo): whether to
// import it, and then as the Import button does (one opened with Havi Hub: App.jsx)
export async function offerPack(app, info) {
  if (!(await app.openDialog(OpenPackDialog, { info }))) return;
  const r = await importArchive(app, { path: info.path });
  if (!r || !r.id) return;
  await showPackResult(app, r, t('Importación'));
  app.navigate({ page: 'instance', id: r.id, tab: 'content', sub: 'mods' });
}
