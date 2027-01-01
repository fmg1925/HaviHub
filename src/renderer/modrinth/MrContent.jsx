// The instance's content in the Modrinth layout: one table for mods,
// resource packs and shaders (data packs per world), with a search, type
// filters, update all (choose which), switch version, enable/disable and
// remove. Same operations as the CurseForge layout's content tab (both do
// them through lib/contentActions.js).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import ModNotes from '../components/ModNotes.jsx';
import { Checkbox, Spinner, Toggle, Select, EnvBadge } from '../components/ui.jsx';
import NoLoader, { NO_LOADER } from '../components/NoLoader.jsx';
import DepTag from '../components/DepTag.jsx';
import ContentNotices from '../components/ContentNotices.jsx';
import { useFolders, FolderBar, dragItems, FOLDER_KINDS } from '../components/ContentFolders.jsx';
import { envOf } from '../pages/instance/ContentTab.jsx';
import { Popover, MenuItem, MenuHeader, MenuSeparator, useMenu, useContextMenu } from '../components/Menu.jsx';
import SwitchVersionDialog from '../dialogs/SwitchVersionDialog.jsx';
import { updateProjects } from '../lib/updateProjects.js';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { useDropList } from '../lib/dropList.js';
import { useFolderWatch } from '../lib/folderWatch.js';
import { t } from '../lib/i18n.js';
import { formatSize } from '../lib/format.js';
import { showInstallResult } from '../lib/actions.js';
import * as act from '../lib/contentActions.js';
import { downServices, useFavorites } from '../pages/browseShared.jsx';
import RefreshButton from '../components/RefreshButton.jsx';
import { memoKey, recall, remember } from '../lib/contentMemo.js';
import { updatesFound } from '../lib/format.js';

const KINDS = ['mods', 'resourcepacks', 'shaderpacks'];
const KIND_LABEL = () => ({ mods: t('Mods'), resourcepacks: t('Resource packs'), shaderpacks: t('Shaders'), datapacks: t('Data packs') });
const KIND_ICON = { mods: 'puzzle', resourcepacks: 'layers', shaderpacks: 'sun', datapacks: 'globe' };
const TYPE_OF = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader', datapacks: 'datapack' };
const keyOf = (i) => `${i.kind}|${i.fileName}`;

const SORTS = () => [
  { value: 'name', label: t('Nombre (A-Z)') },
  { value: 'nameDesc', label: t('Nombre (Z-A)') },
  { value: 'date', label: t('Agregados recientemente') },
  { value: 'updated', label: t('Actualizados recientemente') },
  { value: 'updatedDesc', label: t('Con actualización primero') },
  { value: 'size', label: t('Tamaño') },
];

function ItemIcon({ src, kind }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) return <img className="mr-ct-icon" src={src} alt="" loading="lazy" onError={() => setBroken(true)} />;
  return (
    <span className="mr-ct-icon ph">
      <Icon name={KIND_ICON[kind] || 'box'} size={22} />
    </span>
  );
}

