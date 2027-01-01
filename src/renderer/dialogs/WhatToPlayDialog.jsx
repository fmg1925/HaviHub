// "¿Qué quiero jugar?": three plain questions, then modpacks from Modrinth
// and CurseForge that fit the answers (shared/wtp.js), each with why it fits,
// how proven it is and Instalar. Same dialog in both layouts.
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button, Spinner, Empty } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import TrustMark from '../components/TrustMark.jsx';
import { SafeImg } from '../lib/images.jsx';
import { call } from '../lib/api.js';
import { t } from '../lib/i18n.js';
import { formatCount } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import { useInstaller } from '../pages/browseShared.jsx';
import { pcFromMemory, searchesFor, rank } from '../../shared/wtp.js';

const INTEREST = [
  { id: 'adventure', icon: 'compass', label: () => t('Aventura'), sub: () => t('Explorar, mazmorras y jefes') },
  { id: 'tech', icon: 'engine', label: () => t('Máquinas'), sub: () => t('Fábricas, energía y automatizar todo') },
  { id: 'magic', icon: 'sparkle', label: () => t('Magia'), sub: () => t('Hechizos, rituales y criaturas') },
  { id: 'hard', icon: 'fire', label: () => t('Supervivencia difícil'), sub: () => t('Cada noche es un desafío') },
  { id: 'quests', icon: 'list', label: () => t('Con misiones'), sub: () => t('Una guía de qué hacer después') },
  { id: 'everything', icon: 'layers', label: () => t('De todo un poco'), sub: () => t('Cientos de mods juntos') },
  { id: 'vanilla', icon: 'cube', label: () => t('Como el original'), sub: () => t('Más rápido y más bonito, sin cambiar el juego') },
];
const PC = [
  { id: 'low', icon: 'zap', label: () => t('Gama baja'), sub: () => t('Notebook o PC de oficina') },
  { id: 'mid', icon: 'monitor', label: () => t('Gama media'), sub: () => t('Corre bien juegos actuales') },
  { id: 'high', icon: 'memory', label: () => t('Gama alta'), sub: () => t('Mucha memoria y una buena tarjeta de video') },
];
const WHO = [
  { id: false, icon: 'user', label: () => t('Solo'), sub: () => t('A mi ritmo') },
  { id: true, icon: 'users', label: () => t('Con amigos'), sub: () => t('En un servidor o en red local') },
];
const WHY = {
  light: () => t('Liviano'),
  friends: () => t('Para jugar con amigos'),
};
const whyLabel = (id) => (WHY[id] ? WHY[id]() : (INTEREST.find((i) => i.id === id) || { label: () => '' }).label());
const STEPS = 3;

function Choice({ item, on, onClick, multi }) {
  return (
    <button type="button" className={`wtp-choice${on ? ' on' : ''}`} role={multi ? 'checkbox' : 'radio'} aria-checked={on} onClick={onClick}>
      <span className="wtp-choice-ico">
        <Icon name={item.icon} size={22} />
      </span>
      <span className="wtp-choice-text">
        <strong>{item.label()}</strong>
        <small>{item.sub()}</small>
      </span>
      {on ? <Icon name="checkCircle" size={18} className="wtp-choice-check" /> : null}
    </button>
  );
}

