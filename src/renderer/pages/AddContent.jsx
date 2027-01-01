// "Agregar contenido" to a profile, laid out like CurseForge's add-content
// screen: the profile on top, a full-width search, the active filters as chips
// (the profile's version and loader first), the content type, sort and filter
// controls, then one wide row per project with its stats and an Install button.
import { useEffect, useMemo, useRef, useState } from 'react';
import TrustMark from '../components/TrustMark.jsx';
import Icon from '../components/Icon.jsx';
import ModNotes from '../components/ModNotes.jsx';
import { Button, Select, Checkbox, Pills, Spinner, Empty, SourceBadge, useDebounced, envInfo } from '../components/ui.jsx';
import NoLoader, { NO_LOADER } from '../components/NoLoader.jsx';
import InstanceImage from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { onOwnEnter } from '../lib/focus.js';
import { formatCount, formatDate, compareVersions } from '../lib/format.js';
import { projectCategory } from '../lib/project-categories.js';
import { TYPE_TABS, SOURCE_OPTIONS, BROWSE_SORTS, useInstalled, isInstalled, useInstaller, useProjectSearch, cfKeyMissingBanner, ServiceDownNote, useProjectMenu, LoadFailed, useFillPage, useFavorites, useFavoriteResults, FavStar, useChanged, useKeptSearch } from './browseShared.jsx';
import { typesFor, searchFiltersFor, versionCompatible, compatIssue } from '../../shared/compat.js';
import { compatText } from '../lib/compatText.js';
import { GlobalPacksHint } from './instance/ContentTab.jsx';
import { SafeImg } from '../lib/images.jsx';

const SUB_OF = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks', world: 'worlds' };
const LOADER_NAMES = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', 'legacy-fabric': 'Legacy Fabric', cleanroom: 'Cleanroom', liteloader: 'LiteLoader', iris: 'Iris', optifine: 'OptiFine', canvas: 'Canvas', vanilla: 'Vanilla' };
const loaderName = (l) => LOADER_NAMES[l] || (l ? l.charAt(0).toUpperCase() + l.slice(1) : '');
// which "loaders" make sense for each kind of content
const KIND_LOADERS = { mod: new Set(['fabric', 'forge', 'neoforge', 'quilt', 'legacy-fabric', 'liteloader', 'modloader', 'rift']), shader: new Set(['iris', 'optifine', 'canvas', 'vanilla']) };
const isRelease = (v) => /^\d+(\.\d+)+$/.test(v);

// "26.2 + 4": the profile's version when the project has it, otherwise its newest
function versionLabel(list, preferred) {
  const all = [...new Set((list || []).filter(Boolean))];
  if (!all.length) return '';
  const releases = all.filter(isRelease).sort((a, b) => compareVersions(b, a));
  const main = preferred && all.includes(preferred) ? preferred : releases[0] || all[0];
  const rest = (releases.length ? releases : all).filter((v) => v !== main).length;
  return rest ? `${main} + ${rest}` : main;
}

function loaderLabel(list, preferred) {
  const all = [...new Set((list || []).filter((l) => l && l !== 'minecraft' && l !== 'datapack'))];
  if (!all.length) return '';
  const main = preferred && all.includes(preferred) ? preferred : all[0];
  return all.length > 1 ? `${loaderName(main)} + ${all.length - 1}` : loaderName(main);
}

function Chip({ label, help, onRemove, locked }) {
  return (
    <span className={`ac-chip ${locked ? 'locked' : ''}`}>
      {locked ? <Icon name="lock" size={15} /> : null}
      {label}
      {help ? (
        <span className="ac-chip-help" data-tip={help}>
          <Icon name="helpOutline" size={17} />
        </span>
      ) : null}
      {onRemove ? (
        <button className="ac-chip-x" aria-label={t('Quitar filtro')} data-tip={t('Quitar filtro')} onClick={onRemove}>
          <Icon name="x" size={16} />
        </button>
      ) : null}
    </span>
  );
}

