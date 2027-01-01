// "Tu año en Minecraft": what was played in a year, worked out on this computer
// from the games Havi Hub noted and the games' own logs (main/playlog.js).
import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Empty, Select, Spinner } from '../components/ui.jsx';
import InstanceImage from '../components/InstanceImage.jsx';
import { useApp } from '../lib/store.jsx';
import { call } from '../lib/api.js';
import { getLocale, t } from '../lib/i18n.js';
import { now } from '../lib/clock.js';

const HOUR = 3600 * 1000;
const day = (ms) => new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long' }).format(new Date(ms));
const hoursOf = (ms) => {
  const h = ms / HOUR;
  return h >= 10 ? String(Math.round(h)) : h.toLocaleString(getLocale(), { maximumFractionDigits: 1 });
};
const time = (ms) => (ms < HOUR ? t('{n} min', { n: Math.round(ms / 60000) }) : t('{n} h', { n: hoursOf(ms) }));

// at which hours, in words
function moment(hours) {
  const parts = [
    [t('Madrugador: juegas sobre todo de mañana'), hours.slice(6, 12)],
    [t('De tarde: ahí es cuando más juegas'), hours.slice(12, 20)],
    [t('Nocturno: juegas sobre todo de noche'), [...hours.slice(20), ...hours.slice(0, 1)]],
    [t('De madrugada: cuando todos duermen, tú juegas'), hours.slice(1, 6)],
  ];
  const sum = (l) => l.reduce((a, b) => a + b, 0);
  return parts.reduce((a, b) => (sum(b[1]) > sum(a[1]) ? b : a))[0];
}

export default function YearDialog({ onResolve }) {
  const app = useApp();
  // (in January, the one that has just ended)
  const today = now();
  const [year, setYear] = useState(today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear());
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    setData(null);
    call('year.get', year).then(
      (r) => alive && setData(r),
      (e) => alive && (app.showError(e), setData({ stats: null, years: [] })),
    );
    return () => {
      alive = false;
    };
  }, [year]); // eslint-disable-line react-hooks/exhaustive-deps -- only another year
  const s = data && data.stats;
  const years = data ? [...new Set([year, ...data.years])].sort((a, b) => b - a) : [year];
  const top = s ? Math.max(...s.months) : 1;
  const months = Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat(getLocale(), { month: 'short' }).format(new Date(2026, m, 15)).replace('.', ''));
  const first = s && s.profiles[0];
  const inst = first && app.instances.find((i) => i.id === first.id);
  return (
    <Modal title={t('Tu año en Minecraft')} icon="sparkle" width={720} className="year-modal" onClose={() => onResolve(null)} footer={<><Select label={t('Año')} value={year} onChange={setYear} options={years.map((y) => ({ value: y, label: String(y) }))} /><span className="spacer" /><Button variant="primary" onClick={() => onResolve(null)}>{t('Cerrar')}</Button></>}>
      {!data ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : !s ? (
        <Empty icon="calendar" title={t('No hay partidas de {year}', { year })} text={t('Juega un poco y vuelve: aquí verás tus horas, tus rachas y tu perfil favorito.')} />
      ) : (
        <div className="year">
          <div className="year-hero">
            <span className="year-number">{hoursOf(s.ms)}</span>
            <span className="year-unit">{t('horas en Minecraft')}</span>
            <span className="muted">{s.games === 1 ? t('1 partida en 1 día') : s.days === 1 ? t('{n} partidas en 1 día', { n: s.games }) : t('{n} partidas en {d} días', { n: s.games, d: s.days })}</span>
          </div>
          <div className="year-cards">
            <div className="year-card wide">
              {inst ? <InstanceImage instance={inst} size={64} /> : null}
              <span>
                <small className="muted">{t('Tu favorito')}</small>
                <strong>{first.name}</strong>
                <small>{time(first.ms)}</small>
              </span>
            </div>
            <div className="year-card">
              <small className="muted">{t('Mejor racha')}</small>
              <strong>{s.streak.days === 1 ? t('1 día') : t('{n} días seguidos', { n: s.streak.days })}</strong>
            </div>
            <div className="year-card">
              <small className="muted">{t('Tu día más jugado')}</small>
              <strong>{day(s.bestDay.at)}</strong>
              <small>{time(s.bestDay.ms)}</small>
            </div>
            <div className="year-card">
              <small className="muted">{t('La partida más larga')}</small>
              <strong>{time(s.longest.ms)}</strong>
              <small>{s.longest.name}</small>
            </div>
            <div className="year-card">
              <small className="muted">{t('Capturas')}</small>
              <strong>{data.shots}</strong>
            </div>
          </div>
          <div className="year-months" role="img" aria-label={t('Horas de cada mes')}>
            {s.months.map((ms, m) => (
              <span key={m} data-tip={`${months[m]}: ${time(ms)}`}>
                <i className={ms === top ? 'top' : ''} style={{ height: `${Math.max(ms ? 4 : 1, (ms / top) * 100)}%` }} />
                <small className="muted">{months[m]}</small>
              </span>
            ))}
          </div>
          <p className="year-moment">{moment(s.hours)}</p>
          {s.profiles.length > 1 ? (
            <ol className="year-list">
              {s.profiles.map((p) => (
                <li key={p.id}>
                  <span>{p.name}</span>
                  <i style={{ width: `${(p.ms / s.profiles[0].ms) * 100}%` }} />
                  <small className="muted">{time(p.ms)}</small>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
