// Shared helpers for Discover / Browse / Project pages.
import ModpackContentDialog from '../dialogs/ModpackContentDialog.jsx';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import Icon from '../components/Icon.jsx';
import { Popover, MenuItem, MenuSeparator, useContextMenu } from '../components/Menu.jsx';
import { Button } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';
import { InstallTargetDialog } from '../dialogs/InstanceDialogs.jsx';
import { showInstallResult, showPackResult } from '../lib/actions.js';
import { packLeftovers } from '../lib/packResult.js';
import { checkModPerms } from '../lib/sandboxPerms.js';
import { cacheGet, cachePut } from '../lib/pageCache.js';
import { hiddenKeys, isHidden, projectKey } from '../../shared/hiddenProjects.js';
import { favoriteKeys, isFavorite } from '../../shared/favorites.js';
import { KEY_CODES, NO_SEARCH, nextSearch, searchDown } from '../lib/search.js';
import { installedNameKeys, projectNameKeys } from '../../shared/sameProject.js';
import { loadersRun } from '../../shared/compat.js';

export const TYPE_TABS = () => [
  { value: 'modpack', label: t('Modpacks') },
  { value: 'mod', label: t('Mods') },
  { value: 'resourcepack', label: t('Resource Packs') },
  { value: 'shader', label: t('Shaders') },
  { value: 'datapack', label: t('Data Packs') },
  { value: 'world', label: t('Mundos') },
];

// the icon of each kind (the Modrinth layout's tabs)
export const TYPE_ICON = { modpack: 'package', mod: 'puzzle', resourcepack: 'layers', shader: 'sun', datapack: 'globe', world: 'map' };

export const KIND_OF = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks' };

// "Ordenar por" for projects, the same in both layouts
export const BROWSE_SORTS = () => [
  { value: 'relevance', label: t('Relevancia') },
  { value: 'downloads', label: t('Descargas') },
  { value: 'follows', label: t('Seguidores') },
  { value: 'newest', label: t('Más nuevos') },
  { value: 'updated', label: t('Actualizados recientemente') },
];

export const SOURCE_OPTIONS = () => [
  { value: 'both', label: t('Ambos'), title: t('Busca en los dos; si algo está en ambos, muestra el más actualizado') },
  { value: 'modrinth', label: 'Modrinth', logo: 'modrinth' },
  { value: 'curseforge', label: 'CurseForge', logo: 'curseforge' },
];

// "No mostrar más" (shared/hiddenProjects.js): the projects the person hid,
// a filter for any list of them, and hiding one (with Deshacer in the toast)
export function useHiddenProjects() {
  const app = useApp();
  const list = (app.config && app.config.hiddenProjects) || [];
  const listKey = list.map((h) => h && h.key).join(',');
  const keys = useMemo(() => hiddenKeys(list), [listKey]); // eslint-disable-line react-hooks/exhaustive-deps -- listKey stands for the list, a new one each time
  const visible = useCallback((items) => (items && keys.size ? items.filter((p) => !isHidden(keys, p)) : items), [keys]);
  const { refreshState, toast, showError } = app;
  const hide = useCallback(
    async (p) => {
      try {
        await call('projects.hide', p);
        await refreshState();
        toast(t('No vas a ver más {name}.', { name: p.title }), {
          type: 'success',
          duration: 8000,
          action: {
            label: t('Deshacer'),
            onClick: () =>
              call('projects.unhide', projectKey(p))
                .then(() => refreshState())
                .catch(showError),
          },
        });
      } catch (e) {
        showError(e);
      }
    },
    [refreshState, toast, showError],
  );
  return { keys, visible, hide, isHidden: (p) => isHidden(keys, p) };
}