export default function WhatToPlayDialog({ onResolve }) {
  const app = useApp();
  const memory = app.appState ? app.appState.totalMemoryMb : 0;
  const [step, setStep] = useState(0);
  const [interests, setInterests] = useState([]);
  const [pc, setPc] = useState(() => pcFromMemory(memory));
  const [friends, setFriends] = useState(false);
  const [results, setResults] = useState(null);
  const { install } = useInstaller();
  const answers = useMemo(() => ({ interests, pc, friends }), [interests, pc, friends]);
  const source = (app.config && app.config.discoverSource) || 'both';

  useEffect(() => {
    if (step !== STEPS) return undefined;
    let alive = true;
    setResults(null);
    Promise.all(searchesFor(answers).map((s) => call('platforms.search', { ...s, source }).catch(() => ({ hits: [] }))))
      .then((all) => alive && setResults(rank(all.flatMap((r) => r.hits || []), answers).slice(0, 6)))
      .catch(() => alive && setResults([]));
    return () => {
      alive = false;
    };
  }, [step, answers, source]);

  const toggle = (id) => setInterests((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length >= 3 ? [...l.slice(1), id] : [...l, id]));
  const open = (p) => {
    onResolve(null);
    app.navigate({ page: 'project', source: p.source, id: p.id, alsoOn: p.alsoOn });
  };
  const doInstall = (p) => {
    onResolve(p);
    install(p, {});
  };

  const title = [t('¿Qué te gusta hacer?'), t('¿Cómo es tu PC?'), t('¿Con quién vas a jugar?'), t('Esto te puede gustar')][step];
  const can = step !== 0 || interests.length > 0;

  return (
    <Modal
      className="wtp-dialog"
      icon="sparkle"
      width={720}
      title={t('¿Qué quiero jugar?')}
      onClose={() => onResolve(null)}
      footer={
        <>
          {step > 0 ? (
            <Button variant="ghost" icon="arrowLeft" onClick={() => setStep(step - 1)}>
              {step === STEPS ? t('Cambiar respuestas') : t('Atrás')}
            </Button>
          ) : null}
          <span className="spacer" />
          {step < STEPS ? (
            <Button variant="primary" iconRight="arrowRight" disabled={!can} onClick={() => setStep(step + 1)}>
              {step === STEPS - 1 ? t('Ver recomendaciones') : t('Siguiente')}
            </Button>
          ) : (
            <Button
              variant="secondary"
              icon="compass"
              onClick={() => {
                onResolve(null);
                app.navigate({ page: 'browse', type: 'modpack' });
              }}
            >
              {t('Ver todos los modpacks')}
            </Button>
          )}
        </>
      }
    >
      <div className="wtp-head">
        <h3>{title}</h3>
        <span className="wtp-steps" role="img" aria-label={t('Paso {n} de {total}', { n: Math.min(step + 1, STEPS), total: STEPS })}>
          {Array.from({ length: STEPS + 1 }, (_, i) => (
            <i key={i} className={i < step ? 'done' : i === step ? 'now' : ''} />
          ))}
        </span>
      </div>
      {step === 0 ? (
        <>
          <p className="wtp-hint">{t('Elige hasta tres.')}</p>
          <div className="wtp-grid">
            {INTEREST.map((i) => (
              <Choice key={i.id} item={i} multi on={interests.includes(i.id)} onClick={() => toggle(i.id)} />
            ))}
          </div>
        </>
      ) : step === 1 ? (
        <>
          {memory ? <p className="wtp-hint">{t('Tu PC tiene {gb} GB de memoria.', { gb: Math.round(memory / 1024) })}</p> : null}
          <div className="wtp-grid three">
            {PC.map((i) => (
              <Choice key={i.id} item={i} on={pc === i.id} onClick={() => setPc(i.id)} />
            ))}
          </div>
        </>
      ) : step === 2 ? (
        <div className="wtp-grid two">
          {WHO.map((i) => (
            <Choice key={String(i.id)} item={i} on={friends === i.id} onClick={() => setFriends(i.id)} />
          ))}
        </div>
      ) : !results ? (
        <div className="center-spinner">
          <Spinner />
        </div>
      ) : results.length === 0 ? (
        <Empty icon="compass" title={t('No se encontró nada ahora')} text={t('Revisa tu conexión o prueba con otras respuestas.')} />
      ) : (
        <div className="wtp-results">
          {results.map((p) => (
            <div key={`${p.source}:${p.id}`} className="wtp-result">
              <SafeImg className="wtp-icon" src={p.icon} fallback={<span className="wtp-icon placeholder"><Icon name="box" size={26} /></span>} />
              <div className="wtp-main">
                <div className="wtp-title">
                  <button type="button" className="link-btn" onClick={() => open(p)}>
                    {p.title}
                  </button>
                  <TrustMark p={p} />
                </div>
                <p>{p.description}</p>
                <div className="wtp-why">
                  {p.why.map((w) => (
                    <span key={w} className="wtp-tag">
                      {whyLabel(w)}
                    </span>
                  ))}
                  <span className="wtp-downloads">
                    <Icon name="download" size={14} />
                    {formatCount(p.downloads)}
                  </span>
                </div>
              </div>
              <Button variant="primary" size="sm" icon="download" onClick={() => doInstall(p)}>
                {t('Instalar')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
