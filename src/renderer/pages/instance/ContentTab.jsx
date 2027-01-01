// Content table for mods / resource packs / shaders / data packs. What it
// does with them is the Modrinth layout's too (lib/contentActions.js).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import DepTag from '../../components/DepTag.jsx';
import { useFolders, FolderBar, dragItems } from '../../components/ContentFolders.jsx';
import ModNotes from '../../components/ModNotes.jsx';
import { Button, IconButton, Toggle, Checkbox, Spinner, Empty, Select, EnvBadge, ExpandingSearch } from '../../components/ui.jsx';
import { Popover, MenuItem, MenuHeader, MenuSeparator, useMenu, useContextMenu } from '../../components/Menu.jsx';
import { useApp } from '../../lib/store.jsx';
import { call } from '../../lib/api.js';
import { useDropList } from '../../lib/dropList.js';
import { useFolderWatch } from '../../lib/folderWatch.js';
import { t } from '../../lib/i18n.js';
import { formatSize, formatDate } from '../../lib/format.js';
import { projectCategory } from '../../lib/project-categories.js';
import { showInstallResult } from '../../lib/actions.js';
import * as act from '../../lib/contentActions.js';
import SwitchVersionDialog from '../../dialogs/SwitchVersionDialog.jsx';
import { updateProjects } from '../../lib/updateProjects.js';
import { downServices, useFavorites } from '../browseShared.jsx';
import RefreshButton from '../../components/RefreshButton.jsx';
import { memoKey, recall, remember } from '../../lib/contentMemo.js';
import { updatesFound } from '../../lib/format.js';

const KIND_TYPE = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader', datapacks: 'datapack' };

// The jar's own declaration wins when it is explicit (Fabric/Quilt); otherwise
// use what Modrinth/CurseForge say.
export function envOf(item, ex) {
  if (item.env === 'client' || item.env === 'server') return item.env;
  return (ex && ex.env) || item.env || (ex && ex.serverSide === 'unsupported' ? 'client' : '');
}

// Column header: click to sort by it, click again to invert the order
function SortHeader({ label, k, sort, onSort, className = '' }) {
  const on = sort.key === k;
  return (
    <button className={`sortable ${on ? 'sorted' : ''} ${className}`} onClick={() => onSort(k)}>
      {label}
      {on ? <Icon name={sort.dir > 0 ? 'sortUp' : 'sortDown'} size={26} className="sort-arrow" /> : null}
    </button>
  );
}

function EnvIcon({ env }) {
  return <EnvBadge env={env} compact />;
}

function ItemIcon({ item, big }) {
  const [broken, setBroken] = useState(false);
  if (item.icon && !broken) return <img loading="lazy" decoding="async" src={item.icon} alt="" className="item-icon" draggable={false} onError={() => setBroken(true)} />;
  return (
    <span className="item-icon placeholder">
      <Icon name={item.isDir ? 'folder' : 'box'} size={big ? 64 : 30} stroke={1.5} />
    </span>
  );
}

// How the list is shown (like CurseForge's): tiles, a table or a list of big rows
const VIEWS = [
  { id: 'tiles', icon: 'grid', label: () => t('Mosaico') },
  { id: 'table', icon: 'table', label: () => t('Tabla') },
  { id: 'list', icon: 'list', label: () => t('Lista') },
];
const KIND_LABEL = { mods: () => t('Mods'), resourcepacks: () => t('Resource packs'), shaderpacks: () => t('Shaders'), datapacks: () => t('Data packs') };
const RELEASE = { release: 'R', beta: 'B', alpha: 'A' };
// Modrinth gives categories as slugs ("game-mechanics"), CurseForge as names
const LOADER_SLUGS = new Set(['fabric', 'forge', 'neoforge', 'quilt', 'liteloader', 'minecraft', 'vanilla', 'iris', 'optifine', 'canvas']);
function categoryNames(list) {
  return (list || [])
    .filter((c) => !LOADER_SLUGS.has(String(c).toLowerCase()))
    .map(projectCategory)
    .map((c) => (/^[a-z0-9-]+$/.test(c) ? c.replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase()) : c))
    .slice(0, 3);
}