// Favorites (shared/favorites.js): a star on a project, to find it again from
// any profile; starring and un-starring say so, with Deshacer
export function useFavorites() {
  const app = useApp();
  const { refreshState, toast, showError } = app;
  const list = useMemo(() => (Array.isArray(app.config && app.config.favoriteProjects) ? app.config.favoriteProjects : []), [app.config]);
  const keys = useMemo(() => favoriteKeys(list), [list]);
  const add = useCallback((p) => call('projects.favorite', p).then(() => refreshState()), [refreshState]);
  const remove = useCallback((p) => call('projects.unfavorite', projectKey(p)).then(() => refreshState()), [refreshState]);
  const toggle = useCallback(
    async (p) => {
      const on = isFavorite(keys, p);
      try {
        await (on ? remove(p) : add(p));
        toast(on ? t('{name} ya no está en favoritos.', { name: p.title }) : t('{name} quedó en favoritos.', { name: p.title }), {
          type: 'success',
          duration: 6000,
          action: { label: t('Deshacer'), onClick: () => (on ? add(p) : remove(p)).catch(showError) },
        });
      } catch (e) {
        showError(e);
      }
    },
    [keys, add, remove, toast, showError],
  );
  return { list, keys, isFavorite: (p) => isFavorite(keys, p), toggle };
}

