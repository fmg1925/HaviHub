// Screenshots, and the videos the mods exported, of every instance in one place, grouped by day, with filters
// for instance, group, Minecraft version and date, and the same viewer as
// the instance page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton, Empty, Spinner, Select } from '../components/ui.jsx';
import InstanceImage from '../components/InstanceImage.jsx';
import Lightbox from '../components/Lightbox.jsx';
import { useApp } from '../lib/store.jsx';
import { call, on } from '../lib/api.js';
import { toTrash } from '../lib/trash.js';
import { t, getLocale } from '../lib/i18n.js';
import RefreshButton from '../components/RefreshButton.jsx';
import { formatTime, shotsChange, wholePicture } from '../lib/format.js';
import Icon from '../components/Icon.jsx';

const PAGE = 120;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const monthKey = (ms) => dayKey(ms).slice(0, 7);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// "3 capturas", "1 vídeo" or both
const shotsLabel = ({ shots = 0, videos = 0 }) => {
  const s = shots === 1 ? t('1 captura') : t('{n} capturas', { n: shots });
  const v = videos === 1 ? t('1 vídeo') : t('{n} vídeos', { n: videos });
  return !videos ? s : !shots ? v : t('{a} y {b}', { a: s, b: v });
};
const countOf = (list) => {
  const videos = list.filter((s) => s.video).length;
  return { videos, shots: list.length - videos };
};

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayLabel(ms, locale) {
  const today = startOfToday();
  const key = dayKey(ms);
  if (key === dayKey(today)) return t('Hoy');
  if (key === dayKey(today - 86400000)) return t('Ayer');
  const sameYear = new Date(ms).getFullYear() === new Date().getFullYear();
  return cap(new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) }).format(new Date(ms)));
}

function inRange(ms, range) {
  if (range === 'all') return true;
  const today = startOfToday();
  if (range === 'today') return ms >= today;
  if (range === 'week') return ms >= today - 6 * 86400000;
  if (range === 'month') return ms >= today - 29 * 86400000;
  if (range === 'year') return new Date(ms).getFullYear() === new Date().getFullYear();
  if (range.startsWith('m:')) return monthKey(ms) === range.slice(2);
  return true;
}

// A video in the grid: its first moment (nothing else of it is read), and one
// the page can't play, only its name
function VideoTile({ shot }) {
  const [bad, setBad] = useState(!shot.plays);
  return (
    <>
      {bad ? <span className="gallery-video-name">{shot.name}</span> : <video src={`${shot.url}#t=0.5`} preload="metadata" muted tabIndex={-1} onError={() => setBad(true)} />}
      <span className="gallery-video-mark">
        <Icon name="play" size={26} />
      </span>
    </>
  );
}

// the screenshots, and the videos the mods exported (main/videos.js)
const loadAll = async () => {
  const [shots, videos] = await Promise.all([call('screenshots.all'), call('videos.all').catch(() => [])]);
  return [...shots, ...videos].sort((a, b) => b.mtime - a.mtime);
};

