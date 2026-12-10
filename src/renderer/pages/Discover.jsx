// Discover: featured carousel + rows, from CurseForge, Modrinth or both.
import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Button, Pills, Spinner, Empty, SourceBadge, Tabs } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatCount, timeAgo } from '../lib/format.js';
import { TYPE_TABS, TYPE_ICON, SOURCE_OPTIONS, useInstaller, cfKeyMissingBanner, ServiceDownNote } from './browseShared.jsx';
import { MrTabs } from '../modrinth/MrInstance.jsx';

// The big pictures, one at a time. Going to the next or the previous one
// (arrows, dots, the pictures at the sides, or every 8 seconds) the picture
// glides over to its side as the new one comes in, and its words follow.
function Carousel({ items, onOpen, onInstall, busy }) {
  const [i, setI] = useState(0);
  const [leaving, setLeaving] = useState(null); // { idx, dir, key }
  const timer = useRef(null);
  const n = items.length;
  const cur = n ? i % n : 0;
  const go = (to, dir) => {
    if (!n || to === cur) return;
    setLeaving({ idx: cur, dir, key: Date.now() });
    setI(to);
  };
  const step = (d) => go((cur + d + n) % n, d > 0 ? 'next' : 'prev');
  // every 8 seconds, counted again after each change by hand
  useEffect(() => {
    clearTimeout(timer.current);
    if (n > 1) timer.current = setTimeout(() => step(1), 8000);
    return () => clearTimeout(timer.current);
  }, [cur, n]);
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => setLeaving(null), 650);
    return () => clearTimeout(t);
  }, [leaving]);
  // the pictures next to this one, ready before they are wanted
  useEffect(() => {
    for (const d of [1, -1, 2]) {
      const x = items[(cur + d + n) % n];
      if (x && x.featuredImage) new Image().src = x.featuredImage;
    }
  }, [cur, n]);
  if (!n) return null;
  const p = items[cur];
  const prev = items[(cur - 1 + n) % n];
  const next = items[(cur + 1) % n];
  const bg = (x) => (x && x.featuredImage ? `url("${x.featuredImage}")` : undefined);
  const slide = (x, cls, key) => (
    <div key={key} className={`carousel-card ${cls}`} style={{ backgroundImage: bg(x) }} onClick={cls.startsWith('leave') ? undefined : () => onOpen(x)} aria-hidden={cls.startsWith('leave') || undefined}>
      <div className="carousel-shade" />
      <div className="carousel-head">
        {x.icon ? <img loading="lazy" decoding="async" src={x.icon} alt="" /> : null}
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
          </div>
        </div>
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
      </div>
    </div>
  );
  return (
    <div className="carousel">
      <div className="carousel-stage">
        <div key={`p${cur}`} className="carousel-peek left" style={{ backgroundImage: bg(prev) }} onClick={() => step(-1)} />
        <div className="carousel-main">
          {leaving && items[leaving.idx] ? slide(items[leaving.idx], `leave ${leaving.dir}`, `l${leaving.key}`) : null}
          {slide(p, leaving ? `enter ${leaving.dir}` : '', `c${cur}`)}
        </div>
        <div key={`n${cur}`} className="carousel-peek right" style={{ backgroundImage: bg(next) }} onClick={() => step(1)} />
        <button className="carousel-arrow left" onClick={() => step(-1)} aria-label={t('Anterior')}>
          <Icon name="chevronLeft" size={22} />
        </button>
        <button className="carousel-arrow right" onClick={() => step(1)} aria-label={t('Siguiente')}>
          <Icon name="chevronRight" size={22} />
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
function Row({ title, items, onOpen, onInstall, busy }) {
  const ref = useRef(null);
  if (!items || !items.length) return null;
  const scroll = (d) => ref.current && ref.current.scrollBy({ left: d * ref.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <div className="disc-row">
      <div className="disc-row-head">
        <h3>{title}</h3>
        <span className="spacer" />
        <button className="round-btn" onClick={() => scroll(-1)}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <button className="round-btn" onClick={() => scroll(1)}>
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      <div className="disc-row-items" ref={ref}>
        {items.map((p) => {
          const key = `${p.source}:${p.id}`;
          const installing = busy && busy.has(key);
          return (
            <div key={key} className={`disc-card ${installing ? 'installing' : ''}`} role="link" tabIndex={0} onClick={() => onOpen(p)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(p)}>
              <div className="disc-card-img" style={{ backgroundImage: p.featuredImage ? `url("${p.featuredImage}")` : undefined }}>
                {p.icon ? <img src={p.icon} alt="" loading="lazy" draggable={false} /> : <Icon name="box" size={40} />}
              </div>
              <div className="disc-card-body">
                <strong>{p.title}</strong>
                <span className="muted small">{p.author}</span>
                <div className="disc-card-meta">
                  <SourceBadge source={p.source} small />
                  <span className="muted small">
                    <Icon name="download" size={14} /> {formatCount(p.downloads)}
                  </span>
                </div>
              </div>
              <Button
                variant="primary"
                className="disc-card-install"
                tabIndex={-1}
                loading={installing}
                onClick={(e) => {
                  e.stopPropagation();
                  onInstall(p);
                }}
              >
                {t('Instalar')}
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
  const [type, setType] = useState((app.route && app.route.type) || 'modpack');
  const [data, setData] = useState(null);
  const { install, busy } = useInstaller();

  useEffect(() => {
    let alive = true;
    setData(null);
    call('platforms.discover', { source, type })
      .then((d) => alive && setData(d))
      .catch((e) => {
        if (alive) {
          app.showError(e);
          setData({ featured: [], popular: [], updated: [], newest: [], errors: {} });
        }
      });
    return () => {
      alive = false;
    };
  }, [source, type]);

  const open = (p) => app.navigate({ page: 'project', source: p.source, id: p.id, alsoOn: p.alsoOn });
  const cfBanner = data && data.errors && data.errors.curseforge && ['CF_NO_KEY', 'CF_BAD_KEY'].includes(data.errors.curseforge.code) ? cfKeyMissingBanner(app) : null;

  return (
    <div className={`page discover ${mr ? 'mr-discover' : ''}`}>
      <div className="discover-top">
        {/* the same kinds, in the same order, as Explore */}
        {mr ? <MrTabs tour="types" value={type} onChange={setType} tabs={TYPE_TABS().map((x) => ({ ...x, icon: TYPE_ICON[x.value] }))} /> : <Tabs tour="types" value={type} onChange={setType} tabs={TYPE_TABS()} />}
        <span className="spacer" />
        <span className="muted">{t('Buscar en:')}</span>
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
        <Empty icon="compass" title={t('No se pudo cargar contenido')} text={data.errors && Object.values(data.errors).map((e) => e.message).join(' · ')} />
      ) : (
        <>
          <Carousel items={data.featured} onOpen={open} onInstall={(p) => install(p)} busy={busy} />
          <Row title={t('Más descargados')} items={data.popular} onOpen={open} onInstall={(p) => install(p)} busy={busy} />
          <Row title={t('Actualizados recientemente')} items={data.updated} onOpen={open} onInstall={(p) => install(p)} busy={busy} />
          <Row title={t('Nuevos')} items={data.newest} onOpen={open} onInstall={(p) => install(p)} busy={busy} />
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