// The favorites of one kind, as a search lists them: what was saved at once,
// then refreshed from their sites (versions, loaders) in one request each.
// null while off; query narrows them by name or author.
export function useFavoriteResults(on, type, query = '') {
  const { list } = useFavorites();
  const mine = useMemo(() => list.filter((f) => f && f.type === type), [list, type]);
  const [fresh, setFresh] = useState({});
  const ids = mine.map((f) => `${f.source}\n${f.id}`).join('\n\n');
  useEffect(() => {
    if (!on || !ids) return undefined;
    let alive = true;
    const wanted = ids.split('\n\n').map((x) => {
      const [source, id] = x.split('\n');
      return { source, id };
    });
    call('platforms.projectsByIds', wanted)
      .then((l) => {
        if (!alive) return;
        const m = {};
        for (const p of l || []) if (p && p.source && p.id !== undefined) m[`${p.source}:${p.id}`] = { ...p, type };
        setFresh((cur) => ({ ...cur, ...m }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [on, ids, type]);
  return useMemo(() => {
    if (!on) return null;
    const q = query.trim().toLowerCase();
    return mine.map((f) => fresh[f.key] || f).filter((p) => !q || `${p.title} ${p.author || ''}`.toLowerCase().includes(q));
  }, [on, mine, fresh, query]);
}

// A small star by the name of a favorite project, in every list
export function FavStar({ p, className = '' }) {
  const { isFavorite: fav } = useFavorites();
  return fav(p) ? <Icon name="star" size={15} className={`fav-star ${className}`} title={t('En favoritos')} /> : null;
}

// The menu of a project in a list (right click on its row or card), in
// both layouts: see it, install it, its page on the site, copy its link, or
// never see it again. show(e, project, { open, install, installLabel,
// installed, blocked }); element goes in the page.
export function useProjectMenu() {
  const app = useApp();
  const { hide } = useHiddenProjects();
  const favs = useFavorites();
  const menu = useContextMenu();
  const d = menu.data;
  const p = d && d.p;
  const a = (d && d.actions) || {};
  const url = p && typeof p.url === 'string' && /^https:\/\//.test(p.url) ? p.url : '';
  const site = p && p.source === 'curseforge' ? 'CurseForge' : 'Modrinth';
  const run = (fn) => () => {
    menu.close();
    fn();
  };
  const element = p ? (
    <Popover point={menu.point} open={menu.open} onClose={menu.close} className="menu project-menu">
      {a.open ? <MenuItem icon="info" label={t('Ver detalles')} onClick={run(a.open)} /> : null}
      {a.install ? (
        a.installed ? (
          <MenuItem icon="check" label={t('Instalado')} disabled />
        ) : a.blocked ? (
          <MenuItem icon="xCircle" label={t('No compatible')} disabled />
        ) : (
          <MenuItem icon="download" label={a.installLabel || t('Instalar')} onClick={run(a.install)} />
        )
      ) : null}
      {url ? (
        <>
          <MenuSeparator />
          <MenuItem icon="external" label={t('Abrir en {site}', { site })} onClick={run(() => call('app.openExternal', url).catch(app.showError))} />
          <MenuItem
            icon="link"
            label={t('Copiar enlace')}
            onClick={run(() =>
              call('app.copyText', url)
                .then(() => app.toast(t('Enlace copiado: {url}', { url }), { type: 'success' }))
                .catch(app.showError),
            )}
          />
        </>
      ) : null}
      <MenuSeparator />
      <MenuItem icon="star" label={favs.isFavorite(p) ? t('Quitar de favoritos') : t('Agregar a favoritos')} onClick={run(() => favs.toggle(p))} />
      <MenuItem icon="eyeOff" label={t('No mostrar más')} onClick={run(() => hide(p))} />
    </Popover>
  ) : null;
  return { show: (e, project, actions) => menu.show(e, { p: project, actions }), element };
}

// A list shown after some of its results were left out (already in the
// profile, hidden by the person): when too few are left to fill the page, and
// so nothing at the end of the list comes into view to ask for more, the next
// page is loaded by itself; up to 25 pages in a row, so a search where
// everything is left out still ends.
const FILL_MIN = 8;
const FILL_PAGES = 25;
export function useFillPage(visible, search, resetKey) {
  const pages = useRef(0);
  useEffect(() => {
    pages.current = 0;
  }, [resetKey]);
  const short = Boolean(visible) && visible.length < FILL_MIN;
  const filling = short && search.hasMore && pages.current < FILL_PAGES;
  useEffect(() => {
    if (!filling || search.loading) return;
    pages.current += 1;
    search.loadMore();
  }, [filling, search.loading, visible && visible.length, search.results && search.results.length]); // eslint-disable-line react-hooks/exhaustive-deps -- only when a page has arrived
  return filling;
}

// Which projects are already installed in an instance (by provider:projectId)
export function useInstalled(instanceId, type, world) {
  const app = useApp();
  const [installed, setInstalled] = useState(new Set());
  const kind = KIND_OF[type];
  const reload = useCallback(() => {
    if (!instanceId || !kind) return setInstalled(new Set());
    let gone = false;
    let full = false;
    const opts = world ? { world } : {};
    // what has metadata, at once; then everything, also the files without
    // it (a modpack's), recognized by their hash, which can take a moment
    call('content.list', instanceId, kind, opts)
      .then((r) => !gone && !full && setInstalled(new Set([...r.items.filter((i) => i.meta).map((i) => `${i.meta.provider}:${i.meta.projectId}`), ...r.items.flatMap(installedNameKeys)])))
      .catch(() => !gone && !full && setInstalled(new Set()));
    call('content.installedKeys', instanceId, kind, opts)
      .then((keys) => {
        if (gone || !Array.isArray(keys)) return;
        full = true;
        setInstalled(new Set(keys));
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [instanceId, kind, world]);
  useEffect(reload, [reload, app.contentVersion]);
  return { installed, reload };
}

export function isInstalled(installed, p) {
  if (!p) return false;
  if (installed.has(`${p.source}:${p.id}`)) return true;
  if (p.alsoOn && installed.has(`${p.alsoOn.source}:${p.alsoOn.id}`)) return true;
  // the same mod, installed from the other service or from a modpack
  return projectNameKeys(p).some((k) => installed.has(k));
}

// The profile made from this modpack of the catalog (the newest, when there
// are several), or null: its Install button opens it instead
export function packProfile(instances, p) {
  if (!p || p.type !== 'modpack' || !Array.isArray(instances)) return null;
  const sourceOf = (type) => (type === 'flame' ? 'curseforge' : type === 'modrinth' ? 'modrinth' : '');
  const same = (inst, q) => q && q.id && inst.managed && inst.managed.id && sourceOf(inst.managed.type) === q.source && String(inst.managed.id) === String(q.id);
  const found = instances.filter((i) => same(i, p) || same(i, p.alsoOn));
  return found.sort((a, b) => (b.created || 0) - (a.created || 0))[0] || null;
}

// The modpacks being installed, for every page: one left and opened again
// still shows it (its button would start a second install otherwise)
let packsGoing = new Set();
const watchers = new Set();
function packGoing(key, on) {
  packsGoing = new Set(packsGoing);
  if (on) packsGoing.add(key);
  else packsGoing.delete(key);
  for (const fn of watchers) fn();
}
const watchPacks = (fn) => {
  watchers.add(fn);
  return () => watchers.delete(fn);
};

// Install a project: modpacks create a new instance, everything else goes into
// an instance (the one we are browsing for, or one the user picks).
export function useInstaller() {
  const app = useApp();
  const [own, setBusy] = useState(new Set());
  const packs = useSyncExternalStore(watchPacks, () => packsGoing);
  const busy = useMemo(() => new Set([...own, ...packs]), [own, packs]);
  // what was installed from this list: it stays in its place, as "Instalado",
  // also with "Ocultar ya descargados". Taken out at once, the next one would
  // come under the mouse, and a second click installed it
  const [justIn, setJustIn] = useState(new Set());
  const forget = useCallback(() => setJustIn(new Set()), []);
  const install = useCallback(
    async (project, { instanceId, versionId, world, version, customize } = {}) => {
      const key = `${project.source}:${project.id}`;
      if (project.type === 'modpack') {
        // choose its content first (ModpackContentDialog): what is unchecked is not downloaded
        let exclude;
        if (customize) {
          const r = await app.openDialog(ModpackContentDialog, { project, versionId });
          if (!r) return;
          exclude = r.exclude;
        }
        packGoing(key, true);
        let started;
        try {
          started = app.toast(t('Instalando {name}… puedes seguir usando la app.', { name: project.title }));
          const r = await call('platforms.installModpack', { source: project.source, projectId: project.id, versionId, name: project.title, icon: project.icon && project.icon.startsWith('https') ? project.icon : null, exclude });
          await app.refreshInstances();
          app.dismissToast(started); // it says what is no longer so
          if (packLeftovers(r)) await showPackResult(app, r, t('Modpack instalado con avisos'));
          else app.toast(t('Modpack instalado: {name}', { name: project.title }), { type: 'success', duration: 20000, action: { label: t('Jugar'), onClick: () => (app.navigate({ page: 'instance', id: r.id, tab: 'content', sub: 'mods' }), app.launch(r.id)) } });
        } catch (e) {
          app.dismissToast(started);
          app.showError(e);
        } finally {
          packGoing(key, false);
        }
        return;
      }
      let target = instanceId;
      if (!target) {
        target = await app.openDialog(InstallTargetDialog, { project, version });
        if (!target) return;
      }
      setBusy((s) => new Set(s).add(key));
      try {
        setJustIn((s) => new Set(s).add(key));
        const r = await call('platforms.install', { source: project.source, projectId: project.id, versionId, instanceId: target, type: project.type, title: project.title, world });
        await showInstallResult(app, r);
        app.bumpContent();
        if (project.type === 'mod') await checkModPerms(app, target);
      } catch (e) {
        app.showError(e);
      } finally {
        setBusy((s) => {
          const n = new Set(s);
          n.delete(key);
          return n;
        });
      }
    },
    [app],
  );
  return { install, busy, justIn, forget };
}

export function cfKeyMissingBanner(app) {
  return {
    text: t('Para ver CurseForge necesitas una API key gratis.'),
    action: () => app.navigate({ page: 'settings', section: 'addons' }),
  };
}

// Search with paging ("load more" continues where each source left off)
export function useProjectSearch({ type, source, query, sort, version, loader, categories, limit = 24 }) {
  const app = useApp();
  const [state, setState] = useState(NO_SEARCH);
  const { results, total, offset, hasMore, errors, failed } = state;
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);
  const cats = categories || [];
  const key = JSON.stringify(['search', type, source, query, sort, version || '', loader || '', cats, limit]);

  const show = (r, more) => setState((s) => nextSearch(s, r, more));

  const run = async (more) => {
    const my = ++reqId.current;
    setLoading(true);
    try {
      const r = await call('platforms.search', {
        source: type === 'world' ? 'curseforge' : source,
        type,
        query,
        sort,
        gameVersion: version || undefined,
        loaders: loader && (type === 'mod' || type === 'modpack') ? (type === 'mod' ? loadersRun(loader) : [loader]) : undefined,
        categories: source === 'curseforge' || type === 'world' ? [] : cats,
        cfCategoryIds: source === 'curseforge' || type === 'world' ? cats : undefined,
        offset: more ? offset : { modrinth: 0, curseforge: 0 },
        limit,
      });
      if (my !== reqId.current) return;
      // the first page, kept for coming back (not when a service failed)
      if (!more && !Object.keys(r.errors || {}).length) cachePut(key, r);
      show(r, more);
    } catch (e) {
      if (my === reqId.current) {
        if (!more) app.showError(e); // (a later page says it at the end of the list: LoadFailed)
        show(null, more);
      }
    } finally {
      if (my === reqId.current) setLoading(false);
    }
  };

  useEffect(() => {
    // seen before in this session: at once, and loaded again only when old
    const hit = cacheGet(key);
    if (hit) {
      reqId.current++;
      setLoading(false);
      show(hit.value, false);
      if (!hit.fresh) run(false);
      return;
    }
    setState((s) => ({ ...s, results: null, failed: false }));
    run(false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- key stands for the whole search

  // what the person chose never to see again is left out of every page
  const { visible } = useHiddenProjects();
  const shown = useMemo(() => visible(results), [results, visible]);
  return { results: shown, total, hasMore, loading, errors, failed, down: searchDown(state, type === 'world' ? 'curseforge' : source), loadMore: () => run(true), retry: () => run(false), key };
}

// like useEffect, but not for what the page opens with
export function useChanged(fn, deps) {
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return fn();
    opened.current = true;
    return undefined;
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps -- the ones it is given
}

// What a search page has on (its text, order and filters), kept in its place
// of the history: opening a project and "Volver" finds it as it was left.
// It is read back as the first value of each (route.kept)
export function useKeptSearch(now) {
  const { route, history, patchRoute } = useApp();
  useChanged(() => {
    if (route.page === 'browse') patchRoute({ kept: now });
  }, [JSON.stringify(now), history.index]);
}

// The end of a list whose next page didn't come
export function LoadFailed({ loading, onRetry }) {
  return (
    <div className="load-more" role="status">
      <span className="muted">{t('No se pudo cargar ahora.')}</span>
      <Button loading={loading} onClick={onRetry}>
        {t('Reintentar')}
      </Button>
    </div>
  );
}

// A service that failed or took too long: the results of the other one are
// shown and this says, quietly, which one is missing. Key problems have
// their own banner (cfKeyMissingBanner).
export function downServices(errors) {
  return Object.entries(errors || {})
    .filter(([, e]) => e && !KEY_CODES.includes(e.code))
    .map(([k]) => (k === 'curseforge' ? 'CurseForge' : 'Modrinth'));
}
export function ServiceDownNote({ errors, className = '' }) {
  const down = downServices(errors);
  if (!down.length) return null;
  return (
    <p className={`service-note ${className}`} role="status">
      <Icon name="alert" size={16} />
      <span>{down.length > 1 ? t('CurseForge y Modrinth no responden. Prueba en unos minutos.') : t('{s} no responde: faltan sus resultados.', { s: down[0] })}</span>
    </p>
  );
}