export default function ContentTab({ instance, kind, world, onCount, toolbarStart = null }) {
  const app = useApp();
  // what this list showed last time: shown at once, then refreshed quietly
  const key = memoKey(instance, kind, world || '');
  const keyRef = useRef(key);
  keyRef.current = key;
  const seen = recall(key);
  const [items, setItems] = useState(seen ? seen.items : null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [updates, setUpdates] = useState(seen && seen.updates ? seen.updates : {});
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(new Set());
  const [typed, setSearch] = useState('');
  const search = typed.trim(); // (a space at the end is not part of a name)
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState({ key: 'name', dir: 1 });
  const cols = { author: true, env: true, action: true, ...((app.config && app.config.contentColumns) || {}) };
  const [compact, setCompact] = useState(false);
  const [extra, setExtra] = useState(seen && seen.extra ? seen.extra : {});
  const [opening, setOpening] = useState('');
  const filterMenu = useMenu();
  const sortMenu = useMenu();
  const colMenu = useMenu();
  const viewMenu = useMenu();
  const view = VIEWS.some((v) => v.id === (app.config && app.config.contentView)) ? app.config.contentView : 'table';
  const rowMenu = useContextMenu();
  const favs = useFavorites();
  const opts = useMemo(() => (world ? { world } : {}), [world]);
  const loadId = useRef(0);

  const load = useCallback(async () => {
    const my = ++loadId.current;
    try {
      const r = await call('content.list', instance.id, kind, opts);
      if (my !== loadId.current) return;
      setItems(r.items);
      // a file turned off or on has another name (.disabled) and stays chosen; one that is gone doesn't
      const names = new Set(r.items.map((i) => i.fileName));
      const now = new Map(r.items.map((i) => [i.baseName, i.fileName]));
      setSelected((s) => ([...s].every((n) => names.has(n)) ? s : new Set([...s].map((n) => (names.has(n) ? n : now.get(n.replace(/\.disabled$/i, '')))).filter(Boolean))));
      remember(keyRef.current, { items: r.items });
      setError('');
      onCount && onCount(r.items.length);
      const missing = r.items.filter((i) => i.meta && (!i.authors.length || !i.icon));
      if (missing.length) call('content.enrich', missing).then((m) => my === loadId.current && setExtra((e) => ({ ...e, ...m }))).catch(() => {});
    } catch (e) {
      if (my !== loadId.current) return; // (another world or profile was chosen meanwhile)
      setError(e.message);
      setItems([]);
    }
  }, [instance.id, kind, opts, onCount]);

  // folders to sort them (ContentFolders.jsx)
  const fs = useFolders(instance, kind, load);
  const [folderView, setFolderView] = useState('all');
  useEffect(() => setFolderView('all'), [kind, instance.id]);
  useEffect(() => {
    if (folderView !== 'all' && folderView !== 'none' && !fs.folders.some((f) => f.id === folderView)) setFolderView('all');
  }, [fs.folders, folderView]);

  const check = useCallback(
    async (force = false) => {
      if (kind === 'datapacks' && !world) return;
      const at = keyRef.current;
      // the wheel only turns while the internet is asked: a saved answer comes back at once
      if (force) setChecking(true);
      try {
        let r = force ? null : await call('content.cachedUpdates', instance.id, kind, opts);
        if (!r) {
          setChecking(true);
          r = await call('content.checkUpdates', instance.id, kind, opts);
        }
        if (at !== keyRef.current) return;
        setUpdates(r ? r.updates : {});
        remember(at, { updates: r ? r.updates : {} });
        const down = downServices(r && r.errors);
        if (down.length) app.toast(t('{s} no responde: pueden faltar actualizaciones.', { s: down.join(' / ') }), { type: 'warning' });
        return { updates: Object.keys((r && r.updates) || {}).length, partial: down.length > 0 };
      } catch (e) {
        if (force) app.showError(e);
      } finally {
        setChecking(false);
      }
    },
    [instance.id, kind, opts, world], // eslint-disable-line react-hooks/exhaustive-deps -- app changes with everything
  );

  useEffect(() => {
    const m = recall(key);
    setItems(m ? m.items : null);
    setSelected(new Set());
    setUpdates(m && m.updates ? m.updates : {});
    if (m && m.extra) setExtra(m.extra);
    load();
    if (app.config && app.config.checkUpdatesOnOpen) check(false);
    // also when the profile moves to another game version or loader: its updates are others
  }, [instance.id, kind, world, instance.mcVersion, instance.loader && instance.loader.id]); // eslint-disable-line react-hooks/exhaustive-deps -- not every time the profile's data is read again

  useEffect(() => {
    if (items) load();
  }, [app.contentVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the files change

  useEffect(() => {
    if (Object.keys(extra).length) remember(keyRef.current, { extra });
  }, [extra]);

  useEffect(() => {
    if (view !== 'list' || !items) return undefined;
    const want = items.filter((i) => i.meta && !(extra[`${i.meta.provider}:${i.meta.projectId}`] || {}).categories);
    if (!want.length) return undefined;
    let alive = true;
    call('content.enrich', want)
      .then((m) => alive && setExtra((e) => ({ ...e, ...m })))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [view, items]); // eslint-disable-line react-hooks/exhaustive-deps -- extra is what it fills

  const visible = useMemo(() => {
    if (!items) return [];
    let l = items;
    if (search) {
      const q = search.toLowerCase();
      l = l.filter((i) => i.name.toLowerCase().includes(q) || i.fileName.toLowerCase().includes(q) || i.authors.join(' ').toLowerCase().includes(q));
    }
    if (filter === 'enabled') l = l.filter((i) => i.enabled);
    if (filter === 'disabled') l = l.filter((i) => !i.enabled);
    if (filter === 'updates') l = l.filter((i) => updates[i.fileName]);
    if (filter === 'unused') l = l.filter((i) => i.unused);
    if (fs.on && fs.folders.length && folderView !== 'all') l = l.filter((i) => (folderView === 'none' ? !i.folder : i.folder === folderView));
    const exOf = (i) => (i.meta ? extra[`${i.meta.provider}:${i.meta.projectId}`] : null);
    if (filter === 'client') l = l.filter((i) => envOf(i, exOf(i)) === 'client');
    if (filter === 'server') l = l.filter((i) => envOf(i, exOf(i)) === 'server');
    const key = sort.key;
    const authorOf = (i) => (i.authors[0] || ((exOf(i) || {}).author) || '').toLowerCase();
    // Acción: the up-to-date ones from the last updated to the oldest, then the
    // unknown ones, then the ones with an update waiting (and all of it the
    // other way round when clicked again)
    const actionRank = (i) => (updates[i.fileName] ? 2 : i.meta ? 0 : 1);
    const envRank = (i) => ({ client: 0, server: 1, both: 2 })[envOf(i, exOf(i))] ?? 3;
    const val = (i) =>
      key === 'author' ? authorOf(i) : key === 'enabled' ? (i.enabled ? 0 : 1) : key === 'action' ? actionRank(i) : key === 'env' ? envRank(i) : key === 'size' ? i.size : key === 'date' ? -i.mtime : i.name.toLowerCase();
    const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    // the ones with an update waiting always go first; each part keeps the order chosen
    const pending = (i) => (updates[i.fileName] ? 0 : 1);
    if (key === 'action') return [...l].sort((a, b) => (actionRank(a) - actionRank(b) || b.mtime - a.mtime || byName(a, b)) * sort.dir);
    return [...l].sort((a, b) => {
      const p = pending(a) - pending(b);
      if (p) return p;
      const va = val(a);
      const vb = val(b);
      const c = va > vb ? 1 : va < vb ? -1 : 0;
      return c ? c * sort.dir : key === 'name' ? 0 : byName(a, b);
    });
  }, [items, search, filter, sort, updates, extra, fs.on, fs.folders, folderView]);

  const updateCount = Object.keys(updates).filter((f) => items && items.some((i) => i.fileName === f)).length;

  const turning = useRef(new Set()); // being turned on or off: a second click waits for the first
  const toggle = async (item, enabled) => {
    if (turning.current.has(item.baseName)) return;
    turning.current.add(item.baseName);
    setItems((l) => l.map((i) => (i.fileName === item.fileName ? { ...i, enabled } : i)));
    await setAllEnabled([item], enabled);
    turning.current.delete(item.baseName);
  };

  const scope = { kind, world };
  const fixLink = async (item) => (await act.copyLinked(app, instance, item, scope)) && load();
  const setAllEnabled = async (list, enabled) => {
    setUpdates((u) => {
      const next = act.bothNames(u, list);
      remember(keyRef.current, { updates: next });
      return next;
    });
    await act.setEnabled(app, instance, list, enabled, scope);
    await load();
  };

  const remove = async (list) => {
    if (!(await act.removeItems(app, instance, list, scope))) return;
    setSelected(new Set());
    load();
  };

  // a locked file stays on its version: update checks and "Actualizar todo" skip it
  const setLocked = async (list, locked) => {
    const names = list.filter((i) => !i.isDir).map((i) => i.fileName);
    setItems((l) => l.map((i) => (names.includes(i.fileName) ? { ...i, locked } : i)));
    if (locked) setUpdates((u) => Object.fromEntries(Object.entries(u).filter(([f]) => !names.includes(f))));
    await act.lockItems(app, instance, list, locked, scope);
    load();
  };

  // one update: the same as Update all, for this one
  const updateOne = async (item) => {
    const u = updates[item.fileName];
    if (!u) return;
    return updateAll([item]);
  };

  const iconOf = (item) => act.iconOf(extra, item);

  // "Update all": choose which ones (all checked) in a dialog
  const updateAll = async (only) => {
    const list = (only || items).filter((i) => updates[i.fileName]);
    if (!list.length) return;
    const entries = list.map((i) => ({ item: i, upd: { ...updates[i.fileName] }, icon: iconOf(i) }));
    const r = await updateProjects(app, { instance, kind, world, entries, onBusy: (files) => setUpdating(new Set(files)) });
    if (!r) return;
    setSelected(new Set());
    await showInstallResult(app, r, t('Actualización'), { updated: true });
    const cached = await call('content.cachedUpdates', instance.id, kind, opts).catch(() => null);
    setUpdates(cached ? cached.updates : {});
    load();
  };

  const switchVersion = async (item) => {
    const done = await app.openDialog(SwitchVersionDialog, { instance, kind, world, item, icon: iconOf(item) });
    if (done) {
      const cached = await call('content.cachedUpdates', instance.id, kind, opts).catch(() => null);
      setUpdates(cached ? cached.updates : {});
      load();
    }
  };

  // Clicking a mod, pack or shader opens its page (files added by hand are
  // looked up by their hash first)
  const openProject = (item) => act.openProject(app, instance, item, { kind, world, onLooking: (on) => setOpening(on ? item.fileName : '') });

  // (files dropped anywhere on the page go to this list's kind, if they can: components/DropFiles.jsx)
  useDropList(kind, world);
  useFolderWatch(instance.id, [kind], world);
  const addFiles = async () => {
    if ((await act.addFiles(app, instance, kind, { world })).length) load();
  };

  const exOf = (item) => act.extraOf(extra, item);
  const authorOfItem = (item) => act.authorOf(extra, item);
  const setOne = (fileName, v) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(fileName);
      else n.delete(fileName);
      return n;
    });
  const selectBox = (item) => <Checkbox name={item.name} checked={selected.has(item.fileName)} onChange={(v) => setOne(item.fileName, v)} />;
  // what the "Acción" column shows: update it, that it is up to date, or —
  const actionOf = (item) => {
    const upd = updates[item.fileName];
    if (updating.has(item.fileName)) return <Spinner size={22} />;
    if (item.locked)
      return (
        <button className="locked-pill" onClick={() => setLocked([item], false)} data-tip={t('Fijada: no se actualiza. Clic para volver a actualizarla.')}>
          <Icon name="lock" size={15} />
          {t('Fijada')}
        </button>
      );
    if (upd)
      return (
        <Button variant="outline" size="md" onClick={() => updateOne(item)} title={t('Nueva versión: {v}', { v: upd.versionNumber || '' })}>
          {t('Actualizar')}
        </Button>
      );
    if (checking && !item.meta) return <span className="up-to-date" />;
    return <span className={`up-to-date ${item.meta ? '' : 'muted'}`}>{item.meta ? t('Actualizado') : '—'}</span>;
  };
  const emptyState =
    items === null ? (
      <div className="center-spinner">
        <Spinner />
      </div>
    ) : (
      <Empty icon={kind === 'mods' ? 'puzzle' : kind === 'shaderpacks' ? 'sun' : 'layers'} title={items.length ? t('Sin resultados') : t('No hay nada aquí todavía')} text={items.length ? '' : t('Usa "Agregar contenido" o arrastra archivos aquí.')}>
        {!items.length ? (
          <div className="row">
            <Button variant="primary" icon="plus" onClick={() => app.navigate({ page: 'browse', type: KIND_TYPE[kind], instanceId: instance.id, world })}>
              {t('Agregar contenido')}
            </Button>
            <Button icon="folderOpen" onClick={() => addFiles()}>
              {t('Agregar archivos…')}
            </Button>
          </div>
        ) : null}
      </Empty>
    );

  const allSelected = visible.length > 0 && visible.every((i) => selected.has(i.fileName));
  const selItems = items ? items.filter((i) => selected.has(i.fileName)) : [];

  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : 1 }));

  if (kind === 'datapacks' && !world && error) {
    return (
      <>
        {toolbarStart ? <div className="content-toolbar">{toolbarStart}</div> : null}
        <Empty icon="layers" title={t('Data packs')} text={error} />
      </>
    );
  }
  // a folder that can't be read is not an empty one
  if (error && !(items && items.length)) {
    return (
      <>
        {toolbarStart ? <div className="content-toolbar">{toolbarStart}</div> : null}
        <Empty icon="alert" title={t('No se pudo cargar ahora.')} text={error}>
          <Button onClick={load}>{t('Reintentar')}</Button>
        </Empty>
      </>
    );
  }

  return (
    <div className="content-tab">
      <div className="content-toolbar" data-tour="content-bar">
        {toolbarStart}
        {selItems.length ? (
          <div className="bulk-bar">
            <span className="bulk-count">{selItems.length === 1 ? t('1 seleccionado') : t('{n} seleccionados', { n: selItems.length })}</span>
            <Button size="sm" variant="secondary" icon="check" onClick={() => setAllEnabled(selItems, true)}>
              {t('Activar')}
            </Button>
            <Button size="sm" variant="secondary" icon="eyeOff" onClick={() => setAllEnabled(selItems, false)}>
              {t('Desactivar')}
            </Button>
            {selItems.some((i) => updates[i.fileName]) ? (
              <Button size="sm" variant="secondary" icon="update" onClick={() => updateAll(selItems)}>
                {t('Actualizar')}
              </Button>
            ) : null}
            {selItems.some((i) => !i.isDir) ? (
              selItems.every((i) => i.locked || i.isDir) ? (
                <Button size="sm" variant="secondary" icon="lock" onClick={() => setLocked(selItems.filter((i) => !i.isDir), false)}>
                  {t('Dejar de fijar')}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" icon="lock" onClick={() => setLocked(selItems.filter((i) => !i.isDir), true)}>
                  {t('Fijar versión')}
                </Button>
              )
            ) : null}
            {fs.on ? (
              <Button size="sm" variant="secondary" icon="folder" onClick={() => fs.moveAsk(selItems)}>
                {t('Mover a carpeta')}
              </Button>
            ) : null}
            <Button size="sm" variant="danger" icon="trash" onClick={() => remove(selItems)}>
              {t('Eliminar')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              {t('Cancelar')}
            </Button>
          </div>
        ) : (
          <button className="update-all" disabled={!updateCount || checking} onClick={() => updateAll()}>
            {checking ? <Spinner size={20} /> : <Icon name="update" size={27} />}
            <span>{t('Actualizar todo')}</span>
            {updateCount ? <span className="badge-dot">{updateCount}</span> : null}
          </button>
        )}
        <span className="spacer" />
        <ExpandingSearch value={typed} onChange={setSearch} placeholder={t('Buscar…')} />
        <button ref={filterMenu.anchor} className={`icon-btn tool-btn ${filter !== 'all' || filterMenu.open ? 'active' : ''}`} data-tip={t('Filtrar')} aria-label={t('Filtrar')} onClick={filterMenu.toggle}>
          <Icon name="filter" size={29} />
        </button>
        <button ref={viewMenu.anchor} className={`icon-btn tool-btn view-btn ${viewMenu.open ? 'active' : ''}`} data-tip={t('Vista')} aria-label={t('Vista')} onClick={viewMenu.toggle}>
          <Icon name={VIEWS.find((v) => v.id === view).icon} size={view === 'list' ? 28 : 26} />
        </button>
        <button ref={sortMenu.anchor} className={`icon-btn tool-btn ${sortMenu.open ? 'active' : ''}`} data-tip={t('Ordenar')} aria-label={t('Ordenar')} onClick={sortMenu.toggle}>
          <Icon name="sort" size={27} />
        </button>
        {view === 'table' ? (
          <button ref={colMenu.anchor} className={`icon-btn tool-btn ${colMenu.open ? 'active' : ''}`} data-tip={t('Columnas')} aria-label={t('Columnas')} onClick={colMenu.toggle}>
            <Icon name="columns" size={25} />
          </button>
        ) : null}
        <RefreshButton className="tool-btn" size={30} title={t('Buscar actualizaciones')} onRefresh={() => Promise.all([load(), check(true)]).then(([, r]) => r)} describe={updatesFound} />
        <IconButton className="tool-btn" icon="folder" size={26} title={t('Abrir carpeta')} onClick={() => call('content.openFolder', instance.id, kind, opts).catch(app.showError)} />

        <Popover anchor={viewMenu.anchor} open={viewMenu.open} onClose={viewMenu.close} align="right" className="menu view-menu">
          {VIEWS.map((v) => (
            <MenuItem key={v.id} icon={v.icon} label={v.label()} checked={view === v.id} onClick={() => (viewMenu.close(), app.updateConfig({ contentView: v.id }))} />
          ))}
          {view === 'table' ? (
            <>
              <MenuSeparator />
              <MenuItem label={t('Filas compactas')} checked={compact} onClick={() => setCompact((c) => !c)} />
            </>
          ) : null}
        </Popover>
        <Popover anchor={filterMenu.anchor} open={filterMenu.open} onClose={filterMenu.close} align="right" className="menu">
          <MenuHeader>{t('Mostrar')}</MenuHeader>
          {[
            ['all', t('Todo')],
            ['enabled', t('Activados')],
            ['disabled', t('Desactivados')],
            ['updates', t('Con actualización')],
            ...(kind === 'mods' ? [['client', t('Solo en tu juego')], ['server', t('Solo en el servidor')]] : []),
            ...(items && items.some((i) => i.unused) ? [['unused', t('Dependencias sin usar')]] : []),
          ].map(([v, l]) => (
            <MenuItem key={v} label={l} checked={filter === v} onClick={() => (filterMenu.close(), setFilter(v))} />
          ))}
        </Popover>
        <Popover anchor={sortMenu.anchor} open={sortMenu.open} onClose={sortMenu.close} align="right" className="menu">
          <MenuHeader>{t('Ordenar por')}</MenuHeader>
          {[
            ['name', t('Nombre')],
            ['action', t('Acción')],
            ['author', t('Autor')],
            ...(kind === 'mods' ? [['env', t('Dónde va')]] : []),
            ['enabled', t('Estado')],
            ['size', t('Tamaño')],
            ['date', t('Fecha de modificación')],
          ].map(([v, l]) => (
            <MenuItem key={v} label={l} checked={sort.key === v} onClick={() => (sortMenu.close(), setSort((s) => ({ key: v, dir: s.key === v ? -s.dir : 1 })))} />
          ))}
        </Popover>
        <Popover anchor={colMenu.anchor} open={colMenu.open} onClose={colMenu.close} align="right" className="menu">
          <MenuHeader>{t('Columnas')}</MenuHeader>
          {[
            ['action', t('Acción')],
            ['author', t('Autor')],
            ['env', t('Dónde va')],
          ].map(([k, l]) => (
            <MenuItem key={k} label={l} checked={cols[k]} onClick={() => app.updateConfig({ contentColumns: { [k]: !cols[k] } }).catch(app.showError)} />
          ))}
        </Popover>
      </div>
      <FolderBar fs={fs} items={items || []} value={folderView} onChange={setFolderView} />

      {view === 'table' ? (
        <div
          className={`ctable ${compact ? 'compact' : ''}`}
          style={{ '--cols': `56px minmax(var(--col-name), 2.4fr) ${cols.action ? 'minmax(var(--col-action), 170px) ' : ''}${cols.author ? 'minmax(var(--col-author), 1fr) ' : ''}${cols.env ? 'minmax(var(--col-env), 150px) ' : ''}140px 64px` }}
        >
          <div className="ctable-head">
            <span className="cell-check">
              <Checkbox name={t('Seleccionar')} checked={allSelected} indeterminate={!allSelected && selItems.length > 0} onChange={(v) => setSelected(v ? new Set(visible.map((i) => i.fileName)) : new Set())} />
            </span>
            <SortHeader className="cell-name" label={t('Nombre')} k="name" sort={sort} onSort={sortBy} />
            {cols.action ? <SortHeader label={t('Acción')} k="action" sort={sort} onSort={sortBy} /> : null}
            {cols.author ? <SortHeader label={t('Autor')} k="author" sort={sort} onSort={sortBy} /> : null}
            {cols.env ? <SortHeader className="cell-center" label={t('Dónde va')} k="env" sort={sort} onSort={sortBy} /> : null}
            <SortHeader className="cell-center" label={t('Activo')} k="enabled" sort={sort} onSort={sortBy} />
            <span />
          </div>
          <div className="ctable-body">
            {items === null || visible.length === 0
              ? emptyState
              : visible.map((item) => {
                  const ex = exOf(item);
                  const icon = item.icon || (ex && ex.icon) || null;
                  return (
                    <div key={item.fileName} className={`ctable-row ${item.enabled ? '' : 'disabled'} ${selected.has(item.fileName) ? 'selected' : ''} ${updates[item.fileName] ? 'has-update' : ''}`} onContextMenu={(e) => rowMenu.show(e, item)} draggable={fs.on && fs.folders.length > 0} onDragStart={(e) => dragItems(e, item, selItems)}>
                      <span className="cell-check">{selectBox(item)}</span>
                      <span
                        className={`cell-name clickable ${opening === item.fileName ? 'opening' : ''}`}
                        role="link"
                        tabIndex={0}
                        onClick={() => openProject(item)}
                        onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && openProject(item)}
                        data-tip={t('Abrir su página')}
                      >
                        <ItemIcon item={{ ...item, icon }} />
                        <span className="name-text">
                          <span className="name-line">
                            <strong title={item.description || item.name}>{item.name}</strong>
                            <DepTag item={item} onFix={fixLink} />
                          </span>
                          <small title={item.fileName}>{item.baseName}</small>
                        </span>
                        <ModNotes item={item} title={item.name} compact />
                        {opening === item.fileName ? <Spinner size={18} /> : null}
                      </span>
                      {cols.action ? <span className="cell-action">{actionOf(item)}</span> : null}
                      {cols.author ? <span className="cell-author">{authorOfItem(item)}</span> : null}
                      {cols.env ? (
                        <span className="cell-env">
                          <EnvIcon env={envOf(item, ex)} />
                        </span>
                      ) : null}
                      <span className="cell-toggle">
                        {!item.isDir ? <IconButton className="swap-btn" icon="swap" size={22} title={t('Cambiar versión')} onClick={() => switchVersion(item)} /> : null}
                        <Toggle label={item.name} checked={item.enabled} onChange={(v) => toggle(item, v)} />
                      </span>
                      <span className="cell-trash">
                        <IconButton className="trash-btn" icon="trash" size={29} title={t('Eliminar')} onClick={() => remove([item])} />
                      </span>
                    </div>
                  );
                })}
          </div>
        </div>
      ) : items === null || visible.length === 0 ? (
        <div className="cview-empty">{emptyState}</div>
      ) : view === 'tiles' ? (
        <div className="ctiles">
          {visible.map((item) => {
            const author = authorOfItem(item);
            const on = selected.has(item.fileName);
            return (
              <div
                key={item.fileName}
                className={`ctile ${item.enabled ? '' : 'disabled'} ${on ? 'selected' : ''} ${selItems.length ? 'selecting' : ''} ${opening === item.fileName ? 'opening' : ''}`}
                role="link"
                tabIndex={0}
                onClick={() => (selItems.length ? setOne(item.fileName, !on) : openProject(item))}
                onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && openProject(item)}
                onContextMenu={(e) => rowMenu.show(e, item)}
                draggable={fs.on && fs.folders.length > 0}
                onDragStart={(e) => dragItems(e, item, selItems)}
                title={item.enabled ? item.description || item.name : t('Desactivado')}
              >
                <div className="ctile-img">
                  <ItemIcon item={{ ...item, icon: iconOf(item) }} big />
                  {!item.enabled ? (
                    <span className="ctile-off">
                      <Icon name="eyeOff" size={18} />
                    </span>
                  ) : null}
                  {item.locked ? (
                    <span className="ctile-lock" data-tip={t('Fijada: no se actualiza')}>
                      <Icon name="lock" size={16} />
                    </span>
                  ) : null}
                </div>
                <button
                  className="inst-check ctile-check"
                  aria-pressed={on}
                  title={t('Seleccionar')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOne(item.fileName, !on);
                  }}
                >
                  {on ? <Icon name="check" size={16} /> : null}
                </button>
                <div className="ctile-body">
                  <strong className="ctile-name">{item.name}</strong>
                  <ModNotes item={item} title={item.name} compact />
                  {author ? <span className="ctile-by">{t('Por {author}', { author })}</span> : <span className="ctile-by muted">{item.baseName}</span>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="clist">
          {visible.map((item) => {
            const ex = exOf(item);
            const author = authorOfItem(item);
            const cats = categoryNames(ex && ex.categories);
            const rel = item.meta && RELEASE[item.meta.releaseType];
            return (
              <div key={item.fileName} className={`clist-row ${item.enabled ? '' : 'disabled'} ${selected.has(item.fileName) ? 'selected' : ''} ${updates[item.fileName] ? 'has-update' : ''}`} onContextMenu={(e) => rowMenu.show(e, item)} draggable={fs.on && fs.folders.length > 0} onDragStart={(e) => dragItems(e, item, selItems)}>
                <span className="cell-check">{selectBox(item)}</span>
                <button className="clist-img" onClick={() => openProject(item)} aria-label={item.name} tabIndex={-1}>
                  <ItemIcon item={{ ...item, icon: iconOf(item) }} big />
                </button>
                <div className="clist-main">
                  <div className="clist-title">
                    <button className={`clist-name ${opening === item.fileName ? 'opening' : ''}`} onClick={() => openProject(item)} title={item.description || item.name}>
                      {item.name}
                    </button>
                    {author ? <span className="clist-by">{t('por {author}', { author })}</span> : null}
                    <DepTag item={item} onFix={fixLink} />
                    <ModNotes item={item} title={item.name} />
                    {opening === item.fileName ? <Spinner size={16} /> : null}
                  </div>
                  <div className="clist-file">
                    {rel ? (
                      <span className={`rel-badge rel-${item.meta.releaseType}`} title={item.meta.releaseType}>
                        {rel}
                      </span>
                    ) : null}
                    <span title={item.fileName}>{item.fileName}</span>
                  </div>
                  <div className="clist-foot">
                    <span className="clist-tags">
                      <span className="clist-kind">{KIND_LABEL[kind] ? KIND_LABEL[kind]() : kind}</span>
                      {cats.map((c) => (
                        <span key={c} className="clist-cat">
                          {c}
                        </span>
                      ))}
                    </span>
                    <span className="clist-meta">
                      <span>
                        <Icon name="clock" size={16} />
                        {formatDate(item.mtime)}
                      </span>
                      <span>
                        <Icon name="database" size={16} />
                        {formatSize(item.size)}
                      </span>
                      {item.version ? (
                        <span title={item.version}>
                          <Icon name="tag" size={16} />
                          {item.version}
                        </span>
                      ) : null}
                    </span>
                  </div>
                </div>
                <div className="clist-actions">
                  <Toggle label={item.name} checked={item.enabled} onChange={(v) => toggle(item, v)} />
                  <span className="clist-action">{actionOf(item)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {rowMenu.data ? (
        <Popover point={rowMenu.point} open={rowMenu.open} onClose={rowMenu.close} className="menu">
          <MenuItem icon={rowMenu.data.enabled ? 'eyeOff' : 'check'} label={rowMenu.data.enabled ? t('Desactivar') : t('Activar')} onClick={() => (rowMenu.close(), toggle(rowMenu.data, !rowMenu.data.enabled))} />
          {act.asProject(rowMenu.data, kind, extra) ? (
            <MenuItem icon="star" label={favs.isFavorite(act.asProject(rowMenu.data, kind, extra)) ? t('Quitar de favoritos') : t('Agregar a favoritos')} onClick={() => (rowMenu.close(), favs.toggle(act.asProject(rowMenu.data, kind, extra)))} />
          ) : null}
          {updates[rowMenu.data.fileName] ? <MenuItem icon="download" label={t('Actualizar')} onClick={() => (rowMenu.close(), updateOne(rowMenu.data))} /> : null}
          {!rowMenu.data.isDir ? <MenuItem icon="swap" label={t('Cambiar versión…')} onClick={() => (rowMenu.close(), switchVersion(rowMenu.data))} /> : null}
          {!rowMenu.data.isDir ? (
            <MenuItem
              icon="lock"
              label={rowMenu.data.locked ? t('Dejar de fijar') : t('Fijar versión (no actualizar)')}
              onClick={() => (rowMenu.close(), setLocked([rowMenu.data], !rowMenu.data.locked))}
            />
          ) : null}
          {rowMenu.data.meta ? (
            <MenuItem
              icon="external"
              label={t('Ver en {source}', { source: rowMenu.data.meta.provider === 'curseforge' ? 'CurseForge' : 'Modrinth' })}
              onClick={() => (rowMenu.close(), app.navigate({ page: 'project', source: rowMenu.data.meta.provider, id: rowMenu.data.meta.projectId, instanceId: instance.id }))}
            />
          ) : null}
          {act.SHAREABLE.includes(kind) ? (
            rowMenu.data.shared ? (
              <MenuItem icon="layers" label={t('Dejar solo en este perfil')} onClick={() => (rowMenu.close(), act.shareOnlyHere(app, instance, rowMenu.data).then((ok) => ok && load()))} />
            ) : (
              <MenuItem icon="layers" label={t('Poner en todos los perfiles')} onClick={() => (rowMenu.close(), act.shareEverywhere(app, instance, rowMenu.data, { kind }).then((ok) => ok && load()))} />
            )
          ) : null}
          {fs.on && rowMenu.data.key ? <MenuItem icon="folder" label={t('Mover a carpeta…')} onClick={() => (rowMenu.close(), fs.moveAsk(selItems.some((i) => i.fileName === rowMenu.data.fileName) ? selItems : [rowMenu.data]))} /> : null}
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

// Havi Hub offers the global folder, but the game by itself doesn't read it
export function GlobalPacksHint() {
  return <p className="muted small global-packs-hint">{t('El juego solo lee la carpeta global con un mod como Global Packs o Paxi. Sin él, elige un mundo.')}</p>;
}

export function DataPacksTab({ instance, worlds, onCount }) {
  const options = [...worlds.map((w) => ({ value: w.folder, label: w.levelName || w.folder })), { value: '__global', label: t('Carpeta global (todos los mundos)') }];
  const [loc, setLoc] = useState(worlds[0] ? worlds[0].folder : '__global');
  useEffect(() => {
    if (!options.some((o) => o.value === loc)) setLoc(worlds[0] ? worlds[0].folder : '__global');
  }, [worlds]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the list of worlds changes
  return (
    <div className="datapacks">
      {loc === '__global' ? <GlobalPacksHint /> : null}
      {/* the world picker sits in the toolbar, so the list starts where it does in the other subsections */}
      <ContentTab
        instance={instance}
        kind="datapacks"
        world={loc === '__global' ? undefined : loc}
        onCount={onCount}
        toolbarStart={
          <div className="datapack-loc">
            <Icon name="globe" size={24} />
            <span>{t('Data packs de:')}</span>
            <Select value={loc} options={options} onChange={setLoc} />
          </div>
        }
      />
    </div>
  );
}
