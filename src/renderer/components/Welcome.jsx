// The first start: a welcome that covers the whole window until Havi Hub is
// ready to use. It asks for the layout alone (the rest comes chosen: what mods
// do is noted in every profile, Havikun's channels load only when opened; both
// in Ajustes → Privacidad), and waits for Minecraft's own files, so the game's
// title and grass block are already there the first time the app behind it
// shows them. No instance is needed: with none, the library asks how to start
// (StartPanel.jsx); with some, the guided tour follows. Its last step
// alone also covers any later start that finds no game files to draw those from.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../lib/store.jsx';
import { call, on } from '../lib/api.js';
import { t, getLocale } from '../lib/i18n.js';
import { brandReady, mcSettled, reloadMcTextures, useMcTextures } from '../lib/mc-textures.js';
import { needsWelcome, WELCOME_DEFAULTS } from '../lib/welcome.js';
import { useDialogFocus } from '../lib/focus.js';
import Icon from './Icon.jsx';
import { Progress, Spinner } from './ui.jsx';
import { Logo } from './Shell.jsx';
import { LayoutChoice } from './LayoutPicker.jsx';

// the steps after the greeting, shown as the bar at the top of each one
const STEPS = ['layout', 'prepare'];

// the welcome's main button (the white one at the end of each step)
function Go({ children, onClick, disabled, loading, icon = 'arrowRight' }) {
  return (
    <button className="lp-go" onClick={onClick} disabled={disabled || loading}>
      {children}
      {loading ? <Spinner size={20} /> : <Icon name={icon} size={20} />}
    </button>
  );
}

const mb = (bytes) => (bytes / 1024 / 1024).toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// The window's own bar: the welcome covers the app's, so it brings one
function WindowBar() {
  const { maximized, appState } = useApp();
  return (
    <div className="titlebar welcome-bar">
      <div className="titlebar-left">
        <Logo size={22} />
        <span className="titlebar-name">Havi Hub</span>
      </div>
      <div className="titlebar-drag" />
      <div className="titlebar-controls">
        {appState && appState.canMinimize === false ? null : (
          <button className="tb-ctl" onClick={() => call('app.window', 'minimize')} title={t('Minimizar')}>
            <Icon name="minimize" size={16} />
          </button>
        )}
        <button className="tb-ctl" onClick={() => call('app.window', 'maximize')} title={maximized ? t('Restaurar') : t('Maximizar')}>
          <Icon name={maximized ? 'restore' : 'maximize'} size={15} />
        </button>
        <button className="tb-ctl tb-close" onClick={() => call('app.window', 'close')} title={t('Cerrar')}>
          <Icon name="x" size={18} />
        </button>
      </div>
    </div>
  );
}

function StepBar({ step }) {
  const at = STEPS.indexOf(step);
  return (
    <div className="welcome-steps" aria-hidden="true">
      {STEPS.map((s, i) => (
        <span key={s} className={i <= at ? 'on' : ''} />
      ))}
    </div>
  );
}

// (nothing was answered about the download: the same as one that failed)
const NOT_ANSWERED = { error: true, canFetch: true };

