// Browse: search CurseForge / Modrinth / both with filters, install into an instance.
import { useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icon.jsx';
import ModNotes from '../components/ModNotes.jsx';
import { Button, Tabs, Pills, Select, Spinner, Empty, SourceBadge, Checkbox, useDebounced, SearchInput, EnvBadge } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { onOwnEnter } from '../lib/focus.js';
import { formatCount, timeAgo } from '../lib/format.js';
import { projectCategory } from '../lib/project-categories.js';
import { TYPE_TABS, SOURCE_OPTIONS, BROWSE_SORTS, useInstaller, useProjectSearch, cfKeyMissingBanner, ServiceDownNote, LoadFailed, useProjectMenu, useFillPage, packProfile, useFavorites, useFavoriteResults, FavStar, useChanged, useKeptSearch } from './browseShared.jsx';
import AddContent from './AddContent.jsx';
import { SafeImg } from '../lib/images.jsx';
import TrustMark from '../components/TrustMark.jsx';

export function ProjectRow({ p, installed, busy, onInstall, onOpen, onContext, actionLabel, profile, onProfile }) {
  return (
    <div className="proj-row" role="link" tabIndex={0} onKeyDown={onOwnEnter(onOpen)} onClick={onOpen} onContextMenu={onContext}>
      <SafeImg className="proj-icon" src={p.icon} loading="lazy" fallback={<span className="proj-icon placeholder"><Icon name="box" size={30} /></span>} />
      <div className="proj-main">
        <div className="proj-title-row">
          <strong className="proj-title">{p.title}</strong>
          <FavStar p={p} />
          {p.author ? <span className="muted">{t('por {a}', { a: p.author })}</span> : null}
        </div>
        <p className="proj-desc">{p.description}</p>
        <div className="proj-meta">
          <ModNotes item={p} />
          {p.type === 'mod' && p.env ? <EnvBadge env={p.env} compact /> : null}
          <span>
            <Icon name="download" size={16} />
            {formatCount(p.downloads)}
          </span>
          <span>
            <Icon name="history" size={16} />
            {timeAgo(p.updated)}
          </span>
          <TrustMark p={p} />
          {(p.categories || []).slice(0, 3).map((c) => (
            <span key={c} className="chip">
              {projectCategory(c)}
            </span>
          ))}
        </div>
      </div>
      <div className="proj-side">
        <SourceBadge source={p.source} alsoOn={p.alsoOn && p.alsoOn.source} title={p.alsoOn ? t('Está en CurseForge y en Modrinth') : undefined} />
        {installed ? (
          <Button variant="secondary" icon="check" disabled onClick={(e) => e.stopPropagation()}>
            {t('Instalado')}
          </Button>
        ) : profile ? (
          // a modpack already installed: its profile
          <Button
            icon="arrowRight"
            title={profile.name}
            onClick={(e) => {
              e.stopPropagation();
              onProfile();
            }}
          >
            {t('Ver perfil')}
          </Button>
        ) : (
          <Button
            variant="primary"
            icon="download"
            loading={busy}
            onClick={(e) => {
              e.stopPropagation();
              onInstall();
            }}
          >
            {actionLabel || t('Instalar')}
          </Button>
        )}
      </div>
    </div>
  );
}

export default function Browse() {
  const app = useApp();
  const instance = app.route.instanceId ? app.instances.find((i) => i.id === app.route.instanceId) : null;
  // adding content to a profile: CurseForge-style view
  if (instance) return <AddContent key={instance.id} instance={instance} />;
  return <Explore />;
}

function Explore() {
  const app = useApp();
  const { route, config } = app;
  const type = route.type || 'mod';
  const source = route.source || (config && config.discoverSource) || 'both';
  const kept = route.kept || {};
  const [query, setQuery] = useState(kept.query || route.query || '');
  const dq = useDebounced(query, 400);
  // the order can come with the way here (Discover's "Ver más")
  const [sort, setSort] = useState(kept.sort || route.sort || 'relevance');
  useChanged(() => {
    if (route.sort) setSort(route.sort);
  }, [route.sort, route.type]);
  const [version, setVersion] = useState(kept.version || '');
  const [loader, setLoader] = useState(kept.loader || '');
  const [categories, setCategories] = useState(kept.categories || []);
  const [catList, setCatList] = useState([]);
  const [gameVersions, setGameVersions] = useState([]);
  const { install, busy } = useInstaller();
  const search = useProjectSearch({ type, source, query: dq, sort, version, loader, categories });
  const { hasMore, loading, errors, failed, loadMore } = search;
  const projectMenu = useProjectMenu();
  // only the favorites of this kind (★ Favoritos)
  const [favOnly, setFavOnly] = useState(Boolean(kept.favOnly));
  useKeptSearch({ query: dq, sort, version, loader, categories, favOnly });
  const favs = useFavorites();
  const favCount = favs.list.filter((f) => f && f.type === type).length;
  const favResults = useFavoriteResults(favOnly, type, query);
  const results = favResults || search.results;
  // a page left with too few after the hidden ones: the next comes by itself
  const filling = useFillPage(favOnly ? null : results, search, search.key);

  useChanged(() => setQuery(route.query || ''), [route.query]);

  useEffect(() => {
    call('platforms.gameVersions')
      .then((v) => setGameVersions(v.filter((x) => x.type === 'release').map((x) => x.version)))
      .catch(() => {
        call('meta.minecraft')
          .then((v) => setGameVersions(v.filter((x) => x.type === 'release').map((x) => x.version)))
          .catch(() => {});
      });
  }, []);

  useChanged(() => setCategories([]), [type, source]);
  useEffect(() => {
    let alive = true; // (another kind or site chosen meanwhile: its categories, not these)
    call('platforms.categories', source === 'curseforge' || type === 'world' ? 'curseforge' : 'modrinth', type)
      .then((l) => alive && setCatList(l))
      .catch(() => alive && setCatList([]));
    return () => {
      alive = false;
    };
  }, [type, source]);

  const setType = (v) => app.patchRoute({ type: v });
  const setSource = (v) => {
    app.patchRoute({ source: v });
    app.updateConfig({ discoverSource: v });
  };

  const types = TYPE_TABS();
  const cfBanner = errors.curseforge && (errors.curseforge.code === 'CF_NO_KEY' || errors.curseforge.code === 'CF_BAD_KEY') ? cfKeyMissingBanner(app) : null;

  const catOptions = useMemo(() => catList.map((c) => ({ value: c.id, label: projectCategory(c.name) })), [catList]);

  return (
    <div className="page browse">
      <div className="browse-top">
        <Tabs value={type} onChange={setType} tabs={types} tour="types" />
        <span className="spacer" />
        {type !== 'world' ? <Pills value={source} onChange={setSource} options={SOURCE_OPTIONS()} tour="sources" /> : <span className="muted small">{t('Los mundos solo están en CurseForge')}</span>}
      </div>
      <div className="browse-layout">
        <aside className="browse-filters" data-tour="filters">
          <SearchInput value={query} onChange={setQuery} placeholder={t('Buscar {type}…', { type: types.find((x) => x.value === type) ? types.find((x) => x.value === type).label.toLowerCase() : '' })} />
          <button className={`fav-toggle ${favOnly ? 'on' : ''}`} aria-pressed={favOnly} onClick={() => setFavOnly((v) => !v)}>
            <Icon name="star" size={20} />
            {t('Solo favoritos')}
            {favCount ? <span className="fav-count">{favCount}</span> : null}
          </button>
          <label className="label">{t('Ordenar por')}</label>
          <Select label={t('Ordenar por')} value={sort} onChange={setSort} options={BROWSE_SORTS()} />
          <label className="label">{t('Versión del juego')}</label>
          <Select label={t('Versión del juego')} value={version} onChange={setVersion} options={[{ value: '', label: t('Todas las versiones') }, ...gameVersions.map((v) => ({ value: v, label: v }))]} maxHeight={360} />
          {type === 'mod' || type === 'modpack' ? (
            <>
              <label className="label">{t('Cargador')}</label>
              <Select label={t('Cargador')}
                value={loader}
                onChange={setLoader}
                options={[
                  { value: '', label: t('Cualquiera') },
                  { value: 'fabric', label: 'Fabric' },
                  { value: 'quilt', label: 'Quilt' },
                  { value: 'forge', label: 'Forge' },
                  { value: 'neoforge', label: 'NeoForge' },
                ]}
              />
            </>
          ) : null}
          {catOptions.length ? (
            <>
              <label className="label">{t('Categorías')}</label>
              <div className="cat-list">
                {catOptions.map((c) => (
                  <Checkbox key={c.value} checked={categories.includes(c.value)} onChange={(v) => setCategories((l) => (v ? [...l, c.value] : l.filter((x) => x !== c.value)))} label={c.label} />
                ))}
              </div>
            </>
          ) : null}
        </aside>
        <section className="browse-results">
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
          ) : results.length === 0 && search.down ? (
            <Empty icon="alert" title={t('No se pudo cargar ahora.')}>
              <Button loading={loading} onClick={search.retry}>
                {t('Reintentar')}
              </Button>
            </Empty>
          ) : results.length === 0 ? (
            <Empty icon="search" title={t('Sin resultados')} text={t('Prueba con otras palabras o quita algunos filtros.')} />
          ) : (
            <div className="proj-list">
              {results.map((p) => (
                <ProjectRow
                  key={`${p.source}:${p.id}`}
                  p={p}
                  installed={false}
                  busy={busy.has(`${p.source}:${p.id}`)}
                  actionLabel={p.type === 'modpack' ? t('Instalar') : t('Instalar…')}
                  profile={packProfile(app.instances, p)}
                  onProfile={() => app.navigate({ page: 'instance', id: packProfile(app.instances, p).id })}
                  onInstall={() => install(p, {})}
                  onOpen={() => app.navigate({ page: 'project', source: p.source, id: p.id, alsoOn: p.alsoOn })}
                  onContext={(e) =>
                    projectMenu.show(e, p, {
                      open: () => app.navigate({ page: 'project', source: p.source, id: p.id, alsoOn: p.alsoOn }),
                      install: () => install(p, {}),
                      installLabel: p.type === 'modpack' ? t('Instalar') : t('Instalar…'),
                    })
                  }
                />
              ))}
            </div>
          )}
          {projectMenu.element}
          {!favOnly && results && results.length && hasMore ? (
            <div className="load-more">
              <Button loading={loading} onClick={loadMore}>
                {t('Cargar más')}
              </Button>
            </div>
          ) : null}
          {!favOnly && results && results.length && failed ? <LoadFailed loading={loading} onRetry={loadMore} /> : null}
        </section>
      </div>
    </div>
  );
}