export default function Gallery() {
  const app = useApp();
  const locale = getLocale();
  const [all, setAll] = useState(null);
  const [inst, setInst] = useState(app.route.instanceId || '');
  const [group, setGroup] = useState('');
  const [version, setVersion] = useState('');
  const [range, setRange] = useState('all');
  const [order, setOrder] = useState('new');
  const [kind, setKind] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [view, setView] = useState(-1);
  const sentinel = useRef(null);

  const load = useCallback(
    () =>
      loadAll().then(
        (list) => (setAll(list), list),
        () => (setAll([]), []),
      ),
    [],
  );
  useEffect(() => {
    load();
    // (one that has just been saved out of the game)
    return on('exports:saved', load);
  }, [load]);
  // what a reload found: the new ones, or that nothing changed
  const reload = async () => {
    const before = new Set((all || []).map((s) => s.key));
    const list = await loadAll();
    setAll(list);
    return { added: list.filter((s) => !before.has(s.key)).length, gone: [...before].filter((k) => !list.some((s) => s.key === k)).length };
  };

  const byId = useMemo(() => new Map(app.instances.map((i) => [i.id, i])), [app.instances]);
  // (a video without its profile stays: it is the person's, by its folder's name)
  const shots = useMemo(() => {
    const byName = new Map(app.instances.map((i) => [i.name, i.id]));
    return (all || []).map((s) => (s.video && !byId.has(s.instanceId) ? { ...s, instanceId: byName.get(s.folder) || '' } : s)).filter((s) => s.video || byId.has(s.instanceId));
  }, [all, byId, app.instances]);
  const hasVideos = shots.some((s) => s.video);

  // what the filters can offer: only what has screenshots
  const options = useMemo(() => {
    const count = new Map();
    const versions = new Set();
    const groups = new Set();
    const months = new Set();
    for (const s of shots) {
      months.add(monthKey(s.mtime));
      const i = byId.get(s.instanceId);
      if (!i) continue;
      count.set(s.instanceId, (count.get(s.instanceId) || 0) + 1);
      if (i.mcVersion) versions.add(i.mcVersion);
      if (i.group) groups.add(i.group);
    }
    const insts = [...count.keys()].map((id) => byId.get(id)).sort((a, b) => a.name.localeCompare(b.name));
    return {
      insts: [{ value: '', label: t('Todos los perfiles') }, ...insts.map((i) => ({ value: i.id, label: i.name, hint: String(count.get(i.id)) }))],
      versions: [{ value: '', label: t('Todas las versiones') }, ...[...versions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((v) => ({ value: v, label: `Minecraft ${v}` }))],
      groups: groups.size ? [{ value: '', label: t('Todos los grupos') }, ...[...groups].sort().map((g) => ({ value: g, label: g }))] : null,
      dates: [
        { value: 'all', label: t('Cualquier fecha') },
        { value: 'today', label: t('Hoy') },
        { value: 'week', label: t('Últimos 7 días') },
        { value: 'month', label: t('Últimos 30 días') },
        { value: 'year', label: t('Este año') },
        ...(months.size ? [{ header: true, label: t('Por mes') }] : []),
        ...[...months]
          .sort()
          .reverse()
          .map((m) => ({ value: `m:${m}`, label: cap(new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(`${m}-15T12:00:00`))) })),
      ],
    };
  }, [shots, byId, locale]);

  const filtered = useMemo(() => {
    const list = shots.filter((s) => {
      const i = byId.get(s.instanceId) || {};
      return (!kind || (kind === 'video') === Boolean(s.video)) && (!inst || s.instanceId === inst) && (!group || i.group === group) && (!version || i.mcVersion === version) && inRange(s.mtime, range);
    });
    return order === 'old' ? list.reverse() : list;
  }, [shots, byId, inst, group, version, range, order, kind]);

  useEffect(() => setLimit(PAGE), [inst, group, version, range, order, kind]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return undefined;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((l) => l + PAGE), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [filtered, limit]);

  // days, in the list's order
  const days = useMemo(() => {
    const out = [];
    filtered.slice(0, limit).forEach((s, i) => {
      const key = dayKey(s.mtime);
      if (!out.length || out[out.length - 1].key !== key) out.push({ key, label: dayLabel(s.mtime, locale), items: [] });
      out[out.length - 1].items.push({ s, i });
    });
    return out;
  }, [filtered, limit, locale]);
  const dayCount = useMemo(() => {
    const m = new Map();
    for (const s of filtered) {
      const k = dayKey(s.mtime);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(s);
    }
    return new Map([...m].map(([k, l]) => [k, countOf(l)]));
  }, [filtered]);

  const filtersOn = inst || group || version || kind || range !== 'all';
  const clear = () => {
    setKind('');
    setInst('');
    setGroup('');
    setVersion('');
    setRange('all');
  };

  const remove = async (s) => {
    const ok = await app.confirm({ title: s.video ? t('Eliminar vídeo') : t('Eliminar captura'), message: t('Se moverá a la papelera: {name}', { name: s.name }), confirmLabel: t('Eliminar'), danger: true });
    if (!ok) return;
    try {
      if (!(await toTrash(app, (opts) => (s.video ? call('videos.remove', s.key) : call('screenshots.remove', s.instanceId, s.name, { ...opts, path: s.path }))))) return;
      setAll((list) => list.filter((x) => x.key !== s.key));
      setView((v) => (filtered.length <= 1 ? -1 : Math.min(v, filtered.length - 2)));
    } catch (e) {
      app.showError(e);
    }
  };

  return (
    <div className="page shots-page">
      <div className="toolbar gallery-filters">
        <Select className="gf-inst" icon="layers" value={inst} options={options.insts} onChange={setInst} />
        {options.groups ? <Select className="gf-group" icon="groupGrid" value={group} options={options.groups} onChange={setGroup} /> : null}
        {hasVideos ? (
          <Select
            className="gf-kind"
            icon="video"
            value={kind}
            onChange={setKind}
            options={[
              { value: '', label: t('Fotos y vídeos') },
              { value: 'shot', label: t('Solo capturas') },
              { value: 'video', label: t('Solo vídeos') },
            ]}
          />
        ) : null}
        <Select className="gf-version" icon="tag" value={version} options={options.versions} onChange={setVersion} />
        <Select className="gf-date" icon="calendar" value={range} options={options.dates} onChange={setRange} maxHeight={420} />
        <Select
          className="gf-order"
          icon="sort"
          value={order}
          onChange={setOrder}
          options={[
            { value: 'new', label: t('Más recientes primero') },
            { value: 'old', label: t('Más antiguas primero') },
          ]}
        />
        <span className="spacer" />
        {all ? <span className="muted gallery-count">{filtersOn ? t('{a} de {n}', { a: shotsLabel(countOf(filtered)), n: shots.length }) : shotsLabel(countOf(shots))}</span> : null}
        {inst ? <IconButton icon="folder" title={t('Abrir carpeta de capturas')} onClick={() => call('instances.openFolder', inst, 'screenshots').catch(app.showError)} /> : null}
        <RefreshButton onRefresh={reload} describe={shotsChange} />
      </div>
      {all === null ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : shots.length === 0 ? (
        <Empty icon="camera" title={t('Todavía no tienes capturas')} text={t('Presiona F2 dentro del juego para sacar una.')} />
      ) : filtered.length === 0 ? (
        <Empty icon="filter" title={t('Ninguna captura coincide con estos filtros')}>
          <Button onClick={clear}>{t('Quitar filtros')}</Button>
        </Empty>
      ) : (
        <div className="gallery-days">
          {days.map((d) => (
            <section key={d.key} className="gallery-day">
              <h3 className="gallery-day-head">
                <span>{d.label}</span>
                <span className="gallery-day-count">{shotsLabel(dayCount.get(d.key))}</span>
              </h3>
              <div className="gallery-grid">
                {d.items.map(({ s, i }) => {
                  const instance = byId.get(s.instanceId);
                  return (
                    <button key={s.key} className="gallery-shot" onClick={() => setView(i)} aria-label={`${instance ? instance.name : s.name}, ${formatTime(s.mtime)}`}>
                      {s.video ? <VideoTile shot={s} /> : <img src={s.thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={wholePicture(s.url)} />}
                      <span className="gallery-shot-meta">
                        {instance ? <InstanceImage instance={instance} size={22} className="gallery-shot-inst" /> : null}
                        <span className="gallery-shot-name">{instance ? instance.name : s.folder}</span>
                        <span className="gallery-shot-time">{formatTime(s.mtime)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {limit < filtered.length ? <div ref={sentinel} className="gallery-more" /> : null}
        </div>
      )}
      {view >= 0 && filtered[view] ? (
        <Lightbox
          items={filtered}
          index={view}
          onIndex={setView}
          onClose={() => setView(-1)}
          onDelete={remove}
          head={(s) => {
            const instance = byId.get(s.instanceId);
            if (!instance) return <span className="lightbox-name">{s.name}</span>;
            return (
              <button
                className="lightbox-inst"
                title={t('Abrir perfil')}
                onClick={() => {
                  setView(-1);
                  app.navigate({ page: 'instance', id: s.instanceId, tab: 'screenshots' });
                }}
              >
                <InstanceImage instance={instance} size={28} />
                <span className="lightbox-name">{instance.name}</span>
              </button>
            );
          }}
        />
      ) : null}
    </div>
  );
}