// Minecraft's own files (its title, its blocks): downloaded once from Mojang
// when the computer has no game yet, or only one from before 1.13. Tried again
// on its own every little while after a failure.
function PrepareStep({ onDone }) {
  useMcTextures();
  const ready = brandReady();
  const [st, setSt] = useState(null);
  useEffect(() => {
    let alive = true;
    call('mc.status')
      .then((s) => alive && setSt(s))
      .catch(() => alive && setSt(NOT_ANSWERED));
    const off = on('mc:fetch', (s) => setSt(s));
    return () => {
      alive = false;
      off();
    };
  }, []);
  useEffect(() => {
    if (ready) onDone();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps -- said once, when it is ready
  // the files are there: one more look at them, and on even if the pictures could
  // not be made from them (a later version of the game may lay them out otherwise;
  // Havi Hub has to open anyway, with its own drawings). The same when they can't
  // be downloaded at all (only in tests kept off the network).
  const filesThere = Boolean(st && (st.ready || !st.canFetch));
  useEffect(() => {
    if (!filesThere || ready) return undefined;
    let alive = true;
    reloadMcTextures().then(() => alive && onDone());
    return () => {
      alive = false;
    };
  }, [filesThere]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the files arrive
  const retry = () => call('mc.fetch').then(setSt).catch(() => setSt({ ...NOT_ANSWERED }));
  const failed = Boolean(st && st.error && !st.active && !st.ready);
  useEffect(() => {
    if (!failed) return undefined;
    const timer = setTimeout(retry, 20000);
    return () => clearTimeout(timer);
  }, [st]); // eslint-disable-line react-hooks/exhaustive-deps -- each new state starts the wait again
  const share = st && st.active && st.total ? Math.min(1, st.received / st.total) : 0;
  return (
    <>
      <h1 id="welcome-title">{t('Preparando Minecraft')}</h1>
      <p className="welcome-lead">{t('Se descargan una sola vez desde Mojang, para mostrar sus bloques e imágenes.')}</p>
      <div className="welcome-download">
        {failed ? (
          <>
            <p className="welcome-error">
              <Icon name="alert" size={18} /> {t('No se pudo descargar Minecraft. Revisa tu internet.')}
            </p>
            <Go icon="refresh" onClick={retry}>
              {t('Reintentar')}
            </Go>
            {/* Havi Hub opens anyway, with its own drawings */}
            <button className="link-btn" onClick={onDone}>
              {t('Entrar sin esperar')}
            </button>
          </>
        ) : (
          <>
            <Progress value={share} indeterminate={!share} />
            <span className="welcome-progress-text">{share ? t('{done} de {total} MB', { done: mb(st.received), total: mb(st.total) }) : t('Conectando con Mojang…')}</span>
          </>
        )}
      </div>
    </>
  );
}

function Welcome({ onDone, only = null }) {
  const app = useApp();
  const [step, setStep] = useState(() => only || 'hello');
  const [layout, setLayout] = useState((app.config && app.config.layout) || 'curseforge');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const box = useRef(null);
  useDialogFocus(box);
  // the button that had the keyboard leaves with its step: the welcome keeps it
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true });
  }, [step]);

  // the tour starts by itself only with profiles to show; with none, the page
  // behind asks how to start (StartPanel), and the tour is a click away there
  const tourPending = !(app.config && app.config.tourDone) && app.instances.length > 0;
  const finish = async () => {
    if (leaving) return;
    setLeaving(true);
    await app.updateConfig({ welcomeDone: true, tourPending }).catch(() => {});
    setTimeout(onDone, 280);
  };
  // The layout chosen, the rest saved as it comes (a choice made before, in
  // Ajustes, stays) and the welcome counted as done: whoever quits while the
  // game's files download gets only that step on the next start. Those files
  // are usually there already (the game was installed, or downloaded while the
  // layout was being chosen): no need to show the last step then.
  const afterLayout = async () => {
    const privacy = (app.config && app.config.privacy) || {};
    const defaults = {};
    if (!privacy.socialAsked) Object.assign(defaults, WELCOME_DEFAULTS.social);
    if (!privacy.activityAsked) Object.assign(defaults, WELCOME_DEFAULTS.activity);
    await app.updateConfig({ privacy: defaults, welcomeDone: true, tourPending }).catch(() => {});
    if (!brandReady()) await reloadMcTextures().catch(() => {});
    if (brandReady()) finish();
    else setStep('prepare');
  };

  let body;
  if (step === 'hello') {
    body = (
      <>
        <Logo size={92} />
        <h1 id="welcome-title">{t('Te damos la bienvenida a Havi Hub')}</h1>
        <p className="welcome-lead">{t('Minecraft Java con los mods y modpacks de CurseForge y Modrinth.')}</p>
        <Go onClick={() => setStep('layout')}>{t('Empezar')}</Go>
      </>
    );
  } else if (step === 'layout') {
    body = (
      <>
        <h1 id="welcome-title">{t('¿Cómo quieres organizar Havi Hub?')}</h1>
        <p className="welcome-lead">{t('Las dos hacen lo mismo. Puedes cambiarlo en Ajustes → Temas.')}</p>
        <LayoutChoice value={layout} onChange={setLayout} />
        <Go
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await app.setLayout(layout);
            await afterLayout();
            setBusy(false);
          }}
        >
          {t('Usar este diseño')}
        </Go>
      </>
    );
  } else {
    body = <PrepareStep onDone={finish} />;
  }

  return createPortal(
    <div ref={box} tabIndex={-1} className={`welcome ${leaving ? 'leaving' : ''}`} role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <WindowBar />
      <div className="welcome-body">
        <div className={`welcome-step welcome-${step}`} key={step}>
          {step === 'hello' || only ? null : <StepBar step={step} />}
          {body}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Decides once per start, when the settings, the instances and the game's files
// are known, whether the welcome is due (or its last step alone); until then a
// new installation shows nothing of the app behind it. `after` (the guided
// tour) only shows once it has decided there is nothing to show, so the tour
// never lands on top of the welcome or of its "Preparando Minecraft" step.
export default function WelcomeGate({ after = null }) {
  const app = useApp();
  useMcTextures();
  const settled = mcSettled();
  const [mode, setMode] = useState(null); // null: not decided yet | 'welcome' | 'prepare' | 'none'
  const deciding = useRef(false);
  useEffect(() => {
    if (mode || deciding.current || !app.config || !app.instancesLoaded || !settled) return;
    deciding.current = true;
    (async () => {
      if (needsWelcome(app.config)) return setMode('welcome');
      if (brandReady()) return setMode('none');
      // no game files to draw the title and the grass block from: wait for them
      const st = await call('mc.status').catch(() => null);
      setMode(st && (st.ready || !st.canFetch) ? 'none' : 'prepare');
    })();
  }, [mode, app.config, app.instancesLoaded, settled]);
  if (mode === 'welcome' || mode === 'prepare') return <Welcome only={mode === 'prepare' ? 'prepare' : null} onDone={() => setMode('none')} />;
  if (mode === null && (!app.config || !app.config.layout || (settled && !brandReady()))) {
    return createPortal(
      <div className="welcome welcome-boot">
        <Spinner size={36} />
      </div>,
      document.body,
    );
  }
  return mode === 'none' ? after : null;
}
