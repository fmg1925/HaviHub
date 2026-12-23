// Library filters shared by both layouts: Minecraft version, loader, kind of
// profile (modpack / own / server) and whether it is synced with another
// launcher. Saved in the config so both layouts show the same.
import { useMemo } from 'react';
import { Checkbox, Button } from './ui.jsx';
import { MenuHeader } from './Menu.jsx';
import { t } from '../lib/i18n.js';
import { compareVersions } from '../lib/format.js';

const LOADERS = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', liteloader: 'LiteLoader' };
const EMPTY = { versions: [], loaders: [], types: [], shared: [] };

export const loaderOf = (i) => (i.loader && i.loader.id ? i.loader.id : 'vanilla');
export const kindOf = (i) => (i.managed && i.managed.type ? 'modpack' : i.linkedServer ? 'server' : 'own');

// profile ids synced with CurseForge / Modrinth / Prism (Ajustes → Sincronizar perfiles)
export function sharedIds(app) {
  const ids = new Set();
  const share = app.appState && app.appState.sharing;
  if (share && share.enabled && !share.missing) for (const i of app.instances || []) ids.add(i.id);
  for (const g of ((app.config && app.config.sync) || {}).groups || []) for (const m of g.members || []) if (m.instanceId) ids.add(m.instanceId);
  return ids;
}

export function readFilters(config) {
  const f = (config && config.libraryFilters) || {};
  const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  return { versions: arr(f.versions), loaders: arr(f.loaders), types: arr(f.types), shared: arr(f.shared) };
}

export const filterCount = (f) => f.versions.length + f.loaders.length + f.types.length + f.shared.length;

export function applyFilters(list, f, shared) {
  if (!filterCount(f)) return list;
  return list.filter(
    (i) =>
      (!f.versions.length || f.versions.includes(i.mcVersion || '?')) &&
      (!f.loaders.length || f.loaders.includes(loaderOf(i))) &&
      (!f.types.length || f.types.includes(kindOf(i))) &&
      (!f.shared.length || f.shared.includes(shared.has(i.id) ? 'yes' : 'no')),
  );
}

export function useLibraryFilters(app) {
  const filters = readFilters(app.config);
  const shared = useMemo(() => sharedIds(app), [app.instances, app.config && app.config.sync, app.appState && app.appState.sharing]); // eslint-disable-line react-hooks/exhaustive-deps -- only what sharedIds reads
  const set = (patch) => app.updateConfig({ libraryFilters: { ...filters, ...patch } });
  const clear = () => app.updateConfig({ libraryFilters: EMPTY });
  return { filters, shared, set, clear, count: filterCount(filters) };
}

// the checkboxes, for a Popover; only what the library actually has is offered
export function LibraryFilterMenu({ instances, lf }) {
  const { filters, shared, set, clear, count } = lf;
  const opts = useMemo(() => {
    const versions = [...new Set(instances.map((i) => i.mcVersion || '?'))].sort((a, b) => compareVersions(b, a));
    const loaders = Object.keys(LOADERS).filter((l) => instances.some((i) => loaderOf(i) === l));
    for (const i of instances) if (!loaders.includes(loaderOf(i))) loaders.push(loaderOf(i));
    const kinds = ['modpack', 'own', 'server'].filter((k) => instances.some((i) => kindOf(i) === k));
    return { versions, loaders, kinds };
  }, [instances]);
  const toggle = (key, v, on) => set({ [key]: on ? [...filters[key].filter((x) => x !== v), v] : filters[key].filter((x) => x !== v) });
  const kindLabel = { modpack: t('Modpacks'), own: t('Creados por mí'), server: t('De servidores') };
  const row = (key, v, label, n) => (
    <div key={`${key}:${v}`} className="menu-check-row">
      <Checkbox checked={filters[key].includes(v)} onChange={(on) => toggle(key, v, on)} label={label} />
      {n != null ? <span className="lib-filter-n">{n}</span> : null}
    </div>
  );
  const countBy = (fn, v) => instances.filter((i) => fn(i) === v).length;
  return (
    <div className="lib-filter">
      <div className="lib-filter-cols">
        <div className="lib-filter-col">
          <MenuHeader>{t('Tipo')}</MenuHeader>
          {opts.kinds.map((k) => row('types', k, kindLabel[k], countBy(kindOf, k)))}
          <MenuHeader>{t('Sincronizado')}</MenuHeader>
          {row('shared', 'yes', t('Con otros launchers'), instances.filter((i) => shared.has(i.id)).length)}
          {row('shared', 'no', t('Solo en Havi Hub'), instances.filter((i) => !shared.has(i.id)).length)}
          <MenuHeader>{t('Cargador')}</MenuHeader>
          {opts.loaders.map((l) => row('loaders', l, LOADERS[l] || l, countBy(loaderOf, l)))}
        </div>
        <div className="lib-filter-col">
          <MenuHeader>{t('Versión de Minecraft')}</MenuHeader>
          <div className="lib-filter-versions">{opts.versions.map((v) => row('versions', v, v, countBy((i) => i.mcVersion || '?', v)))}</div>
        </div>
      </div>
      {count ? (
        <div className="menu-pad">
          <Button size="sm" variant="ghost" icon="x" onClick={clear}>
            {t('Quitar filtros')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