function AddRow({ p, instance, installed, busy, onInstall, onOpen, onContext, issue }) {
  const env = p.type === 'mod' ? envInfo(p.env) : null;
  // resource packs and maps from other versions still work: say which one they were made for
  const madeFor = (p.type === 'resourcepack' || p.type === 'world') && instance.mcVersion && (p.gameVersions || []).length && !p.gameVersions.includes(instance.mcVersion) ? versionLabel(p.gameVersions, null).split(' ')[0] : '';
  const instLoader = instance.loader ? instance.loader.id : '';
  const versions = versionLabel(p.gameVersions, instance.mcVersion);
  const kindLoaders = KIND_LOADERS[p.type];
  const loaders = kindLoaders ? loaderLabel((p.loaders || []).filter((l) => kindLoaders.has(l)), instLoader) : '';
  const updated = p.updated ? Date.parse(p.updated) : 0;
  return (
    <div className="ac-row" role="link" tabIndex={0} onKeyDown={onOwnEnter(onOpen)} onClick={onOpen} onContextMenu={onContext}>
      <SafeImg
        className="ac-thumb"
        src={p.icon}
        loading="lazy"
        fallback={
          <span className="ac-thumb placeholder">
            <Icon name="box" size={44} />
          </span>
        }
      />
      <div className="ac-main">
        <div className="ac-title">
          <strong>{p.title}</strong>
          <FavStar p={p} />
          {p.author ? <span className="ac-by">| {t('por {a}', { a: p.author })}</span> : null}
        </div>
        <p className="ac-desc">{p.description}</p>
        <ModNotes item={p} />
        {p.categories && p.categories.length ? (
          <div className="ac-cats">
            {p.categories.slice(0, 4).map((c) => (
              <span key={c} className="ac-cat">
                {projectCategory(c)}
              </span>
            ))}
            {p.categories.length > 4 ? <span className="ac-cat more">+{p.categories.length - 4}</span> : null}
          </div>
        ) : null}
        <div className="ac-stats">
          <span data-tip={t('Descargas')}>
            <Icon name="download" size={19} />
            {formatCount(p.downloads)}
          </span>
          {updated ? (
            <span data-tip={t('Última actualización')}>
              <Icon name="clock" size={19} />
              {formatDate(updated)}
            </span>
          ) : null}
          <TrustMark p={p} />
          {versions ? (
            <span data-tip={t('Versiones del juego')}>
              <Icon name="gamepad" size={21} />
              {versions}
            </span>
          ) : null}
          {env ? (
            <span data-tip={env.tip}>
              <Icon name={env.icon} size={19} />
              {env.short}
            </span>
          ) : null}
          {loaders ? (
            <span data-tip={t('Cargador')}>
              <Icon name="loader" size={19} />
              {loaders}
            </span>
          ) : null}
          {madeFor ? (
            <span className="ac-madefor" data-tip={t('Hecho para {v}; suele funcionar en {mine} igual', { v: madeFor, mine: instance.mcVersion })}>
              {t('Para {v}', { v: madeFor })}
            </span>
          ) : null}
          <SourceBadge source={p.source} small alsoOn={p.alsoOn && p.alsoOn.source} title={p.alsoOn ? t('Está en CurseForge y en Modrinth') : undefined} />
        </div>
      </div>
      <div className="ac-action" onClick={(e) => e.stopPropagation()}>
        {installed ? (
          <span className="ac-installed">
            <Icon name="check" size={20} />
            {t('Instalado')}
          </span>
        ) : issue ? (
          // can't go into this profile (filters removed): say why instead of installing something useless
          <span className="ac-incompat" data-tip={compatText(issue)} data-tip-pos="left">
            <Button variant="secondary" className="ac-install" disabled>
              {t('No compatible')}
            </Button>
          </span>
        ) : (
          <Button variant="primary" className="ac-install" loading={busy} onClick={onInstall}>
            {t('Instalar')}
          </Button>
        )}
      </div>
    </div>
  );
}

