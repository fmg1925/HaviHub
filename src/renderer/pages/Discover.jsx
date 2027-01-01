// Discover: featured carousel + rows, from CurseForge, Modrinth or both.
import { useEffect, useMemo, useRef, useState } from 'react';
import WhatToPlayDialog from '../dialogs/WhatToPlayDialog.jsx';
import Icon from '../components/Icon.jsx';
import ModNotes from '../components/ModNotes.jsx';
import { Button, Pills, Spinner, Empty, SourceBadge, Tabs } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { shouldAdvance, useLessMotion } from '../lib/motion.js';
import { formatCount, timeAgo } from '../lib/format.js';
import { TYPE_TABS, TYPE_ICON, SOURCE_OPTIONS, useInstaller, cfKeyMissingBanner, ServiceDownNote, useHiddenProjects, useProjectMenu, packProfile } from './browseShared.jsx';
import { MrTabs } from '../modrinth/MrInstance.jsx';
import { SafeImg, probe, isBad, useBrokenImages } from '../lib/images.jsx';
import { cacheGet, cachePut } from '../lib/pageCache.js';

// the project's big picture, unless it is missing or did not load
const picOf = (x) => (x && x.featuredImage && !isBad(x.featuredImage) ? x.featuredImage : null);

// The big pictures, one at a time. Going to the next or the previous one
// (arrows, dots, the pictures at the sides, or every 8 seconds) the picture
// glides over to its side as the new one comes in, and its words follow.
// No picture of its own: its icon whole, over a blurred copy of itself that
// fills the space (used wherever a project's picture is missing)
export function IconArt({ icon, showIcon = true }) {
  useBrokenImages();
  if (!icon || isBad(icon)) return <div className="art-fb empty" aria-hidden />;
  return (
    <div className="art-fb" aria-hidden>
      <div className="art-fb-blur" style={{ backgroundImage: `url("${icon}")` }} />
      {showIcon ? <SafeImg className="art-fb-icon" src={icon} decoding="async" /> : null}
    </div>
  );
}