export default function MrContent({ instance }) {
  const app = useApp();
  const modded = Boolean(instance.loader);
  // what this profile's content showed last time: shown at once, then refreshed quietly
  const key = memoKey(instance, 'mr');
  const keyRef = useRef(key);
  keyRef.current = key;
  const seen = recall(key);
  const [lists, setLists] = useState(seen ? seen.lists : null); // kind -> items
  const [unread, setUnread] = useState({}); // kind -> why its folder can't be read: that is not an empty one
  const [dpError, setDpError] = useState('');
  const [extra, setExtra] = useState(seen && seen.extra ? seen.extra : {});
  const [updates, setUpdates] = useState(seen && seen.updates ? seen.updates : {}); // key -> update
  const [checking, setChecking] = useState(false);
  const [chosen, setFilter] = useState('all'); // all | kind | how to have mods, in a profile with no loader
  const [state, setState] = useState('any'); // any | enabled | disabled | updates
  const [sort, setSort] = useState('name');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(new Set());
  const [opening, setOpening] = useState('');
  const [worlds, setWorlds] = useState(seen && seen.worlds ? seen.worlds : []);
  const [world, setWorld] = useState(seen && seen.world ? seen.world : '');
  const [dpItems, setDpItems] = useState(() => (seen && seen.world ? (recall(memoKey(instance, 'mr-dp', seen.world)) || {}).items || null : null));
  const filterMenu = useMenu();
  const rowMenu = useContextMenu();
  const favs = useFavorites();
  const loadId = useRef(0);
  const kinds = useMemo(() => KINDS.filter((k) => modded || k === 'resourcepacks' || (lists && lists[k] && lists[k].length)), [modded, lists]);

  const noMods = !kinds.includes('mods');
  const filter = chosen === NO_LOADER && !noMods ? 'mods' : chosen;

  const load = useCallback(async () => {
    const my = ++loadId.current;
    const out = {};
    const bad = {};
    await Promise.all(
      KINDS.map(async (k) => {
        try {
          out[k] = (await call('content.list', instance.id, k)).items.map((i) => ({ ...i, kind: k }));
        } catch (e) {
          out[k] = [];
          bad[k] = e.message || String(e);
        }
      }),
    );
    if (my !== loadId.current) return;
    setLists(out);
    setUnread(bad);
    remember(keyRef.current, { lists: out });
    const all = Object.values(out).flat();
    const missing = all.filter((i) => i.meta && (!i.authors.length || !i.icon));
    if (missing.length) call('content.enrich', missing).then((m) => my === loadId.current && setExtra(m)).catch(() => {});
  }, [instance.id]);

  const dpId = useRef(0);
  const loadDatapacks = useCallback(async () => {
    const my = ++dpId.current;
    try {
      const r = await call('content.list', instance.id, 'datapacks', world ? { world } : {});
      if (my !== dpId.current) return; // (another world or profile was chosen meanwhile)
      const items = r.items.map((i) => ({ ...i, kind: 'datapacks', world }));
      setDpItems(items);
      setDpError('');
      remember(memoKey(instance, 'mr-dp', world), { items });
    } catch (e) {
      if (my !== dpId.current) return;
      setDpItems([]);
      setDpError(world ? e.message || String(e) : ''); // (with no world there is nothing to read)
    }
  }, [instance, world]);

  const check = useCallback(
    async (force) => {
      const at = keyRef.current;
      // the wheel only turns while the internet is asked: saved answers come back at once
      if (force) setChecking(true);
      const out = {};
      const down = new Set();
      for (const k of KINDS) {
        try {
          let r = force ? null : await call('content.cachedUpdates', instance.id, k, {});
          if (!r && (force || (app.config && app.config.checkUpdatesOnOpen))) {
            setChecking(true);
            r = await call('content.checkUpdates', instance.id, k, {});
          }
          for (const [f, u] of Object.entries((r && r.updates) || {})) out[`${k}|${f}`] = u;
          for (const s of downServices(r && r.errors)) down.add(s);
        } catch (e) {
          if (force) app.showError(e);
        }
      }
      if (at === keyRef.current) {
        setUpdates(out);
        remember(at, { updates: out });
      }
      if (down.size) app.toast(t('{s} no responde: pueden faltar actualizaciones.', { s: [...down].join(' / ') }), { type: 'warning' });
      setChecking(false);
      return { updates: Object.keys(out).length, partial: down.size > 0 };
    },
    [instance.id], // eslint-disable-line react-hooks/exhaustive-deps -- the setting is read when the profile is opened
  );

  useEffect(() => {
    const m = recall(key);
    setLists(m ? m.lists : null);
    if (m && m.updates) setUpdates(m.updates);
    if (m && m.extra) setExtra(m.extra);
    setSelected(new Set());
    setDpItems(null);
    load();
    check(false);
    call('worlds.list', instance.id)
      .then((l) => {
        if (key !== keyRef.current) return; // (another profile by now)
        setWorlds(l);
        setWorld((w) => (w && l.some((x) => x.folder === w) ? w : l[0] ? l[0].folder : ''));
        remember(keyRef.current, { worlds: l });
      })
      .catch(() => key === keyRef.current && setWorlds([]));
    // also when the profile moves to another game version or loader: its updates are others
  }, [instance.id, instance.mcVersion, instance.loader && instance.loader.id]); // eslint-disable-line react-hooks/exhaustive-deps -- not every time the profile's data is read again
  useEffect(() => {
    if (lists) load();
    if (filter === 'datapacks') loadDatapacks();
  }, [app.contentVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the files change
  useEffect(() => {
    if (world) remember(keyRef.current, { world });
    // another world: what it showed last time, or the wheel until it is read
    const m = recall(memoKey(instance, 'mr-dp', world));
    setDpItems((cur) => (m ? m.items : cur && cur.length && cur[0].world === world ? cur : null));
    if (filter === 'datapacks') loadDatapacks();
  }, [filter, world, key]); // eslint-disable-line react-hooks/exhaustive-deps -- only when one of them is chosen

  useEffect(() => {
    if (Object.keys(extra).length) remember(keyRef.current, { extra });
  }, [extra]);

  // folders to sort them (ContentFolders.jsx): their chips show when one kind is shown
  const fs = useFolders(instance, FOLDER_KINDS.includes(filter) ? filter : null, () => load());
  const [folderView, setFolderView] = useState('all');
  useEffect(() => setFolderView('all'), [filter, instance.id]);
  useEffect(() => {
    if (folderView !== 'all' && folderView !== 'none' && !fs.folders.some((f) => f.id === folderView)) setFolderView('all');
  }, [fs.folders, folderView]);

  const notRead = filter === 'all' ? kinds.map((k) => unread[k]).find(Boolean) : filter === 'datapacks' ? dpError : unread[filter];
  const all = useMemo(() => (filter === 'datapacks' ? dpItems || [] : lists ? kinds.flatMap((k) => (filter === 'all' || filter === k ? lists[k] || [] : [])) : []), [lists, kinds, filter, dpItems]);
  const exOf = (i) => act.extraOf(extra, i);
  const iconOf = (i) => act.iconOf(extra, i);
  const authorOf = (i) => act.authorOf(extra, i);

  const visible = useMemo(() => {
    let l = all;
    const q = query.trim().toLowerCase();
    if (q) l = l.filter((i) => i.name.toLowerCase().includes(q) || i.fileName.toLowerCase().includes(q) || authorOf(i).toLowerCase().includes(q));
    if (state === 'enabled') l = l.filter((i) => i.enabled);
    if (state === 'disabled') l = l.filter((i) => !i.enabled);
    if (state === 'updates') l = l.filter((i) => updates[keyOf(i)]);
    if (state === 'unused') l = l.filter((i) => i.unused);
    if (fs.on && fs.folders.length && folderView !== 'all') l = l.filter((i) => (folderView === 'none' ? !i.folder : i.folder === folderView));
    const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    // the ones with an update waiting always go first; each part keeps the order chosen
    const pending = (i) => (updates[keyOf(i)] ? 0 : 1);
    // updated: the up-to-date ones from the last updated to the oldest, then the
    // unknown ones, then the ones with an update waiting; updatedDesc, the other way round
    if (sort === 'updated' || sort === 'updatedDesc') {
      const rank = (i) => (updates[keyOf(i)] ? 2 : i.meta ? 0 : 1);
      const dir = sort === 'updated' ? 1 : -1;
      return [...l].sort((a, b) => (rank(a) - rank(b) || b.mtime - a.mtime || byName(a, b)) * dir);
    }
    const order = sort === 'nameDesc' ? (a, b) => -byName(a, b) : sort === 'date' ? (a, b) => b.mtime - a.mtime : sort === 'size' ? (a, b) => b.size - a.size : byName;
    return [...l].sort((a, b) => pending(a) - pending(b) || order(a, b));
  }, [all, query, state, sort, updates, extra, fs.on, fs.folders, folderView]); // eslint-disable-line react-hooks/exhaustive-deps -- authorOf() reads extra

  const updatable = all.filter((i) => updates[keyOf(i)]);
  const total = lists ? kinds.reduce((n, k) => n + (lists[k] || []).length, 0) : 0;
  const reload = () => Promise.all([load(), filter === 'datapacks' ? loadDatapacks() : null]);
  const mark = (k, on) =>
    setBusy((s) => {
      const n = new Set(s);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });

  const turning = useRef(new Set()); // being turned on or off: a second click waits for the first
  const toggle = async (i, v) => {
    const k = `${i.kind}|${i.baseName}`;
    if (turning.current.has(k)) return;
    turning.current.add(k);
    await setAllEnabled([i], v);
    turning.current.delete(k);
  };
  const fixLink = async (i) => (await act.copyLinked(app, instance, i)) && reload();
  const setAllEnabled = async (list, v) => {
    setUpdates((u) => act.bothNames(u, list, (i, f) => `${i.kind}|${f}`));
    await act.setEnabled(app, instance, list, v);
    await reload();
  };
  const remove = async (list) => {
    if (!(await act.removeItems(app, instance, list))) return;
    setSelected(new Set());
    reload();
  };
  // a locked file stays on its version: update checks and "Actualizar todo" skip it
  const setLocked = async (list, locked) => {
    const files = await act.lockItems(app, instance, list, locked);
    if (locked) setUpdates((u) => Object.fromEntries(Object.entries(u).filter(([key]) => !files.some((i) => keyOf(i) === key))));
    reload();
  };
  const refreshUpdates = async () => setUpdates(await act.cachedUpdates(instance, KINDS));
  // one update: the same as Update all, for this one
  const updateOne = async (i) => {
    const u = updates[keyOf(i)];
    if (!u) return;
    return updateAll([i]);
  };
  // Update all: pick which, per kind (the dialog updates one folder at a time)
  const updateAll = async (only) => {
    const list = (only || all).filter((i) => updates[keyOf(i)]);
    if (!list.length) return;
    const out = { installed: [], skipped: [], blocked: [], failed: [] };
    for (const k of [...new Set(list.map((i) => i.kind))]) {
      const entries = list.filter((i) => i.kind === k).map((i) => ({ item: i, upd: { ...updates[keyOf(i)] }, icon: iconOf(i) }));
      const r = await updateProjects(app, { instance, kind: k, entries, onBusy: (files) => entries.forEach((e) => mark(keyOf(e.item), files.length > 0)) });
      if (!r) break;
      for (const key of Object.keys(out)) out[key].push(...(r[key] || []));
    }
    setSelected(new Set());
    if (out.installed.length || out.failed.length || out.blocked.length) await showInstallResult(app, out, t('Actualización'), { updated: true });
    await refreshUpdates();
    reload();
  };
  const switchVersion = async (i) => {
    const done = await app.openDialog(SwitchVersionDialog, { instance, kind: i.kind, world: i.world, item: i, icon: iconOf(i) });
    if (done) {
      await refreshUpdates();
      reload();
    }
  };
  const openProject = (i) => act.openProject(app, instance, i, { onLooking: (on) => setOpening(on ? keyOf(i) : '') });
  // (files dropped anywhere on the page go to this list's kind, if they can: components/DropFiles.jsx)
  const kind = filter === 'all' || filter === NO_LOADER ? null : filter;
  useDropList(kind, kind === 'datapacks' ? world : '');
  useFolderWatch(instance.id, filter === 'datapacks' ? [...KINDS, 'datapacks'] : KINDS, filter === 'datapacks' ? world : '');
  const addFiles = async () => {
    if ((await act.addFiles(app, instance, kind, { world })).length) reload();
  };
  const browse = () => app.navigate({ page: 'browse', type: filter === 'all' ? (modded ? 'mod' : 'resourcepack') : TYPE_OF[filter] || filter, instanceId: instance.id, world: filter === 'datapacks' ? world : undefined });
  // the folder of what the filter shows; for all of it, the one people look for: mods
  // (in a profile without them, the game folder)
  const openFolder = () => {
    const what = filter === 'all' && modded ? 'mods' : kind || 'all';
    const done = what === 'all' || (what === 'datapacks' && !world) ? call('instances.openFolder', instance.id) : call('content.openFolder', instance.id, what, what === 'datapacks' ? { world } : {});
    done.catch((e) => app.showError(e));
  };

  const sel = visible.filter((i) => selected.has(keyOf(i)));
  const allSel = visible.length > 0 && sel.length === visible.length;
  const setOne = (i, v) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(keyOf(i));
      else n.delete(keyOf(i));
      return n;
    });
  const counts = lists ? Object.fromEntries(kinds.map((k) => [k, (lists[k] || []).length])) : {};

  return (
    <div className="mr-content">
      <ContentNotices instance={instance} layout="modrinth" />
      <div className="mr-ct-top">
        <div className="mr-search grow">
          <Icon name="search" size={18} />
          <input value={query} maxLength={120} placeholder={total === 1 ? t('Buscar 1 proyecto…') : t('Buscar {n} proyectos…', { n: total })} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {/* data packs live in a world: its picker sits in this row, so the list doesn't move down */}
        {filter === 'datapacks' ? (
          <div className="mr-ct-world">
            <Icon name="globe" size={18} />
            <span>{t('Data packs del mundo:')}</span>
            {worlds.length ? <Select value={world} onChange={setWorld} options={worlds.map((w) => ({ value: w.folder, label: w.levelName || w.folder }))} className="mr-select" /> : <span className="muted">{t('Este perfil todavía no tiene mundos.')}</span>}
          </div>
        ) : null}
        <button className="mr-btn" onClick={() => addFiles()}>
          <Icon name="folderOpen" size={18} />
          {t('Agregar archivos')}
        </button>
        <button className="mr-btn brand" onClick={browse}>
          <Icon name="compass" size={18} />
          {t('Explorar contenido')}
        </button>
        <button className="mr-icon-btn" onClick={openFolder} aria-label={t('Abrir carpeta')} data-tip={t('Abrir carpeta')}>
          <Icon name="folder" size={18} />
        </button>
      </div>
      {filter === 'datapacks' && !worlds.length ? <p className="muted small mr-ct-hint">{t('Sin mundos, los data packs van a la carpeta global, que el juego solo lee con un mod como Global Packs o Paxi.')}</p> : null}
      <div className="mr-ct-bar" data-tour="content-bar">
        <span className="mr-select-wrap">
          <Icon name="sort" size={16} />
          <Select value={sort} onChange={setSort} options={SORTS()} className="mr-select" />
        </span>
        <Icon name="filter" size={18} className="mr-ct-filter-ico" />
        <button className={`mr-pill ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
          {t('Todo')}
        </button>
        {noMods ? (
          <button className={`mr-pill ${filter === NO_LOADER ? 'on' : ''}`} onClick={() => setFilter(NO_LOADER)}>
            {t('Mods')}
          </button>
        ) : null}
        {/* the same order as the CurseForge layout's tabs: Mods, Data Packs, Resource Packs, Shaders */}
        {[...kinds.filter((k) => k === 'mods'), 'datapacks', ...kinds.filter((k) => k !== 'mods')].map((k) => (
          <button key={k} className={`mr-pill ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
            {KIND_LABEL()[k]}
            {k !== 'datapacks' && counts[k] ? <span className="mr-pill-count">{counts[k]}</span> : null}
          </button>
        ))}
        <span className="mr-ct-sep" />
        <button ref={filterMenu.anchor} className={`mr-pill ghost ${state !== 'any' ? 'on' : ''}`} onClick={filterMenu.toggle}>
          <Icon name="plus" size={15} />
          {state === 'any' ? t('Filtro') : { enabled: t('Activados'), disabled: t('Desactivados'), updates: t('Con actualización'), unused: t('Dependencias sin usar') }[state]}
        </button>
        <Popover anchor={filterMenu.anchor} open={filterMenu.open} onClose={filterMenu.close} className="menu mr-pop">
          <MenuHeader>{t('Mostrar')}</MenuHeader>
          {[
            ['any', t('Todo')],
            ['enabled', t('Activados')],
            ['disabled', t('Desactivados')],
            ['updates', t('Con actualización')],
            ...(all.some((i) => i.unused) ? [['unused', t('Dependencias sin usar')]] : []),
          ].map(([v, l]) => (
            <MenuItem key={v} label={l} checked={state === v} onClick={() => (filterMenu.close(), setState(v))} />
          ))}
        </Popover>
        {/* together, also when they go to a second row */}
        <span className="mr-ct-bar-end">
          <button className="mr-textbtn brand" disabled={!updatable.length || checking} onClick={() => updateAll()}>
            {checking ? <Spinner size={16} /> : <Icon name="download" size={17} />}
            {updatable.length ? t('Actualizar todo ({n})', { n: updatable.length }) : t('Actualizar todo')}
          </button>
          <RefreshButton className="mr-icon-btn" size={18} title={t('Recargar')} onRefresh={() => Promise.all([reload(), check(true)]).then(([, r]) => r)} describe={updatesFound} />
        </span>
      </div>
      <FolderBar fs={fs} items={all} value={folderView} onChange={setFolderView} className="mr-folder-bar" />
      {sel.length ? (
        <div className="mr-bulk">
          <strong>{sel.length === 1 ? t('1 seleccionado') : t('{n} seleccionados', { n: sel.length })}</strong>
          <button className="mr-btn" onClick={() => setAllEnabled(sel, true)}>
            <Icon name="check" size={16} />
            {t('Activar')}
          </button>
          <button className="mr-btn" onClick={() => setAllEnabled(sel, false)}>
            <Icon name="eyeOff" size={16} />
            {t('Desactivar')}
          </button>
          {sel.some((i) => updates[keyOf(i)]) ? (
            <button className="mr-btn" onClick={() => updateAll(sel)}>
              <Icon name="download" size={16} />
              {t('Actualizar')}
            </button>
          ) : null}
          {sel.some((i) => !i.isDir) ? (
            <button className="mr-btn" onClick={() => setLocked(sel, !sel.every((i) => i.locked || i.isDir))}>
              <Icon name="lock" size={16} />
              {sel.every((i) => i.locked || i.isDir) ? t('Dejar de fijar') : t('Fijar versión')}
            </button>
          ) : null}
          {sel.some((i) => FOLDER_KINDS.includes(i.kind)) && new Set(sel.map((i) => i.kind)).size === 1 ? (
            <button className="mr-btn" onClick={() => fs.moveAsk(sel)}>
              <Icon name="folder" size={16} />
              {t('Mover a carpeta')}
            </button>
          ) : null}
          <button className="mr-btn danger" onClick={() => remove(sel)}>
            <Icon name="trash" size={16} />
            {t('Eliminar')}
          </button>
          <button className="mr-textbtn" onClick={() => setSelected(new Set())}>
            {t('Cancelar')}
          </button>
        </div>
      ) : null}
      {filter === NO_LOADER ? <NoLoader instance={instance} /> : null}
      <div className="mr-table" hidden={filter === NO_LOADER}>
        <div className="mr-tr mr-th">
          <span className="mr-td-check">
            <Checkbox name={t('Seleccionar')} checked={allSel} indeterminate={!allSel && sel.length > 0} onChange={(v) => setSelected(new Set(v ? visible.map(keyOf) : []))} />
          </span>
          <span>{t('Proyecto')}</span>
          <span className="mr-th-version">{t('Versión')}</span>
          <span className="mr-td-actions">{t('Acciones')}</span>
        </div>
        {lists === null || (filter === 'datapacks' && dpItems === null) ? (
          <div className="center-spinner">
            <Spinner />
          </div>
        ) : !visible.length ? (
          <div className="mr-empty small">
            <Icon name={KIND_ICON[filter] || 'puzzle'} size={34} />
            <strong>{all.length ? t('Sin resultados') : notRead ? t('No se pudo cargar ahora.') : t('No hay nada aquí todavía')}</strong>
            {!all.length && notRead ? (
              <>
                <span>{notRead}</span>
                <button className="mr-btn" onClick={() => (load(), filter === 'datapacks' && loadDatapacks())}>
                  {t('Reintentar')}
                </button>
              </>
            ) : null}
            {!all.length && !notRead ? (
              <>
                <span>{t('Explora contenido o arrastra archivos a esta lista.')}</span>
                <button className="mr-btn brand" onClick={browse}>
                  <Icon name="compass" size={18} />
                  {t('Explorar contenido')}
                </button>
              </>
            ) : null}
          </div>
        ) : (
          visible.map((i) => {
            const k = keyOf(i);
            const u = updates[k];
            return (
              <div key={k} className={`mr-tr ${i.enabled ? '' : 'disabled'} ${selected.has(k) ? 'selected' : ''}`} onContextMenu={(e) => rowMenu.show(e, i)} draggable={fs.on && fs.folders.length > 0} onDragStart={(e) => dragItems(e, i, sel)}>
                <span className="mr-td-check">
                  <Checkbox name={i.name} checked={selected.has(k)} onChange={(v) => setOne(i, v)} />
                </span>
                <span className="mr-td-project" role="link" tabIndex={0} onClick={() => openProject(i)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && openProject(i)} data-tip={t('Abrir su página')}>
                  <ItemIcon src={iconOf(i)} kind={i.kind} />
                  <span className="mr-td-text">
                    <strong>
                      <Icon name={KIND_ICON[i.kind]} size={14} className="mr-kind" />
                      <span className="mr-name">{i.name}</span>
                    </strong>
                    <small>{authorOf(i) || i.baseName}</small>
                  </span>
                  {i.kind === 'mods' ? <EnvBadge env={envOf(i, exOf(i))} compact /> : null}
                  <DepTag item={i} onFix={fixLink} />
                  <ModNotes item={i} title={i.name} compact />
                  {opening === k ? <Spinner size={16} /> : null}
                </span>
                <span className="mr-td-version">
                  <strong title={i.version || ''}>
                    {i.locked ? (
                      <span className="mr-pinned" data-tip={t('Fijada: no se actualiza')}>
                        <Icon name="lock" size={13} />
                      </span>
                    ) : null}
                    {i.version || (i.meta && i.meta.versionNumber) || '—'}
                  </strong>
                  <small title={i.fileName}>{i.fileName}</small>
                </span>
                <span className="mr-td-actions">
                  {busy.has(k) ? (
                    <Spinner size={18} />
                  ) : u ? (
                    <button className="mr-icon-btn brand" onClick={() => updateOne(i)} aria-label={t('Actualizar')} data-tip={t('Actualizar a {v}', { v: u.versionNumber || '' })}>
                      <Icon name="download" size={18} />
                    </button>
                  ) : null}
                  {!i.isDir ? (
                    <button className="mr-icon-btn quiet" onClick={() => switchVersion(i)} aria-label={t('Cambiar versión')} data-tip={t('Cambiar versión')}>
                      <Icon name="swap" size={18} />
                    </button>
                  ) : null}
                  <Toggle label={i.name} checked={i.enabled} onChange={(v) => toggle(i, v)} />
                  <button className="mr-icon-btn quiet" onClick={() => remove([i])} aria-label={t('Eliminar')} data-tip={t('Eliminar')}>
                    <Icon name="trash" size={18} />
                  </button>
                  <button className="mr-icon-btn quiet" onClick={(e) => rowMenu.show(e, i)} aria-label={t('Más opciones')}>
                    <Icon name="more" size={18} />
                  </button>
                </span>
              </div>
            );
          })
        )}
      </div>
      {rowMenu.data ? (
        <Popover point={rowMenu.point} open={rowMenu.open} onClose={rowMenu.close} className="menu mr-pop">
          <MenuItem icon="external" label={t('Abrir su página')} onClick={() => (rowMenu.close(), openProject(rowMenu.data))} />
          {act.asProject(rowMenu.data, rowMenu.data.kind, extra) ? (
            <MenuItem icon="star" label={favs.isFavorite(act.asProject(rowMenu.data, rowMenu.data.kind, extra)) ? t('Quitar de favoritos') : t('Agregar a favoritos')} onClick={() => (rowMenu.close(), favs.toggle(act.asProject(rowMenu.data, rowMenu.data.kind, extra)))} />
          ) : null}
          {!rowMenu.data.isDir ? <MenuItem icon="swap" label={t('Cambiar versión…')} onClick={() => (rowMenu.close(), switchVersion(rowMenu.data))} /> : null}
          {!rowMenu.data.isDir ? <MenuItem icon="lock" label={rowMenu.data.locked ? t('Dejar de fijar') : t('Fijar versión (no actualizar)')} onClick={() => (rowMenu.close(), setLocked([rowMenu.data], !rowMenu.data.locked))} /> : null}
          <MenuItem icon={rowMenu.data.enabled ? 'eyeOff' : 'check'} label={rowMenu.data.enabled ? t('Desactivar') : t('Activar')} onClick={() => (rowMenu.close(), toggle(rowMenu.data, !rowMenu.data.enabled))} />
          {act.SHAREABLE.includes(rowMenu.data.kind) ? (
            rowMenu.data.shared ? (
              <MenuItem icon="layers" label={t('Dejar solo en este perfil')} onClick={() => (rowMenu.close(), act.shareOnlyHere(app, instance, rowMenu.data).then((ok) => ok && load()))} />
            ) : (
              <MenuItem icon="layers" label={t('Poner en todos los perfiles')} onClick={() => (rowMenu.close(), act.shareEverywhere(app, instance, rowMenu.data).then((ok) => ok && load()))} />
            )
          ) : null}
          {FOLDER_KINDS.includes(rowMenu.data.kind) && rowMenu.data.key ? <MenuItem icon="folder" label={t('Mover a carpeta…')} onClick={() => (rowMenu.close(), fs.moveAsk(sel.some((i) => keyOf(i) === keyOf(rowMenu.data)) ? sel : [rowMenu.data]))} /> : null}
          <MenuItem icon="folderOpen" label={t('Mostrar en la carpeta')} onClick={() => (rowMenu.close(), call('app.showItem', rowMenu.data.path))} />
          <MenuItem icon="copy" label={t('Copiar nombre del archivo')} onClick={() => (rowMenu.close(), call('app.copyText', rowMenu.data.fileName))} />
          <MenuSeparator />
          <MenuItem icon="trash" label={t('Eliminar')} danger onClick={() => (rowMenu.close(), remove([rowMenu.data]))} />
          <div className="menu-foot muted small">{formatSize(rowMenu.data.size)}</div>
        </Popover>
      ) : null}
    </div>
  );
}