export default function AddContent({ instance }) {
  const app = useApp();
  const { route, config } = app;
  // only what can go into this profile: no mods or shaders on vanilla
  const allowed = typesFor(instance);
  const noLoader = route.type === NO_LOADER && !instance.loader; // "Mods" here: how to have them
  const type = route.type && route.type !== 'modpack' && allowed.includes(route.type) ? route.type : allowed[0];
  // each content type starts with the filters that fit this profile (its
  // version and loader for mods, its version for data packs, this version or
  // older for maps); every one of them can be removed
  const rules = searchFiltersFor(instance, type);
  const savedSource = route.source || (config && config.discoverSource) || 'both';
  const source = type === 'world' ? 'curseforge' : savedSource;
  const profileLoader = instance.loader ? instance.loader.id : '';
  const kept = route.kept || {};
  const [query, setQuery] = useState(kept.query || route.query || '');
  const dq = useDebounced(query, 400);
  const [sort, setSort] = useState(kept.sort || 'relevance');
  const [picks, setPicks] = useState(kept.picks || {}); // per content type: { version, loader } chosen by the person
  const pick = picks[type] || {};
  const setPick = (patch) => setPicks((all) => ({ ...all, [type]: { ...(all[type] || {}), ...patch } }));
  const setVersion = (v) => setPick({ version: v });
  const setLoader = (l) => setPick({ loader: l });
  const [olderMaps, setOlderMaps] = useState(kept.olderMaps !== false);
  const version = pick.version !== undefined ? pick.version : rules.gameVersion || '';
  const [categories, setCategories] = useState(kept.categories || []);
  const [catList, setCatList] = useState([]);
  const [gameVersions, setGameVersions] = useState([]);
  const [showFilters, setShowFilters] = useState(false);
  const hideInstalled = !app.config || app.config.hideInstalledContent !== false;
  const setHideInstalled = (v) => app.updateConfig({ hideInstalledContent: typeof v === 'function' ? v(hideInstalled) : v });
  const [worlds, setWorlds] = useState([]);
  const [world, setWorld] = useState(kept.world || route.world || '');
  const sentinel = useRef(null);
  const usesLoader = type === 'mod';
  const effLoader = usesLoader ? (pick.loader !== undefined ? pick.loader : profileLoader) : '';
  const { installed } = useInstalled(instance.id, type, type === 'datapack' ? world || undefined : undefined);
  const { install, busy, justIn, forget } = useInstaller();
  const search = useProjectSearch({ type, source, query: dq, sort, version, loader: effLoader, categories });
  const { total, hasMore, loading, errors, failed, loadMore } = search;
  useChanged(forget, [search.key, hideInstalled]); // another search: all of what is installed is left out again
  const projectMenu = useProjectMenu();
  // only the favorites of this kind (★ Favoritos)
  const [favOnly, setFavOnly] = useState(Boolean(kept.favOnly));
  useKeptSearch({ query: dq, sort, picks, olderMaps, categories, world, favOnly });
  const favs = useFavorites();
  const favCount = favs.list.filter((f) => f && f.type === type).length;
  const favResults = useFavoriteResults(favOnly, type, query);
  // maps: hide the ones made for a newer version than this profile's (unless that filter was removed)
  const results = useMemo(() => {
    if (favResults) return favResults;
    let l = search.results;
    if (l && type === 'world' && olderMaps) l = l.filter((p) => versionCompatible(p, instance, 'world'));
    // "Hide already downloaded": only what this profile doesn't have yet
    if (l && hideInstalled) l = l.filter((p) => justIn.has(`${p.source}:${p.id}`) || !isInstalled(installed, p));
    return l;
  }, [search.results, type, instance.mcVersion, olderMaps, hideInstalled, installed, justIn, favResults]); // eslint-disable-line react-hooks/exhaustive-deps -- only what it reads of the profile
  // all of a page left out (already in the profile): the next pages come by
  // themselves instead of "Sin resultados"
  const filling = useFillPage(favOnly ? null : results, search, `${search.key}:${hideInstalled}:${olderMaps}`);
  useEffect(() => {
    if (route.type && route.type !== type && !noLoader) app.patchRoute({ type });
  }, [route.type, type]); // eslint-disable-line react-hooks/exhaustive-deps -- app changes with everything: only the type matters

  useEffect(() => {
    call('platforms.gameVersions')
      .then((v) => setGameVersions(v.filter((x) => x.type === 'release').map((x) => x.version)))
      .catch(() =>
        call('meta.minecraft')
          .then((v) => setGameVersions(v.filter((x) => x.type === 'release').map((x) => x.version)))
          .catch(() => {}),
      );
  }, []);

  useChanged(() => setCategories([]), [type, source]);
  useEffect(() => {
    let alive = true; // (another kind or site chosen meanwhile: its categories, not these)
    call('platforms.categories', source === 'curseforge' ? 'curseforge' : 'modrinth', type)
      .then((l) => alive && setCatList(l))
      .catch(() => alive && setCatList([]));
    return () => {
      alive = false;
    };
  }, [type, source]);

  // data packs go into one world (or the global folder)
  useEffect(() => {
    if (type !== 'datapack') return;
    call('worlds.list', instance.id)
      .then((list) => {
        setWorlds(list);
        setWorld((w) => (w && list.some((x) => x.folder === w) ? w : list[0] ? list[0].folder : ''));
      })
      .catch(() => setWorlds([]));
  }, [type, instance.id]);

  // more results when the end of the list comes into view
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loading || favOnly) return undefined;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMore();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, results, favOnly]); // eslint-disable-line react-hooks/exhaustive-deps -- loadMore is new each time

  const types = TYPE_TABS().filter((x) => x.value !== 'modpack' && allowed.includes(x.value));
  const typeLabel = (types.find((x) => x.value === type) || types[0]).label;
  const setType = (v) => app.patchRoute({ type: v });
  const setSource = (v) => {
    app.patchRoute({ source: v });
    app.updateConfig({ discoverSource: v });
  };
  const close = () => app.navigate({ page: 'instance', id: instance.id, tab: 'content', sub: SUB_OF[type] || 'mods' });
  const catName = useMemo(() => new Map(catList.map((c) => [String(c.id), projectCategory(c.name)])), [catList]);
  const cfBanner = errors.curseforge && (errors.curseforge.code === 'CF_NO_KEY' || errors.curseforge.code === 'CF_BAD_KEY') ? cfKeyMissingBanner(app) : null;
  const filterCount = (version ? 1 : 0) + (effLoader ? 1 : 0) + categories.length + (type !== 'world' && source !== 'both' ? 1 : 0);
  const changed = version !== (rules.gameVersion || '') || (usesLoader && effLoader !== profileLoader) || categories.length > 0 || (type === 'world' && !olderMaps);
  const reset = () => {
    setPicks((all) => ({ ...all, [type]: {} }));
    setOlderMaps(true);
    setCategories([]);
  };
  const isDefault = (what) => (what === 'version' ? version && version === rules.gameVersion : effLoader && effLoader === profileLoader);
  const lockTip = type === 'mod' ? t('Solo se muestran los mods que tienen una versión para {v} con {l}', { v: instance.mcVersion, l: loaderName(profileLoader) }) : t('Solo se muestran los que tienen una versión para {v}', { v: instance.mcVersion });
  const toggleCat = (id, v) => setCategories((l) => (v ? [...l, id] : l.filter((x) => x !== id)));

  const worldOptions = [...worlds.map((w) => ({ value: w.folder, label: w.levelName || w.folder })), { value: '', label: t('Carpeta global (todas las partidas)') }];

  const typeChoice = <Select className="ac-type" value={noLoader ? NO_LOADER : type} onChange={setType} options={instance.loader ? types : [{ value: NO_LOADER, label: t('Mods') }, ...types]} />;
  const head = (
    <div className="ac-head">
      <InstanceImage instance={instance} size={52} />
      <div className="ac-head-name">
        <span className="muted">{t('Agregar contenido a')}</span>
        <strong>{instance.name}</strong>
      </div>
      <span className="spacer" />
      <button className="icon-btn ac-close" aria-label={t('Cerrar')} data-tip={t('Volver al perfil')} data-tip-pos="left" onClick={close}>
        <Icon name="x" size={30} />
      </button>
    </div>
  );
  if (noLoader)
    return (
      <div className="page add-content">
        {head}
        <div className="ac-toolbar">{typeChoice}</div>
        <NoLoader instance={instance} />
      </div>
    );
  return (
    <div className="page add-content">
      {head}

      <div className="ac-search">
        <Icon name="search" size={24} />
        <input autoFocus maxLength={120} value={query} placeholder={t('Buscar {type}', { type: typeLabel.toLowerCase() })} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} spellCheck={false} />
        {query ? (
          <button className="icon-btn" aria-label={t('Borrar')} onClick={() => setQuery('')}>
            <Icon name="x" size={20} />
          </button>
        ) : null}
      </div>

      <div className="ac-chips">
        {usesLoader && effLoader ? <Chip label={loaderName(effLoader)} help={isDefault('loader') ? lockTip : undefined} onRemove={() => setLoader('')} /> : null}
        {version ? <Chip label={version} help={isDefault('version') ? lockTip : undefined} onRemove={() => setVersion('')} /> : null}
        {type === 'world' && instance.mcVersion && olderMaps ? <Chip label={t('{v} o anterior', { v: instance.mcVersion })} help={t('Los mapas abren en su versión o en una más nueva')} onRemove={() => setOlderMaps(false)} /> : null}
        {type === 'shader' ? <Chip label={t('Iris u OptiFine')} help={t('Los shaders necesitan Iris (Fabric, Quilt, NeoForge) u Oculus / OptiFine (Forge)')} /> : null}
        {type !== 'world' && source !== 'both' ? <Chip label={source === 'curseforge' ? 'CurseForge' : 'Modrinth'} onRemove={() => setSource('both')} /> : null}
        {categories.map((c) => (
          <Chip key={c} label={catName.get(String(c)) || c} onRemove={() => toggleCat(c, false)} />
        ))}
        {changed ? (
          <button className="link-btn ac-reset" onClick={reset}>
            {t('Restablecer filtros')}
          </button>
        ) : null}
      </div>

      {type === 'datapack' && !world ? <GlobalPacksHint /> : null}
      <div className="ac-toolbar">
        {typeChoice}
        <span className="ac-count">{results === null ? '' : favOnly ? t('{n} en favoritos', { n: results.length }) : total === 1 ? t('1 proyecto encontrado') : t('{n} proyectos encontrados', { n: formatCount(total) })}</span>
        {type === 'datapack' ? (
          <span className="ac-dest">
            <span className="muted">{t('Instalar en:')}</span>
            <Select value={world} onChange={setWorld} options={worldOptions} />
          </span>
        ) : null}
        <span className="spacer" />
        <span className="ac-dest">
          <span className="muted">{t('Ordenar por:')}</span>
          <Select className="ac-sort" icon="sort" value={sort} onChange={setSort} options={BROWSE_SORTS()} />
        </span>
        <button className={`ac-filters-btn ac-fav-btn ${favOnly ? 'open' : ''}`} aria-pressed={favOnly} data-tip={favCount ? undefined : t('Marca proyectos con clic derecho → Agregar a favoritos')} onClick={() => setFavOnly((v) => !v)}>
          <Icon name="star" size={22} />
          {t('Favoritos')}
          {favCount ? <span className="ac-filter-count">{favCount}</span> : null}
        </button>
        <button className={`ac-filters-btn ac-hide-btn ${hideInstalled ? 'open' : ''}`} aria-pressed={hideInstalled} onClick={() => setHideInstalled((v) => !v)}>
          <Icon name={hideInstalled ? 'eyeOff' : 'eye'} size={22} />
          {t('Ocultar ya descargados')}
        </button>
        <button className={`ac-filters-btn ${showFilters ? 'open' : ''}`} onClick={() => setShowFilters((v) => !v)}>
          <Icon name="filter" size={22} />
          {t('Filtros')}
          {filterCount ? <span className="ac-filter-count">{filterCount}</span> : null}
        </button>
      </div>

      {showFilters ? (
        <div className="ac-filter-panel">
          {type !== 'world' ? (
            <div className="ac-filter-group">
              <span className="label">{t('Origen')}</span>
              <Pills value={source} onChange={setSource} options={SOURCE_OPTIONS()} />
            </div>
          ) : (
            <div className="ac-filter-group">
              <span className="label">{t('Origen')}</span>
              <span className="muted">{t('Los mundos solo están en CurseForge')}</span>
            </div>
          )}
          <div className="ac-filter-group">
            <span className="label">{t('Versión del juego')}</span>
            <Select label={t('Versión del juego')} value={version} disabled={type === 'world'} onChange={setVersion} maxHeight={360} options={[{ value: '', label: t('Todas las versiones') }, ...(instance.mcVersion && !gameVersions.includes(instance.mcVersion) ? [{ value: instance.mcVersion, label: instance.mcVersion }] : []), ...gameVersions.map((v) => ({ value: v, label: v, hint: v === instance.mcVersion ? t('la del perfil') : undefined }))]} />
          </div>
          {usesLoader ? (
            <div className="ac-filter-group">
              <span className="label">{t('Cargador')}</span>
              <Select label={t('Cargador')}
                value={effLoader}
                onChange={setLoader}
                options={[
                  { value: '', label: t('Cualquiera') },
                  ...['fabric', 'quilt', 'forge', 'neoforge', ...(['legacy-fabric', 'cleanroom'].includes(profileLoader) ? [profileLoader] : [])].map((l) => ({ value: l, label: loaderName(l), hint: l === profileLoader ? t('el del perfil') : undefined })),
                ]}
              />
            </div>
          ) : null}
          {catList.length ? (
            <div className="ac-filter-group wide">
              <span className="label">{t('Categorías')}</span>
              <div className="ac-cat-grid">
                {catList.map((c) => (
                  <Checkbox key={c.id} checked={categories.includes(c.id)} onChange={(v) => toggleCat(c.id, v)} label={projectCategory(c.name)} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {cfBanner && source !== 'modrinth' ? (
        <div className="banner warn">
          <Icon name="alert" size={20} />
          <span>{cfBanner.text}</span>
          <Button size="sm" variant="secondary" onClick={cfBanner.action}>
            {t('Configurar')}
          </Button>
        </div>
      ) : null}
      <ServiceDownNote errors={errors} />

      {results === null || (results.length === 0 && filling) ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : results.length === 0 && favOnly ? (
        <Empty icon="star" title={query ? t('Ningún favorito con ese nombre') : t('Todavía no tienes favoritos de este tipo')} text={t('Clic derecho en un proyecto → "Agregar a favoritos" y lo tendrás aquí en todos tus perfiles.')}>
          <Button variant="secondary" onClick={() => setFavOnly(false)}>
            {t('Ver todo')}
          </Button>
        </Empty>
      ) : results.length === 0 && hideInstalled && search.results && search.results.some((p) => isInstalled(installed, p)) ? (
        <Empty icon="check" title={t('Ya tienes todo lo que encontró esta búsqueda')} text={t('Están ocultos porque ya están en el perfil.')}>
          <Button variant="secondary" icon="eye" onClick={() => setHideInstalled(false)}>
            {t('Mostrar también los descargados')}
          </Button>
        </Empty>
      ) : results.length === 0 && search.down ? (
        <Empty icon="alert" title={t('No se pudo cargar ahora.')}>
          <Button loading={loading} onClick={search.retry}>
            {t('Reintentar')}
          </Button>
        </Empty>
      ) : results.length === 0 ? (
        <Empty icon="search" title={t('Sin resultados')} text={t('Prueba con otras palabras o quita algunos filtros.')} />
      ) : (
        <div className="ac-list">
          {results.map((p) => (
            <AddRow
              key={`${p.source}:${p.id}`}
              p={p}
              instance={instance}
              installed={isInstalled(installed, p)}
              issue={compatIssue(p, instance, type)}
              busy={busy.has(`${p.source}:${p.id}`)}
              onInstall={() => install(p, { instanceId: instance.id, world: type === 'datapack' ? world || undefined : undefined })}
              onOpen={() => app.navigate({ page: 'project', source: p.source, id: p.id, instanceId: instance.id, alsoOn: p.alsoOn, world: type === 'datapack' ? world || undefined : undefined })}
              onContext={(e) =>
                projectMenu.show(e, p, {
                  open: () => app.navigate({ page: 'project', source: p.source, id: p.id, instanceId: instance.id, alsoOn: p.alsoOn, world: type === 'datapack' ? world || undefined : undefined }),
                  install: () => install(p, { instanceId: instance.id, world: type === 'datapack' ? world || undefined : undefined }),
                  installed: isInstalled(installed, p),
                  blocked: Boolean(compatIssue(p, instance, type)),
                })
              }
            />
          ))}
          {projectMenu.element}
          <div ref={sentinel} className="ac-sentinel">
            {!favOnly && hasMore && (loading || filling) ? <Spinner size={24} /> : null}
          </div>
          {!favOnly && failed ? <LoadFailed loading={loading} onRetry={loadMore} /> : null}
        </div>
      )}
    </div>
  );
}