function Carousel({ items, onOpen, onInstall, onContext, busy }) {
  const app = useApp();
  const [i, setI] = useState(0);
  const [leaving, setLeaving] = useState(null); // { idx, dir, key }
  const timer = useRef(null);
  useBrokenImages();
  const n = items.length;
  const cur = n ? i % n : 0;
  const go = (to, dir) => {
    if (!n || to === cur) return;
    setLeaving({ idx: cur, dir, key: Date.now() });
    setI(to);
  };
  const step = (d) => go((cur + d + n) % n, d > 0 ? 'next' : 'prev');
  // every 8 seconds, counted again after each change by hand; still while the
  // mouse or the keyboard is on it: what is about to be pressed doesn't change
  const less = useLessMotion(app.config);
  const [over, setOver] = useState(false);
  const [inside, setInside] = useState(false);
  const moves = shouldAdvance({ n, held: over || inside, less });
  useEffect(() => {
    clearTimeout(timer.current);
    if (moves) timer.current = setTimeout(() => step(1), 8000);
    return () => clearTimeout(timer.current);
  }, [cur, moves]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the picture changes, or it stops or goes on
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => setLeaving(null), 650);
    return () => clearTimeout(t);
  }, [leaving]);
  // the pictures next to this one, ready before they are wanted
  useEffect(() => {
    for (const d of [0, 1, -1, 2]) {
      const x = items[(cur + d + n) % n];
      if (x) probe(x.featuredImage);
    }
  }, [cur, n]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the picture changes
  if (!n) return null;
  const p = items[cur];
  const prev = items[(cur - 1 + n) % n];
  const next = items[(cur + 1) % n];
  const bg = (x) => (picOf(x) ? `url("${picOf(x)}")` : undefined);
  const slide = (x, cls, key) => (
    <div key={key} className={`carousel-card ${cls}`} style={{ backgroundImage: bg(x) }} onClick={cls.startsWith('leave') ? undefined : () => onOpen(x)} onContextMenu={cls.startsWith('leave') || !onContext ? undefined : (e) => onContext(e, x)} aria-hidden={cls.startsWith('leave') || undefined}>
      {!picOf(x) ? <IconArt icon={x.icon} /> : null}
      <div className="carousel-shade" />
      <div className="carousel-head">
        <SafeImg loading="lazy" decoding="async" src={x.icon} />
        <div>
          <h2>{x.title}</h2>
          <span>{x.author}</span>
        </div>
        <SourceBadge source={x.source} />
      </div>
      <div className="carousel-foot">
        <div className="carousel-text">
          <h3>{x.title}</h3>
          <p>{x.description}</p>
          <div className="carousel-meta">
            <span>
              <Icon name="download" size={16} /> {formatCount(x.downloads)}
            </span>
            <span>
              <Icon name="history" size={16} /> {timeAgo(x.updated)}
            </span>
            <ModNotes item={x} />
          </div>
        </div>
        {packProfile(app.instances, x) ? (
          // a modpack already installed: its profile
          <Button
            size="lg"
            icon="arrowRight"
            tabIndex={cls.startsWith('leave') ? -1 : undefined}
            onClick={(e) => {
              e.stopPropagation();
              app.navigate({ page: 'instance', id: packProfile(app.instances, x).id });
            }}
          >
            {t('Ver perfil')}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="lg"
            icon="download"
            tabIndex={cls.startsWith('leave') ? -1 : undefined}
            loading={busy.has(`${x.source}:${x.id}`)}
            onClick={(e) => {
              e.stopPropagation();
              onInstall(x);
            }}
          >
            {t('Instalar')}
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <div
      className="carousel"
      onMouseEnter={() => setOver(true)}
      onMouseLeave={() => setOver(false)}
      onFocus={(e) => setInside(e.target.matches(':focus-visible'))}
      onBlur={() => setInside(false)}
    >
      <div className="carousel-stage">
        <div key={`p${cur}`} className="carousel-peek left" style={{ backgroundImage: bg(prev) }} onClick={() => step(-1)}>
          {prev && !picOf(prev) ? <IconArt icon={prev.icon} showIcon={false} /> : null}
        </div>
        <div className="carousel-main">
          {leaving && items[leaving.idx] ? slide(items[leaving.idx], `leave ${leaving.dir}`, `l${leaving.key}`) : null}
          {slide(p, leaving ? `enter ${leaving.dir}` : '', `c${cur}`)}
        </div>
        <div key={`n${cur}`} className="carousel-peek right" style={{ backgroundImage: bg(next) }} onClick={() => step(1)}>
          {next && !picOf(next) ? <IconArt icon={next.icon} showIcon={false} /> : null}
        </div>
        {/* above the cards, also while one slides in: a quick second click is
            still an arrow, never the card under it */}
        <button className="carousel-arrow left" onClick={(e) => (e.stopPropagation(), step(-1))} onDoubleClick={(e) => e.stopPropagation()} aria-label={t('Anterior')}>
          <Icon name="chevronLeft" size={30} />
        </button>
        <button className="carousel-arrow right" onClick={(e) => (e.stopPropagation(), step(1))} onDoubleClick={(e) => e.stopPropagation()} aria-label={t('Siguiente')}>
          <Icon name="chevronRight" size={30} />
        </button>
      </div>
      <div className="carousel-dots">
        {items.map((x, k) => (
          <button key={k} className={k === cur ? 'active' : ''} onClick={() => go(k, k > cur ? 'next' : 'prev')} aria-label={x.title} />
        ))}
      </div>
    </div>
  );
}

// A row of cards. On hover a card's picture gets shorter and "Install" appears
// under the name, the way the CurseForge app does it.
function Row({ title, items, onOpen, onInstall, onContext, busy, onMore, mr }) {
  const app = useApp();
  const ref = useRef(null);
  useBrokenImages();
  // learn which pictures are broken (the cards would load them anyway)
  useEffect(() => {
    for (const p of items || []) probe(p.featuredImage);
  }, [items]);
  if (!items || !items.length) return null;
  const scroll = (d) => ref.current && ref.current.scrollBy({ left: d * ref.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <div className="disc-row">
      <div className="disc-row-head">
        <h3>{title}</h3>
        <span className="spacer" />
        {onMore ? (
          <button className={mr ? 'mr-link disc-more-mr' : 'disc-more'} onClick={onMore} data-tour="more">
            {t('Ver más')}
            <Icon name="chevronRight" size={16} />
          </button>
        ) : null}
        <button className="round-btn" onClick={() => scroll(-1)} aria-label={t('Anterior')}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <button className="round-btn" onClick={() => scroll(1)} aria-label={t('Siguiente')}>
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      <div className="disc-row-items" ref={ref}>
        {items.map((p) => {
          const key = `${p.source}:${p.id}`;
          const installing = busy && busy.has(key);
          const profile = packProfile(app.instances, p);
          return (
            <div key={key} className={`disc-card ${installing ? 'installing' : ''}`} role="link" tabIndex={0} onClick={() => onOpen(p)} onContextMenu={onContext ? (e) => onContext(e, p) : undefined} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(p)}>
              <div className="disc-card-img" style={{ backgroundImage: picOf(p) ? `url("${picOf(p)}")` : undefined }}>
                {!picOf(p) && p.icon ? <IconArt icon={p.icon} showIcon={false} /> : null}
                <SafeImg src={p.icon} loading="lazy" fallback={<Icon name="box" size={40} />} />
              </div>
              <div className="disc-card-body">
                <strong>{p.title}</strong>
                <span className="muted small">{p.author}</span>
                <div className="disc-card-meta">
                  <SourceBadge source={p.source} small />
                  <span className="muted small">
                    <Icon name="download" size={14} /> {formatCount(p.downloads)}
                  </span>
                  <ModNotes item={p} compact />
                </div>
              </div>
              <Button
                variant={profile ? undefined : 'primary'}
                className="disc-card-install"
                tabIndex={-1}
                loading={installing}
                onClick={(e) => {
                  e.stopPropagation();
                  if (profile) app.navigate({ page: 'instance', id: profile.id });
                  else onInstall(p);
                }}
              >
                {profile ? t('Ver perfil') : t('Instalar')}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Discover() {
  const app = useApp();
  const source = (app.config && app.config.discoverSource) || 'both';
  const mr = app.config && app.config.layout === 'modrinth';
  const [type, setKind] = useState((app.route && app.route.type) || 'modpack');
  // kept in its place of the history: coming back from a project finds the same kind
  const setType = (v) => {
    setKind(v);
    app.patchRoute({ type: v });
  };
  const [loaded, setData] = useState(null);
  const [again, setAgain] = useState(0);
  const { install, busy } = useInstaller();
  // without the projects the person chose never to see again
  const { visible } = useHiddenProjects();
  const projectMenu = useProjectMenu();
  const data = useMemo(() => (loaded ? { ...loaded, featured: visible(loaded.featured || []), popular: visible(loaded.popular || []), updated: visible(loaded.updated || []), newest: visible(loaded.newest || []) } : loaded), [loaded, visible]);

  useEffect(() => {
    let alive = true;
    // seen before in this session: at once, and loaded again only when old
    const key = `discover:${source}:${type}`;
    const hit = cacheGet(key);
    if (hit) setData(hit.value);
    else setData(null);
    if (hit && hit.fresh) return undefined;
    call('platforms.discover', { source, type })
      .then((d) => {
        if (d && !Object.keys(d.errors || {}).length && (d.featured.length || d.popular.length)) cachePut(key, d);
        if (alive) setData(d);
      })
      .catch((e) => {
        if (alive && !hit) {
          app.showError(e);
          setData({ featured: [], popular: [], updated: [], newest: [], errors: {} });
        }
      });
    return () => {
      alive = false;
    };
  }, [source, type, again]); // eslint-disable-line react-hooks/exhaustive-deps -- app changes with everything: only these ask again

  const open = (p) => app.navigate({ page: 'project', source: p.source, id: p.id, alsoOn: p.alsoOn });
  const ctx = (e, p) => projectMenu.show(e, p, { open: () => open(p), install: () => install(p) });
  const more = (sort) => app.navigate({ page: 'browse', type, sort });
  const cfBanner = data && data.errors && data.errors.curseforge && ['CF_NO_KEY', 'CF_BAD_KEY'].includes(data.errors.curseforge.code) ? cfKeyMissingBanner(app) : null;

  return (
    <div className={`page discover ${mr ? 'mr-discover' : ''}`}>
      <div className="discover-top">
        {/* the same kinds, in the same order, as Explore */}
        {mr ? <MrTabs tour="types" value={type} onChange={setType} tabs={TYPE_TABS().map((x) => ({ ...x, icon: TYPE_ICON[x.value] }))} /> : <Tabs tour="types" value={type} onChange={setType} tabs={TYPE_TABS()} />}
        <span className="spacer" />
        {/* not sure what to play: three questions and modpacks that fit */}
        {type === 'modpack' ? (
          <button type="button" className="wtp-link" onClick={() => app.openDialog(WhatToPlayDialog, {})}>
            <Icon name="sparkle" size={16} />
            {t('¿Qué quiero jugar?')}
          </button>
        ) : null}
        <Pills value={source} onChange={(v) => app.updateConfig({ discoverSource: v })} options={SOURCE_OPTIONS()} tour="sources" />
      </div>
      <ServiceDownNote errors={data && data.errors} />
      {cfBanner && source !== 'modrinth' ? (
        <div className="banner warn">
          <Icon name="alert" size={20} />
          <span>{cfBanner.text}</span>
          <Button size="sm" variant="secondary" onClick={cfBanner.action}>
            {t('Configurar')}
          </Button>
        </div>
      ) : null}
      {!data ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : !data.featured.length && !data.popular.length ? (
        <Empty icon="compass" title={t('No se pudo cargar contenido')}>
          <Button onClick={() => setAgain((n) => n + 1)}>{t('Reintentar')}</Button>
        </Empty>
      ) : (
        <>
          <Carousel items={data.featured} onOpen={open} onInstall={(p) => install(p)} onContext={ctx} busy={busy} />
          {/* "Ver más": Explore, on this kind, in the order the row was made with */}
          <Row title={t('Más descargados')} items={data.popular} onOpen={open} onInstall={(p) => install(p)} onContext={ctx} busy={busy} mr={mr} onMore={() => more('downloads')} />
          <Row title={t('Actualizados recientemente')} items={data.updated} onOpen={open} onInstall={(p) => install(p)} onContext={ctx} busy={busy} mr={mr} onMore={() => more('updated')} />
          <Row title={t('Nuevos')} items={data.newest} onOpen={open} onInstall={(p) => install(p)} onContext={ctx} busy={busy} mr={mr} onMore={() => more('newest')} />
          {projectMenu.element}
          <div className="load-more">
            <Button icon="search" onClick={() => app.navigate({ page: 'browse', type })}>
              {t('Ver todo en Explorar')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
