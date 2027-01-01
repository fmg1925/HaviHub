// Settings, laid out like the reference: General (Launcher, Addons, Languages,
// Themes, Privacy, Advanced) and Game Specific (Minecraft, Java, Accounts),
// plus the Prism Launcher options that the reference app doesn't have.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Button, Toggle, Slider, CommitSlider, Select, Input, SearchInput, TextArea, Field, ColorInput, Pills, Progress, NamedBy } from '../components/ui.jsx';
import ImportLaunchersDialog from '../dialogs/ImportLaunchersDialog.jsx';
import SyncProfilesDialog from '../dialogs/SyncProfilesDialog.jsx';
import AddAccountDialog from '../dialogs/AddAccountDialog.jsx';
import { Modal } from '../components/Modal.jsx';
import { timeAgo, formatDate, formatSize, compareVersions, shownName } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';
import { call, platform, on } from '../lib/api.js';
import { t, tm, LANGUAGES, getLanguage } from '../lib/i18n.js';
import EnvVarsEditor from '../components/EnvVarsEditor.jsx';
import Experts from '../components/Experts.jsx';
import MemoryFields from '../components/MemoryFields.jsx';
import LibraryPath from '../components/LibraryPath.jsx';
import { BINDS, CATEGORIES } from '../lib/mckeys.js';
import { UNBOUND } from '../lib/keys.js';
import KeyCapture from '../components/KeyCapture.jsx';
import { PRESETS, PRESET_ORDER, TOKENS, resolvePalette, hasPreset, themeColors } from '../lib/theme.js';
import { LIMITS, inRange } from '../../shared/limits.js';
import { HAVI, MINECRAFT } from '../../shared/gamedefaults.js';
import { AccountAvatar, OfflineAccountButton } from '../components/Shell.jsx';
import { playFireworks, triggerScare, SeasonIcon } from '../components/Seasonal.jsx';
import { LayoutChoice } from '../components/LayoutPicker.jsx';
import { sandboxOn, confirmSandboxOff, NET_HINTS, NET_LABEL, globalNetMode } from '../lib/sandbox.js';
import { gameLanguages } from '../lib/mclang.js';
import { searchSettings } from '../lib/settingsSearch.js';
import { seasonYear, SEASON_THEMES, SEASON_THEMES_MODRINTH } from '../../shared/seasons.js';
import { now } from '../lib/clock.js';
import { SafeImg } from '../lib/images.jsx';
import { exportDiagnostics } from '../lib/actions.js';
import { radio } from '../lib/focus.js';
import { useLessMotion } from '../lib/motion.js';
import JavaArgsWarning from '../components/JavaArgsWarning.jsx';
import ModReviewSection from '../components/ModReviewSection.jsx';
import { ACTIVITY_TEXT, ACTIVITY_NEEDS } from '../lib/activityText.js';

const truthy = (v) => v === true || v === 'true';

const NAV = [
  { group: () => t('General') },
  { id: 'launcher', icon: 'settings', label: () => t('Launcher') },
  { id: 'addons', icon: 'puzzle', label: () => t('Addons') },
  { id: 'downloads', icon: 'download', label: () => t('Descargas') },
  { id: 'languages', icon: 'language', label: () => t('Idiomas') },
  { id: 'themes', icon: 'palette', label: () => t('Temas') },
  { id: 'privacy', icon: 'shield', label: () => t('Privacidad') },
  { id: 'advanced', icon: 'sliders', label: () => t('Avanzado') },
  { group: () => t('Del juego') },
  { id: 'minecraft', icon: 'cube', label: () => 'Minecraft' },
  { id: 'java', icon: 'java', label: () => t('Java y memoria') },
  { id: 'accounts', icon: 'users', label: () => t('Cuentas') },
];

const TOKEN_LABEL = () => ({
  accent: t('Color destacado'),
  accentText: t('Texto sobre el color destacado'),
  bg: t('Fondo principal'),
  titlebar: t('Barra de título'),
  sidebar: t('Barra lateral'),
  sidebarActive: t('Juego seleccionado (barra lateral)'),
  surface: t('Tarjetas y paneles'),
  surface2: t('Menús, campos y encabezados'),
  surface3: t('Bajo el mouse o activo'),
  border: t('Bordes y separadores'),
  text: t('Texto principal'),
  text2: t('Texto secundario'),
  textMuted: t('Texto tenue'),
  success: t('Éxito'),
  warning: t('Advertencia'),
  danger: t('Peligro'),
  info: t('Información'),
  logTime: t('Log: hora e hilo'),
  logWarn: t('Log: advertencias'),
  logError: t('Log: errores'),
});

const GROUP_LABEL = () => ({ accent: t('Destacado'), surfaces: t('Fondos y paneles'), text: t('Texto'), status: t('Estados'), logs: t('Logs') });

// The Microsoft app for the sign-in: Havi Hub's, or the person's own ID.
// Microsoft's page names the registered app that asks for permission.
function MicrosoftAppSection() {
  const app = useApp();
  const saved = (app.config && app.config.msaClientId) || '';
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const clean = value.trim().toLowerCase();
  const valid = clean === '' || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(clean);
  return (
    <Section
      title={t('Inicio de sesión de Microsoft')}
      desc={t('Solo si registraste tu propia aplicación en Microsoft y Mojang la aprobó. Vacío: se usa la de Havi Hub.')}
    >
      <div className="row">
        <Input className="grow" aria-label={t('Inicio de sesión de Microsoft')} value={value} onChange={(e) => setValue(e.target.value)} maxLength={36} placeholder="00000000-0000-0000-0000-000000000000" />
        <Button
          variant="primary"
          disabled={!valid || clean === saved}
          onClick={async () => {
            try {
              await app.updateConfig({ msaClientId: clean });
              app.toast(clean ? t('ID guardado. Vuelve a agregar tus cuentas de Microsoft para usarlo.') : t('Se usará la aplicación de Havi Hub. Vuelve a agregar tus cuentas de Microsoft.'), { type: 'success' });
              app.refreshAccounts();
            } catch (e) {
              app.showError(e);
            }
          }}
        >
          {t('Guardar')}
        </Button>
      </div>
      {!valid ? <p className="field-error">{t('El ID tiene este formato: 8-4-4-4-12 letras (a-f) y números.')}</p> : null}
    </Section>
  );
}

// Open-source notices: the programs Havi Hub is built with, and their licenses
function LicensesDialog({ onResolve }) {
  // what is bundled inside the app, with its license (written by the build: scripts/build.mjs)
  const [bundled, setBundled] = useState(null);
  // the license text on show: Havi Hub's own (GPL-3.0) or the third-party ones
  const [shown, setShown] = useState(null); // { which: 'havi' | 'third', text }
  useEffect(() => {
    let alive = true;
    fetch('licenses.json')
      .then((r) => r.json())
      .then((list) => alive && setBundled(Array.isArray(list) ? list : []))
      .catch(() => alive && setBundled([]));
    return () => {
      alive = false;
    };
  }, []);
  const show = (which) => {
    if (shown && shown.which === which) return setShown(null);
    fetch(which === 'havi' ? 'LICENSE.txt' : 'THIRD-PARTY-NOTICES.txt')
      .then((r) => r.text())
      .then((text) => setShown({ which, text }))
      .catch(() => setShown({ which, text: t('No se pudieron leer los textos.') }));
  };
  const rows = [
    ['Electron (Chromium, Node.js)', 'MIT', ''],
    ...(bundled || []).map((x) => [x.name, x.license, x.version]),
    [t('Motor de juego: basado en Prism Launcher (de sus colaboradores), con el nombre y el ícono de Havi Hub'), 'GPL-3.0', ''],
  ];
  return (
    <Modal
      title={t('Licencias de código abierto')}
      icon="file"
      onClose={() => onResolve(null)}
      width={600}
      footer={
        <Button variant="primary" onClick={() => onResolve(null)}>
          {t('Cerrar')}
        </Button>
      }
    >
      <div className="stack">
        <div className="own-license">
          <strong>Havi Hub © 2026 Havikun</strong>
          <p>{t('Havi Hub es software libre: puedes usarlo, compartirlo y modificarlo según la licencia GNU GPL 3.0. Viene sin ninguna garantía.')}</p>
          <div>
            <Button variant="secondary" size="sm" icon="file" onClick={() => show('havi')}>
              {shown && shown.which === 'havi' ? t('Ocultar la licencia') : t('Ver la licencia de Havi Hub')}
            </Button>
          </div>
          {shown && shown.which === 'havi' ? <pre className="license-texts">{shown.text}</pre> : null}
        </div>
        <p className="muted">{t('Hecho con estos programas de código abierto.')}</p>
        <div className="licenses">
          {rows.map(([name, license, version]) => (
            <div key={name} className="license-row">
              <span>
                {name}
                {version ? <span className="muted"> {version}</span> : null}
              </span>
              <span className="muted">{license}</span>
            </div>
          ))}
        </div>
        <div>
          <Button variant="secondary" size="sm" icon="file" onClick={() => show('third')}>
            {shown && shown.which === 'third' ? t('Ocultar los textos completos') : t('Ver los textos completos de las licencias')}
          </Button>
        </div>
        {shown && shown.which === 'third' ? <pre className="license-texts">{shown.text}</pre> : null}
        <p className="muted">
          {t('El código del motor de juego:')}{' '}
          <button className="link-btn" onClick={() => call('app.openExternal', 'https://github.com/PrismLauncher/PrismLauncher')}>
            github.com/PrismLauncher/PrismLauncher
          </button>
          {'. '}
          {t('Havi Hub no es Prism Launcher ni está respaldado por ese proyecto.')}
        </p>
        <p className="muted">{t('Los logos de CurseForge, Modrinth y las redes son marcas de sus dueños. Minecraft es una marca de Mojang AB. Havi Hub no está afiliado a ninguno.')}</p>
        <p className="muted">{t('NO ES UN PRODUCTO OFICIAL DE MINECRAFT. NO ESTÁ APROBADO POR MOJANG NI MICROSOFT, NI ASOCIADO CON ELLOS.')}</p>
      </div>
    </Modal>
  );
}

// The profiles that use environment variables of their own: the engine gives
// them those instead of the general ones above, so they are listed here
function EnvOverrides() {
  const app = useApp();
  const [list, setList] = useState(null);
  useEffect(() => {
    let alive = true;
    call('instances.envOverrides')
      .then((l) => alive && setList(l || []))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [app.instances]);
  if (!list || !list.length) return null;
  return (
    <div className="env-overrides">
      <p className="muted">{t('Estos perfiles usan sus propias variables, no las de arriba:')}</p>
      {list.map((p) => (
        <div key={p.id} className="env-override">
          <Icon name="cube" size={18} />
          <button className="env-override-name" onClick={() => app.navigate({ page: 'instance', id: p.id })}>
            {p.name}
          </button>
          <span className="muted">{p.count === 1 ? t('1 variable') : t('{n} variables', { n: p.count })}</span>
          <span className="spacer" />
          <Button
            size="sm"
            onClick={async () => {
              try {
                await call('instances.useGlobalEnv', p.id);
                setList((l) => l.filter((x) => x.id !== p.id));
                app.toast(t('{name} ahora usa las variables generales.', { name: p.name }), { type: 'success' });
              } catch (e) {
                app.showError(e);
              }
            }}
          >
            {t('Usar las generales')}
          </Button>
        </div>
      ))}
    </div>
  );
}

function Section({ title, tag, children, desc }) {
  const id = useId();
  return (
    <section className="set-section">
      {title ? (
        <h3 id={id}>
          {title}
          {tag ? <span className="exp-tag">{tag}</span> : null}
        </h3>
      ) : null}
      {desc ? <p className="muted set-desc">{desc}</p> : null}
      {title ? <NamedBy id={id}>{children}</NamedBy> : children}
    </section>
  );
}

// "Interface size": changing the zoom while the thumb is being dragged moves
// the slider under the pointer, so the new size is applied when it is let go.
function ScaleSlider({ value, onCommit }) {
  const [draft, setDraft] = useState(null);
  const shown = draft === null ? Number(value) || 100 : draft;
  return (
    <div className="scale-slider">
      <Slider
        value={shown}
        min={75}
        max={150}
        step={5}
        format={(v) => `${v}%`}
        onChange={setDraft}
        onCommit={(v) => {
          setDraft(null);
          if (v !== (Number(value) || 100)) onCommit(v);
        }}
      />
      {draft !== null && draft !== (Number(value) || 100) ? <span className="muted small scale-hint">{t('Se aplica al soltar')}</span> : null}
    </div>
  );
}

// Every Minecraft control. Only the keys you change are written to options.txt
function KeyBindings({ keys, onSet }) {
  const lang = getLanguage();
  const eff = (b) => keys[b.id] || b.def;
  const byKey = new Map();
  for (const b of BINDS) {
    const k = eff(b);
    if (!k || k === UNBOUND || b.cat === 'debug') continue;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(b);
  }
  return CATEGORIES.map((cat) => (
    <div key={cat.id} className="keys-cat">
      <h5 className="keys-cat-title">{cat[lang]}</h5>
      {BINDS.filter((b) => b.cat === cat.id).map((b) => {
        const others = b.cat === 'debug' ? [] : (byKey.get(eff(b)) || []).filter((o) => o !== b);
        return (
          <Field
            key={b.id}
            className="key-field"
            label={
              <>
                {b[lang]}
                {b.since ? <span className="key-since">{b.since}+</span> : null}
              </>
            }
          >
            <KeyCapture value={keys[b.id] || ''} def={b.def} conflict={others.map((o) => o[lang]).join(', ')} onChange={(v) => onSet(b.id, v)} />
            <button className="icon-btn" data-tip={t('Volver a la tecla original')} aria-label={t('Restablecer')} disabled={!keys[b.id]} onClick={() => onSet(b.id, '')}>
              <Icon name="history" size={22} />
            </button>
          </Field>
        );
      })}
    </div>
  ));
}

// What Havi Hub does when a game starts: one choice (stays, minimizes, hides
// in the tray until the game closes, or closes)
function LaunchBehavior({ config, cset, canMinimize = true }) {
  // (where the desktop can't minimize, the tray does it: app/away.js)
  const mode = config.closeOnLaunch ? 'close' : config.trayOnLaunch || (config.minimizeOnLaunch && !canMinimize) ? 'tray' : config.minimizeOnLaunch ? 'minimize' : 'none';
  const hint =
    mode === 'tray'
      ? t('Se esconde junto al reloj y vuelve al cerrar el juego, o con un clic en su ícono.')
      : mode === 'minimize'
        ? t('Se minimiza cuando el juego se abre y vuelve al cerrarlo.')
        : undefined;
  return (
    <Field label={t('Havi Hub')} hint={hint}>
      <Select
        value={mode}
        onChange={(v) => cset({ minimizeOnLaunch: v === 'minimize', trayOnLaunch: v === 'tray', closeOnLaunch: v === 'close' })}
        options={[
          { value: 'none', label: t('Sigue abierto') },
          ...(canMinimize ? [{ value: 'minimize', label: t('Se minimiza') }] : []),
          { value: 'tray', label: t('Se esconde junto al reloj hasta que cierres el juego') },
          { value: 'close', label: t('Se cierra') },
        ]}
      />
    </Field>
  );
}

// A setting of the page just opened: scrolled to and lit. One that isn't there
// now (it depends on another): what it is under
async function showSetting(content, { name, title }) {
  const find = (text) => [...content.current.querySelectorAll('h1, h3, h4, .field-label > span, .label, .season-text strong')].find((el) => el.textContent.trim() === text || (el.tagName === 'H3' && el.firstChild && el.firstChild.textContent === text));
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 50));
    if (!content.current) return;
    const el = find(name) || (i > 10 && title && find(title));
    if (!el) continue;
    const closed = el.closest('details:not([open])');
    if (closed) {
      closed.open = true;
      await new Promise((r) => setTimeout(r, 50)); // (drawn before it is measured)
    }
    const box = el.closest('.field, .season-sub, .season-row') || el;
    box.scrollIntoView({ block: 'center' });
    box.classList.remove('found-setting');
    void box.offsetWidth; // (again from the start)
    box.classList.add('found-setting');
    setTimeout(() => box.classList.remove('found-setting'), 2200);
    return;
  }
}

export default function Settings() {
  const app = useApp();
  const { route, config, appState } = app;
  const section = route.section || 'launcher';
  const [prism, setPrism] = useState(null);
  const [javas, setJavas] = useState(null);
  const contentRef = useRef(null);

  const prismDir = appState && appState.prism.dataDir;
  useEffect(() => {
    call('prism.getSettings').then(setPrism).catch(() => setPrism({}));
  }, [prismDir]);
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [section]);

  const pget = (k, def = '') => (prism && k in prism && prism[k] !== null ? prism[k] : def);
  const pbool = (k, def = false) => (prism && k in prism ? truthy(prism[k]) : def);
  const pset = async (k, raw) => {
    const v = inRange(k, raw);
    setPrism((p) => ({ ...p, [k]: v }));
    try {
      await call('prism.setSettings', { [k]: v });
    } catch (e) {
      app.showError(e);
    }
  };
  const psetMany = async (patch) => {
    setPrism((p) => ({ ...p, ...patch }));
    try {
      await call('prism.setSettings', patch);
    } catch (e) {
      app.showError(e);
    }
  };
  const cset = (patch) => app.updateConfig(patch).catch(app.showError);
  const igd = (config && config.inGameDefaults) || {};
  const setIgd = (patch) => cset({ inGameDefaults: patch });

  // the search box: the setting chosen is shown on its page, lit for a moment
  const [looking, setLooking] = useState('');
  const pageName = (id) => (NAV.find((n) => n.id === id) || { label: () => '' }).label();
  const results = looking.trim() ? searchSettings(looking, { pages: NAV.filter((n) => n.id).map((n) => [n.id, n.label()]), platform }) : null;
  const goTo = (r) => {
    app.patchRoute({ section: r.section });
    showSetting(contentRef, r);
  };
  const gameLangs = useMemo(() => gameLanguages(), [app.langVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- their names are in Havi Hub's language
  const maxMem = Math.max(2048, Math.floor(((appState && appState.totalMemoryMb) || 8192) / 256) * 256);

  const close = () => {
    const prev = app.history.stack.slice(0, app.history.index).reverse().find((r) => r.page !== 'settings');
    app.navigate(prev || { page: 'library' });
  };

  return (
    <div className="settings">
      <nav className="settings-nav">
        <h2>{t('Ajustes')}</h2>
        <SearchInput className="settings-search" value={looking} onChange={setLooking} placeholder={t('Buscar un ajuste…')} onEnter={() => results && results[0] && goTo(results[0])} />
        {results ? (
          <div className="settings-results" role="list">
            {results.length ? null : <p className="muted small">{t('Ningún ajuste se llama así.')}</p>}
            {results.map((r) => (
              <button key={`${r.section} ${r.name}`} role="listitem" className="settings-result" onClick={() => goTo(r)}>
                <strong>{r.name}</strong>
                <small className="muted">{[pageName(r.section), r.title].filter((x) => x && x !== r.name).join(' › ')}</small>
              </button>
            ))}
          </div>
        ) : null}
        {results ? null : NAV.map((n, i) =>
          n.group ? (
            <div key={`g${i}`} className="settings-group">
              {n.group()}
            </div>
          ) : (
            <button key={n.id} aria-current={section === n.id ? 'page' : undefined} className={`settings-item ${section === n.id ? 'active' : ''}`} onClick={() => app.patchRoute({ section: n.id })} data-tour={`settings-${n.id}`}>
              <Icon name={n.icon} size={22} />
              {n.label()}
            </button>
          ),
        )}
        <span className="spacer" />
        <div className="settings-version muted">
          v. {appState ? appState.version : ''}
          {appState && appState.installKind === 'installed' ? ` · ${t('instalada')}` : ''}
          {appState && appState.installKind === 'portable' ? ` · ${t('portable')}` : ''}
          <button className="link-btn settings-licenses" onClick={() => app.openDialog(LicensesDialog)}>
            {t('Licencias')}
          </button>
        </div>
      </nav>
      <div className="settings-content" ref={contentRef}>
        <button className="settings-close icon-btn" onClick={close} title={t('Cerrar')}>
          <Icon name="x" size={24} />
        </button>
        <div className="settings-inner">
          {section === 'launcher' ? <LauncherSection app={app} pget={pget} pbool={pbool} pset={pset} cset={cset} /> : null}

          {section === 'addons' ? (
            <>
              <h1>{t('Addons')}</h1>
              <Section title={t('Dónde buscar')}>
                <Pills
                  value={config.discoverSource}
                  onChange={(v) => cset({ discoverSource: v })}
                  options={[
                    { value: 'both', label: t('Ambos') },
                    { value: 'modrinth', label: 'Modrinth', logo: 'modrinth' },
                    { value: 'curseforge', label: 'CurseForge', logo: 'curseforge' },
                  ]}
                />
              </Section>
              <Section
                title={t('API key de CurseForge')}
                desc={
                  appState.cfBuiltin
                    ? t('Ya trae una API key de CurseForge. Si pegas la tuya, se usa esa.')
                    : t('CurseForge pide una API key para buscar y descargar. Es gratis: créala en console.curseforge.com y pégala aquí.')
                }
              >
                <ApiKeyInput value={config.curseforgeApiKey} onSave={(v) => cset({ curseforgeApiKey: v.trim() })} />
                <div className="row">
                  <Button variant="secondary" icon="external" onClick={() => call('app.openExternal', 'https://console.curseforge.com/')}>
                    {t('Abrir consola de CurseForge')}
                  </Button>
                  {appState.cfKeySource ? (
                    <span className="ok-text">
                      <Icon name="checkCircle" size={18} />{' '}
                      {appState.cfKeySource === 'prism' ? t('Usando la API key que pusiste en el motor') : appState.cfKeySource === 'builtin' ? t('Usando la API key que trae Havi Hub') : t('API key guardada')}
                    </span>
                  ) : (
                    <span className="warn-text">
                      <Icon name="alert" size={18} /> {config.curseforgeMirror !== false ? t('Sin API key: puedes buscar en CurseForge, pero no descargar') : t('Sin API key: solo se usará Modrinth')}
                    </span>
                  )}
                </div>
                <Field label={t('Sin API key, buscar en CurseForge con otro servicio')} hint={t('La búsqueda pasa por Curse Tools (api.curse.tools) o, si no responde, por MCIM (mod.mcimirror.top). Son servicios de la comunidad, no de CurseForge.')}>
                  <Toggle checked={config.curseforgeMirror !== false} onChange={(v) => cset({ curseforgeMirror: v })} />
                </Field>
              </Section>
              <Section title={t('Token de Modrinth (opcional)')} desc={t('Solo hace falta para ver proyectos privados o no publicados.')}>
                <ApiKeyInput value={pget('ModrinthToken', '')} onSave={(v) => pset('ModrinthToken', v.trim())} placeholder="mrp_…" />
              </Section>
              <HiddenProjectsSection app={app} config={config} />
            </>
          ) : null}

          {section === 'languages' ? (
            <>
              <h1>{t('Idiomas')}</h1>
              <Section title={t('Idioma de Havi Hub')}>
                <div className="lang-list">
                  {LANGUAGES.map((l) => (
                    <button key={l.id || 'auto'} className={`lang-item ${config.language === l.id ? 'active' : ''}`} onClick={() => cset({ language: l.id })}>
                      <span className="radio" />
                      {l.id === '' ? t('Automático (sistema)') : l.name}
                    </button>
                  ))}
                </div>
              </Section>
              <Section title={t('Idioma del juego para perfiles nuevos')}>
                <Select
                  value={igd.lang || ''}
                  onChange={(v) => setIgd({ lang: v })}
                  options={gameLangs}
                  search={t('Buscar un idioma…')}
                  maxHeight={400}
                />
              </Section>
            </>
          ) : null}

          {section === 'downloads' ? <DownloadsPage app={app} config={config} cset={cset} pget={pget} pbool={pbool} pset={pset} /> : null}
          {section === 'themes' ? <ThemeSection app={app} config={config} cset={cset} /> : null}

          {section === 'privacy' ? (
            <>
              <h1>{t('Privacidad')}</h1>
              <Section desc={`${t('No se recopila nada: tus cuentas, perfiles y ajustes quedan en tu PC. Solo hay conexión con Microsoft y Mojang (cuentas, skins y el juego), Modrinth y CurseForge (buscar y descargar; sin API key, CurseForge se consulta con otro servicio: Curse Tools o MCIM), GitHub y Prism Launcher (el motor, las versiones nuevas de Havi Hub y, una vez al día, los avisos sobre mods), Adoptium (Java), Fabric, Forge y los otros cargadores, los servidores que agregas, Discord (lo que juegas y las invitaciones, con la dirección de tu servidor o mundo en LAN), mclo.gs (los logs que subes) y las redes de Havikun en Inicio.')} ${t('Las imágenes de una descripción se cargan desde el sitio donde las puso su autor, que ve tu IP como cualquier página web.')}`}>
                <button className="link-btn" onClick={() => call('app.openExternal', 'https://havihub.github.io/privacy/')}>
                  {t('Ver la política de privacidad')}
                </button>
              </Section>
              {/* Havikun's channels: loading them is on by default; turned off, they
                  stay on the Home page and load only when one is opened. Hidden, they
                  leave the Home page, and nothing connects to them */}
              <Section title={t('Redes de Havikun en Inicio')} desc={t('Sus últimos videos, si está en vivo y sus links. Así lo apoyas gratis.')}>
                <Field label={t('Ocultarlas de Inicio')} hint={t('No se muestran ni se conectan a nada. El botón de Ko-fi sigue en Ayuda.')}>
                  <Toggle checked={Boolean(config.privacy.socialHidden)} onChange={(v) => cset({ privacy: { socialHidden: v } })} />
                </Field>
                {config.privacy.socialHidden ? null : (
                  <>
                    <Field label={t('Cargarlas automáticamente')} hint={t('Se conecta a YouTube, Twitch y Linktree (y a X, Instagram y TikTok si las abres), que ven tu IP como cualquier página web.')}>
                      <Toggle checked={config.privacy.socialAutoload !== false} onChange={(v) => cset({ privacy: { socialAutoload: v, socialAsked: true } })} />
                    </Field>
                  </>
                )}
              </Section>
              <SandboxSection app={app} config={config} cset={cset} />
              {/* what mods do, in every profile (activity.js): each profile can
                  still turn it off in its Seguridad tab */}
              <Section title={t('Vigilar lo que hacen los mods')} desc={ACTIVITY_TEXT()}>
                <Field label={t('En todos los perfiles con mods')} hint={`${t('Cada perfil puede apagarlo en Avanzado → Seguridad.')} ${ACTIVITY_NEEDS()}`}>
                  <Toggle checked={Boolean(config.privacy.activityAll)} onChange={(v) => cset({ privacy: { activityAll: v, activityAsked: true } })} />
                </Field>
              </Section>
              {/* the accounts' sessions, encrypted while no game is open (prism/accountvault.js) */}
              <Section title={t('Cuentas')} desc={t('Tus sesiones quedan cifradas mientras no juegas. Si alguien copia la carpeta, no le sirven.')}>
                <Field label={t('Proteger las sesiones con cifrado')} hint={(appState && appState.accountsProtection) === 'unavailable' ? t('Tu PC no tiene un llavero del sistema (GNOME Keyring o KWallet), así que se guardan sin cifrar.') : (appState && appState.accountsProtection) === 'other-folder' ? t('No se puede en la carpeta que usas ahora: puede ser de otro launcher, que las lee sin cifrar.') : undefined}>
                  <Toggle checked={config.privacy.sealAccounts !== false} onChange={(v) => cset({ privacy: { sealAccounts: v } })} />
                </Field>
              </Section>
              <ModReviewSection />
              <DiscordSection app={app} config={config} cset={cset} />
              <Section title={t('Modo streamer')}>
                <Field label={t('Ocultar las direcciones IP de los servidores')} hint={t('En el menú Jugar verás 2*.***.**.151 en vez de la IP')}>
                  <Toggle checked={config.privacy.maskServerIps !== false} onChange={(v) => cset({ privacy: { maskServerIps: v } })} />
                </Field>
                <Field label={t('Ocultar el nombre de la cuenta')}>
                  <Toggle checked={Boolean(config.privacy.streamerMode)} onChange={(v) => cset({ privacy: { streamerMode: v } })} />
                </Field>
              </Section>
              <Section title={t('Tiempo de juego')}>
                <Field label={t('Registrar el tiempo jugado')}>
                  <Toggle checked={pbool('RecordGameTime', true)} onChange={(v) => pset('RecordGameTime', v)} />
                </Field>
                <Field label={t('Mostrar el tiempo jugado')}>
                  <Toggle checked={pbool('ShowGameTime', true)} onChange={(v) => pset('ShowGameTime', v)} />
                </Field>
              </Section>
            </>
          ) : null}

          {section === 'advanced' ? <AdvancedSection app={app} pget={pget} pbool={pbool} pset={pset} /> : null}

          {section === 'minecraft' ? (
            <>
              <h1>Minecraft</h1>
              <Section title={t('Ajustes del juego por defecto')} desc={t('Van a todos tus perfiles al jugar. Lo que cambies dentro del juego se mantiene.')}>
                <Field label={t('Personalizar los ajustes del juego')}>
                  <Toggle checked={igd.enabled} onChange={(v) => setIgd({ enabled: v })} />
                </Field>
                {/* inert: nor with the keyboard (React 18 needs the empty text) */}
                <div className={igd.enabled ? '' : 'disabled-block'} inert={igd.enabled ? undefined : ''}>
                  <h4 className="set-sub">{t('Video')}</h4>
                  <Field label={t('Pantalla completa')}>
                    <Toggle checked={igd.fullscreen || igd.forceFullscreen} disabled={igd.forceFullscreen} onChange={(v) => setIgd({ fullscreen: v })} />
                  </Field>
                  <Field label={t('Siempre en pantalla completa')} hint={t('Útil en Hyprland, Sway y otros escritorios en mosaico.')}>
                    <Toggle checked={Boolean(igd.forceFullscreen)} onChange={(v) => setIgd(v ? { forceFullscreen: true, fullscreen: true } : { forceFullscreen: false })} />
                  </Field>
                  <Field label={t('Balanceo de cámara al caminar')}>
                    <Toggle checked={igd.bobView} onChange={(v) => setIgd({ bobView: v })} />
                  </Field>
                  <Field label={t('Tamaño de la interfaz del juego')}>
                    <CommitSlider value={igd.guiScale} min={0} max={6} format={(v) => (v === 0 ? t('Auto') : v)} onCommit={(v) => setIgd({ guiScale: v })} />
                  </Field>
                  <Field label={t('Brillo')}>
                    <CommitSlider value={Math.round(igd.gamma * 100)} min={0} max={100} format={(v) => (v === 0 ? t('Oscuro') : v === 100 ? t('Brillante') : `${v}%`)} onCommit={(v) => setIgd({ gamma: v / 100 })} />
                  </Field>
                  <Field
                    label={
                      <>
                        {t('Distancia de renderizado')}
                        {igd.renderDistance > 12 ? <Icon name="alert" size={18} className="warn-icon" title={t('Una distancia alta puede bajar mucho los FPS')} /> : null}
                      </>
                    }
                  >
                    <CommitSlider value={igd.renderDistance} min={2} max={32} onCommit={(v) => setIgd({ renderDistance: v })} />
                  </Field>
                  <Field label={t('Campo de visión (FOV)')}>
                    <CommitSlider value={igd.fov} min={30} max={110} format={(v) => (v === 70 ? t('Normal') : v === 110 ? 'Quake Pro' : v)} onCommit={(v) => setIgd({ fov: v })} />
                  </Field>
                  <h4 className="set-sub">{t('Controles')}</h4>
                  <Field label={t('Salto automático')}>
                    <Toggle checked={igd.autoJump} onChange={(v) => setIgd({ autoJump: v })} />
                  </Field>
                  <Field label={t('Invertir mouse')}>
                    <Toggle checked={igd.invertYMouse} onChange={(v) => setIgd({ invertYMouse: v })} />
                  </Field>
                  <Field label={t('Sensibilidad del mouse')}>
                    {/* as Minecraft shows it: 0 to 200 %, 100 % by default (the setting keeps half of it, like options.txt) */}
                    <CommitSlider value={Math.round(Number(igd.mouseSensitivity) * 2)} min={0} max={200} format={(v) => (v === 0 ? t('*bostezo*') : v === 200 ? t('¡¡¡HIPERVELOZ!!!') : `${v}%`)} onCommit={(v) => setIgd({ mouseSensitivity: v / 2 })} />
                  </Field>
                  <h4 className="set-sub">{t('Sonido')}</h4>
                  {[
                    ['master', t('Volumen general')],
                    ['music', t('Música')],
                    ['record', t('Tocadiscos y bloques musicales')],
                    ['weather', t('Clima')],
                    ['block', t('Bloques')],
                    ['hostile', t('Criaturas hostiles')],
                    ['neutral', t('Criaturas pacíficas')],
                    ['player', t('Jugadores')],
                    ['ambient', t('Ambiente')],
                    ['voice', t('Voz y narración')],
                  ].map(([k, l]) => (
                    <Field key={k} label={l}>
                      <CommitSlider value={(igd.sound || {})[k] ?? 100} min={0} max={100} onCommit={(v) => setIgd({ sound: { [k]: v } })} />
                    </Field>
                  ))}
                  <h4 className="set-sub">{t('Teclas')}</h4>
                  <p className="muted small keys-intro">{t('Haz clic en una tecla y presiona la nueva, o un botón del mouse. Esc la deja sin asignar.')}</p>
                  <KeyBindings keys={igd.keys || {}} onSet={(id, v) => setIgd({ keys: { [id]: v } })} />
                  <div className="row keys-apply">
                    <Button
                      variant="secondary"
                      icon="update"
                      onClick={async () => {
                        const ok = await app.confirm({ title: t('Aplicar las teclas a todos los perfiles'), message: t('Cierra el juego antes.'), confirmLabel: t('Aplicar') });
                        if (!ok) return;
                        try {
                          const r = await call('instances.applyKeys');
                          app.toast(r.count === 1 ? t('Teclas aplicadas en 1 perfil') : t('Teclas aplicadas en {n} perfiles', { n: r.count }), { type: 'success' });
                        } catch (e) {
                          app.showError(e);
                        }
                      }}
                    >
                      {t('Aplicar las teclas a todos los perfiles')}
                    </Button>
                  </div>
                  {/* (the keys are the person's own: only "Volver a los de Minecraft" clears them) */}
                  <div className="row end">
                    <Button variant="outline" data-tip={t('Pantalla completa, brillo al máximo, FOV 90, 16 chunks y sin música')} onClick={() => app.setConfigKey('inGameDefaults', { ...HAVI, keys: igd.keys || {}, lang: igd.lang || '' })}>
                      {t('Usar los ajustes de Havi')}
                    </Button>
                    <Button
                      variant="outline"
                      data-tip={t('Los que trae Minecraft')}
                      onClick={() => app.setConfigKey('inGameDefaults', { ...MINECRAFT, lang: igd.lang || '' })}
                    >
                      {t('Volver a los de Minecraft')}
                    </Button>
                  </div>
                </div>
              </Section>
              <SharedGameSettings app={app} config={config} cset={cset} />
              <Section title={t('Tamaño de la ventana del juego')}>
                <div className="radio-rows" role="radiogroup" aria-label={t('Tamaño de la ventana del juego')}>
                  <div className={`radio-row ${pbool('LaunchMaximized') ? 'active' : ''}`} {...radio(pbool('LaunchMaximized'), () => pset('LaunchMaximized', true))} onClick={() => pset('LaunchMaximized', true)}>
                    <span className="radio" />
                    {t('Ventana maximizada, del tamaño de la pantalla')}
                  </div>
                  <div className={`radio-row ${!pbool('LaunchMaximized') ? 'active' : ''}`} {...radio(!pbool('LaunchMaximized'), () => pset('LaunchMaximized', false))} onClick={() => pset('LaunchMaximized', false)}>
                    <span className="radio" />
                    {t('Elegir el tamaño')}
                  </div>
                </div>
                <div className="row res-row">
                  <div className="stack grow">
                    <span className="label">{t('Ancho')}</span>
                    <Input type="number" aria-label={t('Ancho')} disabled={pbool('LaunchMaximized')} value={pget('MinecraftWinWidth', 854)} onChange={(e) => setPrism((p) => ({ ...p, MinecraftWinWidth: e.target.value }))} onBlur={(e) => pset('MinecraftWinWidth', inRange('MinecraftWinWidth', e.target.value) || 854)} />
                  </div>
                  <div className="stack grow">
                    <span className="label">{t('Alto')}</span>
                    <Input type="number" aria-label={t('Alto')} disabled={pbool('LaunchMaximized')} value={pget('MinecraftWinHeight', 480)} onChange={(e) => setPrism((p) => ({ ...p, MinecraftWinHeight: e.target.value }))} onBlur={(e) => pset('MinecraftWinHeight', inRange('MinecraftWinHeight', e.target.value) || 480)} />
                  </div>
                </div>
              </Section>
              <Section title={t('Consola del juego')}>
                <Field label={t('Abrir la consola al iniciar el juego')}>
                  <Toggle checked={pbool('ShowConsole')} onChange={(v) => pset('ShowConsole', v)} />
                </Field>
                <Field label={t('Cerrar la consola al terminar de jugar')}>
                  <Toggle checked={pbool('AutoCloseConsole')} onChange={(v) => pset('AutoCloseConsole', v)} />
                </Field>
              </Section>
            </>
          ) : null}

          {section === 'java' ? (
            <>
              <h1>{t('Java y memoria')}</h1>
              <Section title={t('Memoria asignada')} desc={t('Cada perfil puede tener la suya en sus opciones.')}>
                <MemoryFields
                  max={Number(pget('MaxMemAlloc', 4096))}
                  min={Number(pget('MinMemAlloc', 512))}
                  limit={maxMem}
                  onChange={(m) => setPrism((p) => ({ ...p, MaxMemAlloc: m.max, MinMemAlloc: m.min }))}
                  onCommit={(m) => psetMany({ MaxMemAlloc: m.max, MinMemAlloc: m.min })}
                />
                {Number(pget('MaxMemAlloc', 4096)) > maxMem * 0.75 ? (
                  <p className="warn-text">
                    <Icon name="alert" size={16} /> {t('Es casi toda la RAM de tu PC: el juego y el sistema pueden ir lentos.')}
                  </p>
                ) : null}
                <Field label={t('Avisar si la memoria es muy baja')}>
                  <Toggle checked={pbool('LowMemWarning', true)} onChange={(v) => pset('LowMemWarning', v)} />
                </Field>
              </Section>
              <Section title={t('Versiones de Java')}>
                <Field label={t('Usar la Java que pide cada versión de Minecraft')} hint={t('Recomendado')}>
                  <Toggle checked={pbool('AutomaticJavaSwitch', true)} onChange={(v) => pset('AutomaticJavaSwitch', v)} />
                </Field>
                <Field label={t('Descargar Java automáticamente si falta')} hint={t('Eclipse Temurin (Adoptium), la versión que necesite cada perfil')}>
                  <Toggle checked={config.autoJava !== false && pbool('AutomaticJavaDownload', true)} onChange={(v) => (cset({ autoJava: v }), pset('AutomaticJavaDownload', v))} />
                </Field>
                <Field label={t('Usar Java aunque no sea compatible')}>
                  <Toggle checked={pbool('IgnoreJavaCompatibility')} onChange={(v) => pset('IgnoreJavaCompatibility', v)} />
                </Field>
                <span className="label">{t('Java por defecto')}</span>
                <div className="row">
                  <CommitInput className="grow" mono label={t('Java por defecto')} value={pget('JavaPath', '')} placeholder={t('Automático')} onCommit={(v) => pset('JavaPath', v)} />
                  <Button variant="outline" icon="search" onClick={async () => setJavas(await call('prism.findJava'))}>
                    {t('Detectar')}
                  </Button>
                  <Button
                    variant="outline"
                    icon="folderOpen"
                    title={t('Elegir…')}
                    aria-label={t('Elegir…')}
                    onClick={async () => {
                      const f = await call('app.pickFiles', { filters: platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : undefined });
                      if (f[0]) pset('JavaPath', f[0]);
                    }}
                  />
                </div>
                {javas ? (
                  <div className="java-list">
                    {javas.length === 0 ? <p className="muted">{t('No tienes Java instalada. Se puede descargar sola.')}</p> : null}
                    {javas.map((j) => (
                      <button key={j.path} className={`java-item ${pget('JavaPath') === j.path ? 'active' : ''}`} onClick={() => pset('JavaPath', j.path)}>
                        <span className="java-major">Java {j.major || '?'}</span>
                        <span className="grow">
                          <strong>{j.vendor || t('Desconocido')}</strong> <span className="muted">{j.version}</span>
                          <small className="muted mono">{j.path}</small>
                        </span>
                        {pget('JavaPath') === j.path ? <Icon name="check" size={18} /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </Section>
              <Section title={t('Versiones antiguas')}>
                <Field label={t('Arreglar skins y sonidos')}>
                  <Toggle checked={pbool('OnlineFixes')} onChange={(v) => pset('OnlineFixes', v)} />
                </Field>
              </Section>
              {platform === 'linux' ? (
                <Section title={t('Rendimiento (Linux)')}>
                  <Field label="Feral GameMode">
                    <Toggle checked={pbool('EnableFeralGamemode')} onChange={(v) => pset('EnableFeralGamemode', v)} />
                  </Field>
                  <Field label="MangoHud">
                    <Toggle checked={pbool('EnableMangoHud')} onChange={(v) => pset('EnableMangoHud', v)} />
                  </Field>
                  <Field label={t('Usar la tarjeta de video dedicada')}>
                    <Toggle checked={pbool('UseDiscreteGpu')} onChange={(v) => pset('UseDiscreteGpu', v)} />
                  </Field>
                  <Field label="Zink (OpenGL → Vulkan)">
                    <Toggle checked={pbool('UseZink')} onChange={(v) => pset('UseZink', v)} />
                  </Field>
                </Section>
              ) : null}
              <Experts
                what={t('Argumentos de Java, comandos, variables de entorno y librerías.')}
                inUse={Boolean(pget('JvmArgs') || pget('PreLaunchCommand') || pget('WrapperCommand') || pget('PostExitCommand') || pbool('UseNativeGLFW') || pbool('UseNativeOpenAL') || (pget('Env') && pget('Env') !== '{}'))}
              >
                <Section title={t('Argumentos de Java para todos los perfiles')}>
                  <CommitInput mono area value={pget('JvmArgs', '')} placeholder={t('Ejemplo: -XX:+UseG1GC')} onCommit={(v) => pset('JvmArgs', v)} />
                  <JavaArgsWarning args={pget('JvmArgs', '')} />
                </Section>
                <Section title={t('Comandos personalizados')} desc={t('Variables disponibles: $INST_NAME, $INST_ID, $INST_DIR, $INST_MC_DIR, $INST_JAVA, $INST_JAVA_ARGS')}>
                  <span className="label">{t('Antes de iniciar')}</span>
                  <CommitInput mono label={t('Antes de iniciar')} value={pget('PreLaunchCommand')} onCommit={(v) => pset('PreLaunchCommand', v)} />
                  <span className="label">{t('Comando que abre el juego (wrapper)')}</span>
                  <CommitInput mono label={t('Comando que abre el juego (wrapper)')} value={pget('WrapperCommand')} onCommit={(v) => pset('WrapperCommand', v)} />
                  <span className="label">{t('Después de cerrar')}</span>
                  <CommitInput mono label={t('Después de cerrar')} value={pget('PostExitCommand')} onCommit={(v) => pset('PostExitCommand', v)} />
                </Section>
                <Section title={t('Variables de entorno')} desc={t('Cada perfil puede tener las suyas en sus opciones.')}>
                  <EnvVarsEditor lazy value={pget('Env', '{}')} onChange={(text) => pset('Env', text)} />
                  <EnvOverrides />
                </Section>
                <Section title={t('Ventana y sonido (GLFW y OpenAL)')}>
                  <Field label={t('Usar el GLFW de tu sistema (ventana)')}>
                    <Toggle checked={pbool('UseNativeGLFW')} onChange={(v) => pset('UseNativeGLFW', v)} />
                  </Field>
                  <LibraryPath label={t('Dónde está GLFW')} value={pget('CustomGLFWPath', '')} disabled={!pbool('UseNativeGLFW')} onChange={(v) => pset('CustomGLFWPath', v)} />
                  <Field label={t('Usar el OpenAL de tu sistema (sonido)')}>
                    <Toggle checked={pbool('UseNativeOpenAL')} onChange={(v) => pset('UseNativeOpenAL', v)} />
                  </Field>
                  <LibraryPath label={t('Dónde está OpenAL')} value={pget('CustomOpenALPath', '')} disabled={!pbool('UseNativeOpenAL')} onChange={(v) => pset('CustomOpenALPath', v)} />
                </Section>
              </Experts>
            </>
          ) : null}

          {section === 'accounts' ? <AccountsSection app={app} /> : null}
        </div>
      </div>
    </div>
  );
}

// "Mismos ajustes en todos los perfiles" (main/sharedsettings.js)
function SharedGameSettings({ app, config, cset }) {
  const sgs = (config && config.sharedGameSettings) || {};
  const [sum, setSum] = useState(null);
  useEffect(() => {
    if (!sgs.enabled) return undefined;
    const load = () => call('sharedSettings.summary').then(setSum).catch(() => {});
    load();
    return on('sharedsettings:changed', load);
  }, [sgs.enabled]);
  const set = (patch) => cset({ sharedGameSettings: patch });
  const shared = sum && {
    o: sum.options === 1 ? t('1 ajuste') : t('{n} ajustes', { n: sum.options }),
    s: sum.servers === 1 ? t('1 servidor') : t('{n} servidores', { n: sum.servers }),
  };
  return (
    <Section title={t('Mismos ajustes en todos los perfiles')} desc={t('Lo que cambies en el juego (video, controles, sonido…) pasa a todos tus perfiles.')}>
      <Field label={t('Llevar los ajustes del juego a todos los perfiles')}>
        <Toggle checked={Boolean(sgs.enabled)} onChange={(v) => set({ enabled: v })} />
      </Field>
      <div className={sgs.enabled ? '' : 'disabled-block'} inert={sgs.enabled ? undefined : ''}>
        <Field label={t('Opciones y teclas')} hint={t('Los resource packs de cada perfil no cambian.')}>
          <Toggle checked={sgs.options !== false} disabled={!sgs.enabled} onChange={(v) => set({ options: v })} />
        </Field>
        <Field label={t('Lista de servidores')} hint={t('La primera vez, cada perfil suma sus servidores a la lista.')}>
          <Toggle checked={sgs.servers !== false} disabled={!sgs.enabled} onChange={(v) => set({ servers: v })} />
        </Field>
        {sgs.enabled && sum ? (
          <p className="muted shared-sum">
            {sum.profiles > 1 ? t('{n} perfiles comparten {o} y {s}.', { n: sum.profiles, ...shared }) : sum.profiles ? t('Listo: {o} y {s}. Pasan a tus otros perfiles al abrirlos.', shared) : t('Empieza la próxima vez que juegues.')}
          </p>
        ) : null}
        <p className="muted">{t('Un perfil puede usar los suyos en Opciones del perfil → Opciones del juego.')}</p>
      </div>
    </Section>
  );
}

// (its limit is a path's: every use is a path, a command or an address)
function CommitInput({ value, onCommit, mono, area, className = '', placeholder, maxLength = LIMITS.path, label }) {
  const name = label ? { 'aria-label': label } : {}; // (in a Field or a Section, theirs)
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  // going away with it just typed (the window closed by a click beside it): kept too
  const last = useRef(null);
  last.current = v !== (value || '') ? () => onCommit(v) : null;
  useEffect(() => () => last.current && last.current(), []);
  if (area) return <TextArea {...name} className={`${mono ? 'mono' : ''} ${className}`} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v !== (value || '') && onCommit(v)} />;
  return <Input {...name} className={`${mono ? 'mono' : ''} ${className}`} value={v} maxLength={maxLength} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v !== (value || '') && onCommit(v)} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />;
}

function ApiKeyInput({ value, onSave, placeholder }) {
  const [v, setV] = useState(value || '');
  const [show, setShow] = useState(false);
  useEffect(() => setV(value || ''), [value]);
  return (
    <div className="row">
      <Input className="grow mono" type={show ? 'text' : 'password'} value={v} placeholder={placeholder || '$2a$10$…'} onChange={(e) => setV(e.target.value)} right={<button className="icon-btn" aria-label={show ? t('Ocultar') : t('Mostrar')} onClick={() => setShow((s) => !s)}><Icon name={show ? 'eyeOff' : 'eye'} size={18} /></button>} />
      <Button variant="primary" disabled={v === (value || '')} onClick={() => onSave(v)}>
        {t('Guardar')}
      </Button>
    </div>
  );
}

// Havi Hub's own version (main/appupdate.js): whether there is a newer one, and
// the way to it
function AppUpdate({ app }) {
  const st = app.updateStatus;
  const [busy, setBusy] = useState(false);
  if (!st || st.mode === 'none') return null; // run from the source code
  const look = async () => {
    setBusy(true);
    try {
      const r = await call('update.check');
      // (a newer one is on the card, with its button)
      if (r && r.error) app.toast(tm(r.error), { type: 'error' });
      else if (!r || r.newer || r.ready) return;
      else app.toast(r.published ? t('Ya tienes la última versión de Havi Hub ({v})', { v: r.version }) : t('Todavía no hay versiones publicadas de Havi Hub.'), { type: r.published ? 'success' : 'info' });
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy(false);
    }
  };
  const working = busy || st.working;
  let line;
  if (st.holding) line = t('La versión {v} se instalará cuando cierres el juego.', { v: st.holding });
  else if (st.downloading) line = t('Descargando Havi Hub {v}…', { v: st.downloading });
  else if (st.newer) line = t('Versión {v} (hay una nueva: {n})', { v: st.version, n: st.latest });
  else if (st.ready) line = t('La versión {v} está lista: reinicia Havi Hub para usarla.', { v: st.ready });
  else line = st.latest ? t('Versión {v} · al día', { v: st.version }) : t('Versión {v}', { v: st.version });
  const notes = [st.lastCheck ? t('Última revisión: {when}', { when: timeAgo(st.lastCheck) }) : '', st.error ? tm(st.error) : ''];
  return (
    <>
      <div className="engine-card app-update">
        <Icon name="download" size={30} />
        <div className="engine-main">
          <strong>{t('Havi Hub')}</strong>
          <span role="status">{line}</span>
          <small>{notes.filter(Boolean).join(' · ')}</small>
          {st.downloading && !st.holding ? <Progress value={st.progress} indeterminate={!st.progress} className="engine-progress" /> : null}
        </div>
        <Button variant="secondary" icon="refresh" loading={working} aria-label={t('Buscar actualización de Havi Hub')} onClick={look}>
          {t('Buscar actualización')}
        </Button>
        {st.newer ? (
          <Button variant="primary" icon={st.mode === 'auto' ? 'download' : 'external'} disabled={working} onClick={() => (st.mode === 'auto' ? app.askUpdate({ version: st.latest, start: true }) : call('app.openExternal', st.page).catch(app.showError))}>
            {st.mode === 'auto' ? t('Actualizar a {v}', { v: st.latest }) : t('Ver la descarga')}
          </Button>
        ) : st.ready ? (
          <Button variant="primary" disabled={working || app.running.size > 0} data-tip={app.running.size > 0 ? t('Cierra el juego antes de reiniciar Havi Hub.') : undefined} onClick={() => call('update.restart').catch(app.showError)}>
            {t('Reiniciar ahora')}
          </Button>
        ) : null}
      </div>
      {st.locked ? (
        <p className="muted small">
          {st.forEveryone
            ? t('Esta copia es para todos los usuarios del PC. Para actualizarla, abre el AppImage nuevo y repite "Instalar para todos".')
            : t('Esta carpeta no deja reemplazar el archivo. Muévelo a una carpeta tuya y ábrelo desde ahí para poder actualizar.')}
        </p>
      ) : null}
    </>
  );
}

function AppUpdateNotice({ app }) {
  const st = app.updateStatus;
  if (!st || st.mode === 'none') return null;
  return (
    <Field label={t('Avisarme de las versiones nuevas')} hint={t('Nunca mientras juegas, y no se instala nada sin preguntarte.')}>
      <Toggle checked={app.config.appUpdateCheck !== false} onChange={(v) => call('update.setLook', v).catch(app.showError)} />
    </Field>
  );
}

// a newer engine than the one in use (or than the one waiting for the game to close)
const isNewer = (st) => Boolean(st.latest && st.version && compareVersions(st.latest, st.pending || st.version) > 0);

// children: what goes between its card and its settings
function EngineStatus({ app, children }) {
  const st = app.engineStatus || (app.appState && app.appState.engine) || {};
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);
  const check = async () => {
    if (busy.current) return; // one search at a time: one notice
    busy.current = true;
    setChecking(true);
    try {
      const r = await call('engine.check');
      if (r && r.error) app.toast(t(r.error), { type: 'error' });
      else if (r && !r.autoUpdate && isNewer(r)) app.toast(t('Hay una versión nueva del motor: {v}', { v: r.latest }), { type: 'success' });
      else app.toast(r && r.version && r.latest && r.version === r.latest ? t('El motor está al día (versión {v})', { v: r.version }) : t('Buscando y descargando la versión nueva…'), { type: 'success' });
    } catch (e) {
      app.showError(e);
    } finally {
      busy.current = false;
      setChecking(false);
    }
  };
  const [changing, setChanging] = useState(false);
  const use = async (version) => {
    setChanging(true);
    try {
      const r = await call('engine.setVersion', version);
      app.toast(r.pending ? t('El motor {v} se activará cuando cierres el juego', { v: r.pending }) : t('Ahora se usa el motor {v}', { v: r.version }), { type: 'success' });
    } catch (e) {
      app.showError(e);
    } finally {
      setChanging(false);
    }
  };
  const working = st.installing || changing;
  const auto = app.config.engineAutoUpdate !== false;
  let line;
  if (st.custom) line = t('Usando un motor personalizado: {p}', { p: st.custom });
  else if (st.installing) line = t('Descargando el motor de juego {v}…', { v: st.installingVersion || st.latest || '' });
  else if (st.pending) line = t('El motor {v} se activará cuando cierres el juego', { v: st.pending });
  else if (st.version) line = st.latest && st.latest !== st.version ? t('Motor {v} (hay una versión nueva: {n})', { v: st.version, n: st.latest }) : t('Motor {v} · al día', { v: st.version });
  else line = st.supported === false ? t('No hay un motor descargable para tu sistema: elige uno en Avanzado.') : t('Se descargará la primera vez que juegues.');
  return (
    <>
      <div className="engine-card">
        <Icon name="engine" size={30} />
        <div className="engine-main">
          <strong>{t('Motor de juego')}</strong>
          <span>{line}</span>
          <small>
            {[st.lastCheck ? t('Última revisión: {when}', { when: timeAgo(st.lastCheck) }) : '', st.error ? t(st.error) : ''].filter(Boolean).join(' · ')}
          </small>
          {st.installing ? <Progress value={st.progress} indeterminate={!st.progress} className="engine-progress" /> : null}
        </div>
        {!st.custom ? (
          <Button variant="secondary" icon="refresh" loading={checking || st.checking} disabled={working} onClick={check}>
            {t('Buscar actualización')}
          </Button>
        ) : null}
        {!st.custom && !auto && isNewer(st) ? (
          <Button variant="primary" icon="download" disabled={working} onClick={() => use(st.latest)}>
            {t('Actualizar a {v}', { v: st.latest })}
          </Button>
        ) : null}
      </div>
      {children}
      {!st.custom && st.supported !== false ? (
        <>
          <Field label={t('Actualizar el motor automáticamente')} hint={t('Al abrir Havi Hub y cada 6 horas. Apagado, lo actualizas tú.')}>
            <Toggle checked={auto} onChange={(v) => call('engine.setAutoUpdate', v).catch(app.showError)} />
          </Field>
          <EngineVersion st={st} working={working} onUse={use} />
        </>
      ) : null}
    </>
  );
}

// Another version of the engine, older ones too. The list is asked for only
// when it is opened; without internet it has the ones on this computer.
function EngineVersion({ st, working, onUse }) {
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState('');
  const current = st.pending || st.version;
  const load = async () => {
    setLoading(true);
    const r = await call('engine.versions').catch((e) => ({ items: [], error: e.message }));
    setList(r);
    setLoading(false);
  };
  const options = ((list && list.items) || []).map((v) => ({ value: v.version, label: [v.version, v.date ? formatDate(v.date) : '', v.version === current ? t('en uso') : v.installed ? t('en este PC') : ''].filter(Boolean).join(' · ') }));
  return (
    <>
      <Field label={t('Versión del motor')} hint={t('Al elegir una versión, se apagan las actualizaciones automáticas para que se quede.')}>
        {list ? (
          <div className="row engine-version">
            <Select value={picked || current} options={options} onChange={setPicked} disabled={working} />
            <Button variant="primary" loading={working} disabled={!picked || picked === current} onClick={() => onUse(picked)}>
              {t('Usar esta versión')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" loading={loading} onClick={load}>
            {t('Cambiar versión…')}
          </Button>
        )}
      </Field>
      {list && list.error ? <p className="muted small">{t('{error} Solo ves las versiones que ya tienes descargadas.', { error: t(list.error) })}</p> : null}
    </>
  );
}

// Synced profiles (Prism Launcher, CurseForge and Modrinth): a short list and
// the one button that manages all of them
function SyncSummary({ app }) {
  const groups = ((app.config && app.config.sync) || {}).groups || [];
  const share = app.appState && app.appState.sharing;
  return (
    <>
      {groups.length || (share && share.enabled) ? (
        <div className="sync-summary">
          {share && share.enabled ? (
            <div className={`sync-summary-row ${share.missing ? 'warn' : ''}`}>
              <Icon name={share.missing ? 'alert' : 'link'} size={18} />
              <strong>{t('Todos los perfiles')}</strong>
              <span className="muted">{share.missing ? t('No encuentro la carpeta de Prism Launcher ({dir}). Por ahora se usa la de Havi Hub.', { dir: share.prismDir }) : 'Prism Launcher'}</span>
            </div>
          ) : null}
          {groups.map((g) => (
            <div key={g.id} className="sync-summary-row">
              <Icon name="link" size={18} />
              <strong>{g.name}</strong>
              <span className="muted">{g.members.map((m) => m.label).join(', ')}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="row">
        <Button variant="secondary" icon="link" onClick={() => app.openDialog(SyncProfilesDialog, {}).then(() => app.refreshState())}>
          {t('Sincronizar perfiles…')}
        </Button>
      </div>
    </>
  );
}

function LauncherSection({ app, pget, pbool, pset, cset }) {
  const { appState, config } = app;
  return (
    <>
      <h1>{t('Launcher')}</h1>
      <Section title={t('Havi Hub')}>
        <AppUpdate app={app} />
        <EngineStatus app={app}>
          <AppUpdateNotice app={app} />
        </EngineStatus>
        <span className="label">{t('Carpeta de datos de Havi Hub')}</span>
        <div className="row">
          <Input aria-label={t('Carpeta de datos de Havi Hub')} className="grow" value={appState.prism.dataDir || ''} readOnly />
          <Button variant="outline" onClick={() => call('app.openDataDir').catch(app.showError)}>
            {t('Abrir')}
          </Button>
        </div>
        <div className="row">
          <Button variant="secondary" icon="import" onClick={() => app.openDialog(ImportLaunchersDialog, {})}>
            {t('Importar desde otro launcher…')}
          </Button>
        </div>
      </Section>
      <Section title={t('Sincronizar perfiles')} tag={t('EXPERIMENTAL')} desc={t('Los mismos mundos, mods y ajustes en Havi Hub, Prism Launcher, CurseForge y Modrinth. Cada launcher conserva sus cuentas.')}>
        <SyncSummary app={app} />
      </Section>
      <Section title={t('Comportamiento')}>
        <h4 className="set-sub">{t('Al cerrar la ventana')}</h4>
        <Field label={t('Al cerrar con la X, dejar Havi Hub abierto junto al reloj')} hint={t('Queda abierto junto al reloj. Para salir del todo: clic derecho en su ícono → Salir de Havi Hub.')}>
          <Toggle checked={config.closeToTray === true} onChange={(v) => cset({ closeToTray: v })} />
        </Field>
        <Field label={t('Liberar memoria mientras está escondido junto al reloj')} hint={t('Después de un minuto escondido, libera su memoria para el juego. Las descargas siguen.')}>
          <Toggle checked={config.sleepInTray !== false} onChange={(v) => cset({ sleepInTray: v })} />
        </Field>
        <h4 className="set-sub">{t('Al iniciar el juego')}</h4>
        <LaunchBehavior config={config} cset={cset} canMinimize={appState.canMinimize !== false} />
      </Section>
      {platform === 'linux' ? <LinuxMenuSection app={app} /> : null}
    </>
  );
}

// Ajustes → Descargas: how fast files come, what happens when installing and
// updating, mods CurseForge won't let others download, and the files shared
// between profiles
function DownloadsPage({ app, config, cset, pget, pbool, pset }) {
  return (
    <>
      <h1>{t('Descargas')}</h1>
      <DownloadsSection config={config} cset={cset} />
      <Section title={t('Al instalar y actualizar')}>
        <Field label={t('Versión preferida')}>
          <Select
            value={config.preferredRelease}
            onChange={(v) => cset({ preferredRelease: v })}
            options={[
              { value: 'release', label: t('Estable (recomendado)') },
              { value: 'beta', label: t('Beta') },
              { value: 'alpha', label: t('Alfa') },
            ]}
          />
        </Field>
        <Field label={t('Instalar también los mods que cada mod necesita')}>
          <Toggle checked={config.autoInstallDependencies} onChange={(v) => (cset({ autoInstallDependencies: v }), pset('ModDependenciesDisabled', !v))} />
        </Field>
        <Field label={t('Recordar de dónde viene cada mod (.pw.toml)')} hint={t('Así se reconoce y se puede actualizar lo que instales')}>
          <Toggle checked={config.writePrismMetadata} onChange={(v) => (cset({ writePrismMetadata: v }), pset('ModMetadataDisabled', !v))} />
        </Field>
        <Field label={t('Buscar actualizaciones al abrir un perfil')}>
          <Toggle checked={config.checkUpdatesOnOpen} onChange={(v) => cset({ checkUpdatesOnOpen: v })} />
        </Field>
        <Field label={t('Revisar los cambios antes de actualizar')} hint={t('Apagado, se actualiza directo.')}>
          <Toggle checked={config.reviewUpdates !== false} onChange={(v) => cset({ reviewUpdates: v })} />
        </Field>
        <Field label={t('Hacer una copia de los mundos antes de actualizar')} hint={t('Las 3 últimas quedan en la carpeta backups del perfil.')}>
          <Toggle checked={Boolean(config.backupWorldsBeforeUpdate)} onChange={(v) => cset({ backupWorldsBeforeUpdate: v })} />
        </Field>
      </Section>
      <Section title={t('Mods que CurseForge no deja descargar')} desc={t('Se buscan en Modrinth, o se abre su página en tu navegador.')}>
        <Field label={t('Usar Modrinth cuando un mod de CurseForge no permite descargas')}>
          <Toggle checked={pbool('FallbackMRBlockedMods', true)} onChange={(v) => pset('FallbackMRBlockedMods', v)} />
        </Field>
        <Field label={t('Quitar de Descargas los mods que ya se instalaron')} hint={t('Al instalarse, el archivo de Descargas va a la papelera. Apagado, se queda ahí.')}>
          <Toggle checked={pbool('MoveModsFromDownloadsDir')} onChange={(v) => pset('MoveModsFromDownloadsDir', v)} />
        </Field>
        <Field label={t('Carpeta de descargas de tu navegador')} hint={t('Donde tu navegador guarda los archivos. Vacía: tu carpeta Descargas.')}>
          <CommitInput value={pget('DownloadsDir', '')} onCommit={(v) => pset('DownloadsDir', v)} />
        </Field>
      </Section>
      <StoreSection app={app} config={config} cset={cset} />
      <SpaceSection app={app} />
    </>
  );
}

// how many files Havi Hub (and the engine) fetch and write at once; slow or
// unstable connections do better with fewer
function DownloadsSection({ config, cset }) {
  const saved = { concurrent: 6, writes: 6, stallSeconds: 45, ...(config.downloads || {}) };
  const [d, setD] = useState(saved);
  useEffect(() => setD(saved), [saved.concurrent, saved.writes, saved.stallSeconds]); // eslint-disable-line react-hooks/exhaustive-deps -- saved is a new object each time: only its values
  const commit = (patch) => cset({ downloads: { ...saved, ...patch } });
  const preset = (concurrent, writes, stallSeconds) => {
    setD({ concurrent, writes, stallSeconds });
    cset({ downloads: { concurrent, writes, stallSeconds } });
  };
  const is = (c, w, s) => saved.concurrent === c && saved.writes === w && saved.stallSeconds === s;
  return (
    <Section title={t('Velocidad')}>
      <div className="row dl-presets">
        <Button size="sm" variant={is(2, 2, 90) ? 'primary' : 'outline'} onClick={() => preset(2, 2, 90)}>
          {t('Conexión lenta')}
        </Button>
        <Button size="sm" variant={is(6, 6, 45) ? 'primary' : 'outline'} onClick={() => preset(6, 6, 45)}>
          {t('Normal')}
        </Button>
        <Button size="sm" variant={is(12, 8, 30) ? 'primary' : 'outline'} onClick={() => preset(12, 8, 30)}>
          {t('Conexión rápida')}
        </Button>
      </div>
      <Field label={t('Descargas a la vez')}>
        <Slider value={d.concurrent} min={1} max={16} onChange={(v) => setD({ ...d, concurrent: v })} onCommit={(v) => commit({ concurrent: v })} />
      </Field>
      <Field label={t('Archivos que se guardan a la vez')} hint={t('Bájalo si tu disco es lento.')}>
        <Slider value={d.writes} min={1} max={16} onChange={(v) => setD({ ...d, writes: v })} onCommit={(v) => commit({ writes: v })} />
      </Field>
      <Field label={t('Volver a empezar una descarga detenida después de')}>
        <Slider value={d.stallSeconds} min={10} max={120} step={5} format={(v) => t('{n} s', { n: v })} onChange={(v) => setD({ ...d, stallSeconds: v })} onCommit={(v) => commit({ stallSeconds: v })} />
      </Field>
    </Section>
  );
}

// Mods, resource packs and shaders kept once for every profile (main/contentStore.js)
// What takes room, profile by profile (main/space.js), and what can go
const SPACE_KINDS = () => ({ worlds: t('Mundos'), content: t('Mods y packs'), media: t('Capturas y videos'), logs: t('Logs'), other: t('Lo demás') });
function SpaceSection({ app }) {
  const [rows, setRows] = useState(null); // null: not asked for yet
  const [waste, setWaste] = useState(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const look = async () => {
    setBusy(true);
    setRows([]);
    try {
      setWaste(await call('space.unused'));
      for (const i of app.instances) {
        if (!alive.current) return;
        const s = await call('space.profile', i.id).catch(() => null);
        if (s && alive.current) setRows((r) => [...r, { inst: i, ...s }].sort((a, b) => b.total - a.total));
      }
    } catch (e) {
      app.showError(e);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const kinds = SPACE_KINDS();
  const offers = waste
    ? [
        ['logs', t('Logs de hace más de dos semanas'), waste.logs.count === 1 ? t('1 archivo') : t('{n} archivos', { n: waste.logs.count })],
        ['javas', t('Versiones de Java que ningún perfil usa'), waste.javas.names.join(', ')],
        ['versions', t('Versiones del juego que ningún perfil usa'), waste.versions.names.join(', ')],
      ].filter(([k]) => waste[k].size > 0)
    : [];
  const clean = async (kind, name) => {
    const back = kind !== 'logs';
    if (!(await app.confirm({ title: t('Liberar {size}', { size: formatSize(waste[kind].size) }), message: back ? t('{what}. Si algún perfil los necesita después, se descargan solos.', { what: name }) : t('{what}. Van a la papelera.', { what: name }), confirmLabel: t('Eliminar'), danger: true }))) return;
    try {
      const freed = await call('space.clean', [kind]);
      app.toast(back ? t('Se liberaron {size}.', { size: formatSize(freed) }) : t('En la papelera: {size}. Vacíala para recuperar el espacio.', { size: formatSize(freed) }), { type: 'success' });
      look();
    } catch (e) {
      app.showError(e);
    }
  };
  const top = rows && rows.length ? rows[0].total || 1 : 1;
  return (
    <Section title={t('Espacio en disco')} desc={t('Qué ocupa cada perfil y qué se puede quitar sin perder nada tuyo.')}>
      {rows === null ? (
        <div className="row">
          <Button variant="secondary" icon="search" onClick={look}>
            {t('Ver qué ocupa espacio')}
          </Button>
        </div>
      ) : (
        <>
          {offers.map(([k, name, what]) => (
            <Field key={k} label={name} hint={what}>
              <Button variant="secondary" icon="trash" onClick={() => clean(k, name)}>
                {t('Liberar {size}', { size: formatSize(waste[k].size) })}
              </Button>
            </Field>
          ))}
          <div className="space-list" aria-busy={busy}>
            {rows.map((r) => (
              <div key={r.inst.id} className="space-row" data-tip={Object.entries(kinds).filter(([k]) => r[k]).map(([k, l]) => `${l}: ${formatSize(r[k])}`).join(' · ')}>
                <button type="button" className="link-btn plain" onClick={() => app.navigate({ page: 'instance', id: r.inst.id })}>
                  {r.inst.name}
                </button>
                <span className="space-bar" style={{ width: `${Math.max(1, (r.total / top) * 100)}%` }}>
                  {Object.keys(kinds).map((k) => (r[k] ? <i key={k} className={`sp-${k}`} style={{ flexGrow: r[k] }} /> : null))}
                </span>
                <span className="muted">{formatSize(r.total)}</span>
              </div>
            ))}
            {busy ? <p className="muted small">{t('Calculando…')}</p> : null}
          </div>
          {rows.length ? (
            <div className="space-key muted small">
              {Object.entries(kinds).map(([k, l]) => (
                <span key={k}>
                  <i className={`sp-${k}`} />
                  {l}
                </span>
              ))}
            </div>
          ) : null}
        </>
      )}
    </Section>
  );
}

const CACHE_LIMITS = [0, 512, 1024, 2048, 5120, 10240];
function StoreSection({ app, config, cset }) {
  const c = { enabled: true, cacheLimitMB: 2048, ...(config.contentStore || {}) };
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState('');
  const load = () =>
    call('store.stats')
      .then(setSt)
      .catch(() => setSt(null));
  useEffect(() => {
    load();
  }, [c.enabled]);
  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
      load();
    }
  };
  const dedupe = () =>
    run('dedupe', async () => {
      const r = await call('store.dedupe');
      app.toast(r && r.savedBytes ? r.linked === 1 ? t('Listo: se liberaron {size} en 1 archivo repetido.', { size: formatSize(r.savedBytes) }) : t('Listo: se liberaron {size} en {n} archivos repetidos.', { size: formatSize(r.savedBytes), n: r.linked }) : t('No había archivos repetidos entre tus perfiles.'), { type: 'success' });
    });
  const clear = () =>
    run('clear', async () => {
      const r = await call('store.prune', true);
      app.toast(r && r.freedBytes ? t('Se liberaron {size}.', { size: formatSize(r.freedBytes) }) : t('La caché ya estaba vacía.'), { type: 'success' });
    });
  const limitLabel = (mb) => (mb ? formatSize(mb * 1024 * 1024) : t('No guardar'));
  return (
    <Section title={t('Archivos compartidos entre perfiles')} desc={t('Un mod que está en varios perfiles ocupa espacio una sola vez y no se vuelve a descargar.')}>
      <Field label={t('Compartir archivos entre perfiles')} hint={t('Solo entre perfiles del mismo disco.')}>
        <Toggle checked={c.enabled} onChange={(v) => cset({ contentStore: { ...c, enabled: v } })} />
      </Field>
      {st && c.enabled ? (
        <div className="store-stats">
          <div>
            <strong>{formatSize(st.savedBytes)}</strong>
            <span>{t('ahorrados')}</span>
          </div>
          <div>
            <strong>{st.shared}</strong>
            <span>{t('archivos compartidos')}</span>
          </div>
          <div>
            <strong>{formatSize(st.cacheBytes)}</strong>
            <span>{t('en caché')}</span>
          </div>
        </div>
      ) : null}
      <Field label={t('Caché de archivos sin usar')} hint={t('Guarda lo que quitas de tus perfiles hasta este tamaño, por si lo reinstalas.')}>
        <Select value={String(c.cacheLimitMB)} disabled={!c.enabled} onChange={(v) => cset({ contentStore: { ...c, cacheLimitMB: Number(v) } })} options={CACHE_LIMITS.map((mb) => ({ value: String(mb), label: limitLabel(mb) }))} />
      </Field>
      <div className="row">
        <Button variant="outline" icon="layers" loading={busy === 'dedupe'} disabled={!c.enabled || Boolean(busy)} onClick={dedupe}>
          {t('Juntar archivos repetidos')}
        </Button>
        <Button variant="flat" icon="trash" loading={busy === 'clear'} disabled={!c.enabled || Boolean(busy) || !(st && st.cacheBytes)} onClick={clear}>
          {t('Vaciar caché')}
        </Button>
      </div>
    </Section>
  );
}

// Linux: Havi Hub in the application menu, for this user
// (~/.local/share/applications) or for every user (/usr/share/applications)
function LinuxMenuSection({ app }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    call('linux.menuState').then(setSt).catch(() => setSt(null));
  }, []);
  if (!st || !st.supported) return null;
  const run = async (key, method) => {
    setBusy(key);
    try {
      setSt(await call(method));
      if (method === 'linux.menuInstallSystem') app.toast(t('Ya aparece en el menú de todos los usuarios.'), { type: 'success' });
    } catch (e) {
      app.showError(e);
    } finally {
      setBusy('');
    }
  };
  return (
    <Section title={t('Menú de aplicaciones')}>
      <Field label={t('Mostrar Havi Hub en mi menú de aplicaciones')} hint={st.userFile}>
        <Toggle checked={st.user} disabled={Boolean(busy)} onChange={(v) => run('user', v ? 'linux.menuInstall' : 'linux.menuRemove')} />
      </Field>
      <Field label={t('Para todos los usuarios del PC')} hint={st.system ? t('Instalado en {p}', { p: st.systemFile }) : t('Copia Havi Hub a /opt/havihub. Pide la contraseña de administrador.')}>
        {st.system ? (
          <span className="muted">{t('Listo')}</span>
        ) : (
          <Button variant="secondary" loading={busy === 'system'} disabled={!st.appImage || Boolean(busy)} onClick={() => run('system', 'linux.menuInstallSystem')}>
            {t('Instalar para todos')}
          </Button>
        )}
      </Field>
    </Section>
  );
}

// "No mostrar más": the projects left out of every list, newest first, each
// with the way back
function HiddenProjectsSection({ app, config }) {
  const list = [...(config.hiddenProjects || [])].reverse();
  const kinds = { modpack: t('Modpack'), mod: t('Mod'), resourcepack: t('Resource pack'), shader: t('Shader'), datapack: t('Data pack'), world: t('Mundo') };
  const unhide = (key) => call('projects.unhide', key).then(() => app.refreshState()).catch(app.showError);
  return (
    <Section title={t('Proyectos ocultos')} desc={t('No salen en Descubrir ni en Explorar. Para ocultar uno: clic derecho → "No mostrar más".')}>
      {list.length ? (
        <div className="hidden-projects">
          {list.map((h) => (
            <div key={h.key} className="hidden-project">
              <SafeImg className="hidden-project-icon" src={h.icon} loading="lazy" fallback={<span className="hidden-project-icon ph"><Icon name="box" size={20} /></span>} />
              <span className="hidden-project-text">
                <strong>{h.title}</strong>
                <span className="muted">
                  {[kinds[h.type], h.key.startsWith('curseforge:') ? 'CurseForge' : 'Modrinth', h.alsoOn ? (h.alsoOn.startsWith('curseforge:') ? 'CurseForge' : 'Modrinth') : null].filter(Boolean).join(' · ')}
                </span>
              </span>
              <Button size="sm" variant="secondary" icon="eye" onClick={() => unhide(h.key)}>
                {t('Mostrar de nuevo')}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">{t('No hay proyectos ocultos.')}</p>
      )}
    </Section>
  );
}

// A theme or a color chosen while a season is on: it shows now, instead of
// the season's colors, until the season ends (seasons.js seasonColorsOn).
// The patch that says so, to save along with the choice.
function ownThemePatch(app) {
  if (!app.season || app.seasonPreview) return {};
  return { seasonColorsOff: { [app.season]: String(seasonYear(now(), app.season)) } };
}

// Another theme takes away the colours the person chose one by one: the notice puts them back
async function changeTheme(app, config, patch) {
  const palette = config.palette || {};
  const season = ownThemePatch(app);
  const back = { themePreset: config.themePreset };
  if (season.seasonColorsOff) back.seasonColorsOff = { [app.season]: (config.seasonColorsOff || {})[app.season] || '' };
  try {
    await app.setConfigKey('palette', {});
    await app.updateConfig({ ...patch, ...season });
    if (!Object.keys(palette).length) return;
    app.toast(t('Se quitaron tus colores.'), {
      action: {
        label: t('Deshacer'),
        onClick: async () => {
          try {
            await app.setConfigKey('palette', palette);
            await app.updateConfig(back);
          } catch (e) {
            app.showError(e);
          }
        },
      },
    });
  } catch (e) {
    app.showError(e);
  }
}

// the season's own colors are the ones showing now (not a preview)
function seasonThemeShown(app) {
  return Boolean(app.season && !app.seasonPreview && app.seasonColors);
}

const SEASON_NAME = { halloween: () => t('Halloween'), christmas: () => t('Navidad'), newyear: () => t('Año Nuevo') };

// During a season, its theme as one more choice above the others: chosen,
// its colors cover yours again (after you picked a theme of your own).
function SeasonThemeChoice({ app, config, cset }) {
  const season = app.season;
  const colors = season && (config.layout === 'modrinth' ? SEASON_THEMES_MODRINTH : SEASON_THEMES)[season];
  if (!colors || app.seasonPreview || !SEASON_NAME[season]) return null;
  const shown = seasonThemeShown(app);
  const name = SEASON_NAME[season]();
  return (
    <button type="button" className={`preset season-preset ${shown ? 'active' : ''}`} aria-pressed={shown} onClick={() => !shown && cset({ seasonColorsOff: { [season]: '' } })}>
      <span className="preset-preview" style={{ background: colors.bg }}>
        <span style={{ background: colors.sidebar }} className="pp-side" />
        <span style={{ background: colors.surface }} className="pp-card" />
        <span style={{ background: colors.accent }} className="pp-accent" />
        <span style={{ background: colors.text, opacity: 0.8 }} className="pp-text" />
      </span>
      <SeasonIcon season={season} size={44} />
      <span className="season-preset-text">
        <span className="preset-name">{t('Tema de {name}', { name })}</span>
      </span>
      {shown ? (
        <span className="season-preset-state">
          <Icon name="check" size={18} />
          {t('En uso')}
        </span>
      ) : (
        <span className="btn btn-primary btn-sm season-preset-state">
          <Icon name="history" size={18} />
          {t('Volver al tema de {name}', { name })}
        </span>
      )}
    </button>
  );
}

function ThemeSection({ app, config, cset }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const palette = resolvePalette(config.themePreset, config.palette);
  const fileRef = useRef(null);
  const groups = useMemo(() => {
    const g = {};
    for (const tk of TOKENS) (g[tk.group] = g[tk.group] || []).push(tk.key);
    return g;
  }, []);
  const labels = TOKEN_LABEL();
  const glabels = GROUP_LABEL();
  return (
    <>
      <h1>{t('Temas')}</h1>
      <Section title={t('Diseño')} desc={t('Los dos hacen lo mismo. Al cambiar, se pone el tema original de ese diseño.')}>
        <div data-tour="layout">
          <LayoutChoice value={config.layout || 'curseforge'} onChange={(v) => v !== (config.layout || 'curseforge') && app.setLayout(v)} />
        </div>
      </Section>
      <Section title={t('Temas predefinidos')}>
        <SeasonThemeChoice app={app} config={config} cset={cset} />
        <div className="preset-grid">
          {PRESET_ORDER.filter((key) => PRESETS[key]).map((key) => [key, PRESETS[key]]).map(([key, p]) => (
            <button key={key} className={`preset ${config.themePreset === key && !seasonThemeShown(app) ? 'active' : ''}`} onClick={() => changeTheme(app, config, { themePreset: key })}>
              <span className="preset-preview" style={{ background: p.colors.bg }}>
                <span style={{ background: p.colors.sidebar }} className="pp-side" />
                <span style={{ background: p.colors.surface }} className="pp-card" />
                <span style={{ background: p.colors.accent }} className="pp-accent" />
                <span style={{ background: p.colors.text, opacity: 0.8 }} className="pp-text" />
              </span>
              <span className="preset-name">{t(p.name)}</span>
            </button>
          ))}
        </div>
      </Section>
      <SeasonsSection app={app} config={config} cset={cset} />
      <Section title={t('Paleta de colores')}>
        <div className="row wrap">
          <Button variant="secondary" icon="history" onClick={() => changeTheme(app, config, {})}>
            {t('Volver a los colores del tema')}
          </Button>
          <Button
            variant="secondary"
            icon="download"
            onClick={() => {
              const blob = new Blob([JSON.stringify({ preset: config.themePreset, colors: palette }, null, 2)], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'havihub-tema.json';
              a.click();
            }}
          >
            {t('Exportar')}
          </Button>
          <Button variant="secondary" icon="import" onClick={() => fileRef.current.click()}>
            {t('Importar')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden-input"
            onChange={async (e) => {
              const f = e.target.files[0];
              e.target.value = '';
              if (!f) return;
              try {
                const j = JSON.parse(await f.text());
                const colors = themeColors(j.colors || j);
                if (!colors && !hasPreset(j.preset)) throw new Error('no theme');
                await app.setConfigKey('palette', colors || {});
                cset({ ...(hasPreset(j.preset) ? { themePreset: j.preset } : {}), ...ownThemePatch(app) });
                app.toast(t('Tema importado'), { type: 'success' });
              } catch {
                app.toast(t('Ese archivo no es un tema de Havi Hub'), { type: 'error' });
              }
            }}
          />
        </div>
        <button type="button" className={`palette-toggle ${paletteOpen ? 'open' : ''}`} aria-expanded={paletteOpen} onClick={() => setPaletteOpen((o) => !o)}>
          <span className="palette-swatches" aria-hidden="true">
            {['accent', 'bg', 'surface', 'text'].filter((k) => palette[k]).map((k) => (
              <span key={k} style={{ background: palette[k] }} />
            ))}
          </span>
          <span className="grow">{paletteOpen ? t('Ocultar colores') : t('Personalizar colores')}</span>
          <Icon name={paletteOpen ? 'chevronUp' : 'chevronDown'} size={18} />
        </button>
        {paletteOpen && Object.entries(groups).map(([g, keys]) => (
          <div key={g} className="palette-group">
            <h4 className="set-sub">{glabels[g]}</h4>
            <div className="palette-grid">
              {keys.map((k) => (
                <div key={k} className="palette-item">
                  <span>{labels[k]}</span>
                  <ColorInput value={palette[k]} onChange={(v) => cset({ palette: { [k]: v }, ...ownThemePatch(app) })} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </Section>
      <Section title={t('Interfaz')}>
        <Field label={t('Tamaño de la interfaz')}>
          <ScaleSlider value={config.uiScale} onCommit={(v) => cset({ uiScale: v })} />
        </Field>
        <Field label={t('Ajustar el tamaño al de la ventana')} hint={t('En una ventana pequeña, todo se ve un poco más pequeño para que quepa más.')}>
          <Toggle checked={config.autoScale !== false} onChange={(v) => cset({ autoScale: v })} />
        </Field>
        <Field label={t('Reducir animaciones')}>
          <Toggle checked={config.reduceMotion} onChange={(v) => cset({ reduceMotion: v })} />
        </Field>
      </Section>
    </>
  );
}

// What each season brings is a surprise: nothing here says it nor offers to see
// it. Whoever pokes its picture finds out: each click shakes it and throws a few
// more sparks of its colours, and the fifth brings its preview out (kept until
// Havi Hub closes).
const secretsFound = new Set();
const POKES = 5;
const SPARKS = { halloween: ['#ff8a1a', '#a77bff', '#ffd23a'], christmas: ['#ffffff', '#46c46e', '#ff5a5f'], newyear: ['#f5c542', '#7aa8ff', '#ff5d73', '#4fd18b'] };
function SeasonSecret({ season, name, still, found, onFound }) {
  const [pokes, setPokes] = useState(0);
  const poke = () => {
    if (found) return setPokes((n) => n + 1);
    if (pokes + 1 >= POKES) onFound();
    setPokes(pokes + 1);
    return undefined;
  };
  // (left alone for a while, it forgets)
  useEffect(() => {
    if (!pokes || found) return undefined;
    const id = setTimeout(() => setPokes(0), 4000);
    return () => clearTimeout(id);
  }, [pokes, found]);
  const count = still || !pokes ? 0 : pokes === POKES ? 34 : 4 + pokes * 3;
  return (
    <button type="button" className={`season-secret ${still ? 'still' : ''}`} aria-label={name} onClick={poke}>
      <span key={pokes} className={pokes ? (pokes === POKES ? 'burst' : 'poked') : ''}>
        <SeasonIcon season={season} size={44} />
      </span>
      {Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2 + pokes;
        const far = (pokes === POKES ? 46 : 22) + ((i * 37) % 30);
        return <i key={`${pokes}-${i}`} style={{ '--x': `${Math.round(Math.cos(angle) * far)}px`, '--y': `${Math.round(Math.sin(angle) * far)}px`, '--c': SPARKS[season][i % SPARKS[season].length], '--s': `${3 + ((i * 7) % 4)}px` }} />;
      })}
    </button>
  );
}

// Seasonal themes: on by themselves during their week; each can be turned off
// here.
function SeasonsSection({ app, config, cset }) {
  const ref = useRef(null);
  const lessMotion = useLessMotion(config);
  const [found, setFound] = useState(secretsFound);
  const seasons = config.seasons || {};
  useEffect(() => {
    if (app.route.focus === 'seasons' && ref.current) ref.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [app.route.focus]);
  const rows = [
    { id: 'halloween', name: t('Halloween'), when: t('Del 25 de octubre al 1 de noviembre') },
    { id: 'christmas', name: t('Navidad'), when: t('Del 1 al 26 de diciembre') },
    { id: 'newyear', name: t('Año Nuevo'), when: t('Del 27 de diciembre al 2 de enero') },
  ];
  const set = (patch) => cset({ seasons: patch });
  return (
    <div ref={ref}>
      <Section title={t('Temas de temporada')}>
        <div className="season-list">
          {rows.map((r) => {
            const on = seasons[r.id] !== false;
            return (
              <div key={r.id} className={`season-row ${app.season === r.id ? 'current' : ''}`}>
                <SeasonSecret season={r.id} name={r.name} still={lessMotion} found={found.has(r.id)} onFound={() => setFound(new Set(secretsFound.add(r.id)))} />
                <div className="season-text">
                  <strong>{r.name}</strong>
                  <span className="muted">{r.when}</span>
                </div>
                {found.has(r.id) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="eye"
                    className="season-found"
                    onClick={() => {
                      app.setSeasonPreview(r.id);
                      if (r.id === 'newyear') setTimeout(() => playFireworks(16000), 300);
                    }}
                  >
                    {t('Vista previa')}
                  </Button>
                ) : (
                  <span />
                )}
                <Toggle label={r.name} checked={on} title={on ? t('Apagar') : t('Encender')} onChange={(v) => set({ [r.id]: v })} />
                {r.id === 'halloween' ? (
                  <div className="season-sub">
                    <div className="season-text">
                      <strong>{t('Sustos ocultos')}</strong>
                      <span className="muted">{t('Muy de vez en cuando aparece algo. Solo en Halloween y nunca con "Reducir animaciones".')}</span>
                      <span className="muted">{t('Es una figura de golpe, con un sonido fuerte y la imagen parpadeando: apágalos si tienes epilepsia fotosensible, problemas del corazón o ansiedad.')}</span>
                    </div>
                    {found.has(r.id) ? (
                      <Button size="sm" variant="secondary" className="season-found" disabled={lessMotion} onClick={triggerScare}>
                        {t('Probar')}
                      </Button>
                    ) : (
                      <span />
                    )}
                    <Toggle label={t('Sustos ocultos')} checked={seasons.scares !== false} disabled={!on} onChange={(v) => set({ scares: v })} />
                  </div>
                ) : null}
                {r.id === app.season && !app.seasonPreview ? (
                  <div className="season-sub season-switch">
                    <div className="season-text">
                      <strong>{t('Colores de la temporada')}</strong>
                    </div>
                    <Toggle label={t('Colores de la temporada')} checked={Boolean(app.seasonColors)} disabled={!on} onChange={(v) => cset({ seasonColorsOff: { [r.id]: v ? '' : String(seasonYear(now(), r.id)) } })} />
                  </div>
                ) : null}
                {r.id === 'christmas' && app.season === 'christmas' && !app.seasonPreview ? (
                  <SeasonOpacity title={t('Opacidad de la nieve')} value={config.snowOpacity} usual={20} cssVar="--snow-opacity" none={t('Sin nieve')} onCommit={(v) => cset({ snowOpacity: v })} />
                ) : null}
              </div>
            );
          })}
          {/* the scene along the bottom: one setting for the three seasons (a
              theme of one's own during a season has none, SeasonBackdrop) */}
          {app.season && !app.seasonColors ? null : (
            <div className="season-row season-general">
              <SeasonOpacity
                title={t('Opacidad del fondo de abajo')}
                  value={config.seasonBackdropOpacity}
                usual={40}
                cssVar="--backdrop-opacity"
                none={t('Sin fondo')}
                onCommit={(v) => cset({ seasonBackdropOpacity: v })}
              />
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}

// How much the Christmas snow (only while Christmas is on), or the scene along
// the bottom of the three seasons, shows. It changes while the thumb is
// dragged; the setting is saved when it is let go.
function SeasonOpacity({ title, desc, value, usual, cssVar, none, onCommit }) {
  const saved = Number.isFinite(Number(value)) ? Number(value) : usual;
  const [draft, setDraft] = useState(null);
  const shown = draft === null ? saved : draft;
  const live = (v) => document.documentElement.style.setProperty(cssVar, String(v / 100));
  return (
    <div className="season-sub snow-opacity">
      <div className="season-text">
        <strong>{title}</strong>
        {desc ? <span className="muted">{desc}</span> : null}
      </div>
      <Slider
        label={title}
        value={shown}
        min={0}
        max={100}
        step={5}
        format={(v) => (v === 0 ? none : `${v}%`)}
        onChange={(v) => {
          setDraft(v);
          live(v);
        }}
        onCommit={(v) => {
          setDraft(null);
          if (v !== saved) onCommit(v);
        }}
      />
    </div>
  );
}

// The game sandbox (src/main/sandbox.js): mods see only their profile and
// what is allowed here. Applies from the next game started.

function SandboxSection({ app, config, cset }) {
  const [st, setSt] = useState(null);
  useEffect(() => {
    call('sandbox.status').then(setSt).catch(() => setSt({ supported: false }));
  }, []);
  const sb = config.sandbox || {};
  const set = (patch) => cset({ sandbox: patch });
  const folders = sb.folders || [];
  const add = (write) => call('sandbox.addFolder', write).catch(app.showError);
  const supported = st ? st.supported : platform === 'linux' || platform === 'win32';
  const on = sandboxOn(sb);
  // (a setting from before the network modes: on or off)
  const netMode = globalNetMode(sb);
  const toggle = async (v) => {
    if (v) return set({ enabled: true, optedOut: false });
    if (await confirmSandboxOff(app)) set({ enabled: false, optedOut: true });
    return undefined;
  };
  return (
    <Section
      title={t('Aislamiento del juego')}
      desc={t('Los mods solo ven la carpeta de su perfil y lo que permitas aquí, no tus cuentas guardadas, navegadores ni Discord. Sí pueden usar la sesión de Minecraft con la que juegas. Ayuda mucho, pero no es una garantía.')}
    >
      {!supported ? <p className="muted small">{t('Disponible en Windows y Linux.')}</p> : null}
      {supported && st && !st.available ? (
        <div className="info-box">
          <Icon name="alert" size={20} />
          <span>
            {st.platform === 'win32'
              ? t('Falta el programa que aísla el juego (havihub-sandbox.exe). Reinstala Havi Hub.')
              : st.reason === 'missing'
                ? t('Falta bubblewrap, y sin él los perfiles no se abren. Instálalo con: {cmd} y vuelve a esta página.', { cmd: st.install || 'sudo apt install bubblewrap' })
                : t('Tu sistema no deja aislar el juego con bubblewrap: {detail}', { detail: st.detail || '?' })}
            {st.platform === 'linux' ? (
              <span className="row wrap sandbox-fix">
                {st.reason === 'missing' ? (
                  <Button size="sm" variant="primary" icon="copy" onClick={() => call('app.copyText', st.install || 'sudo apt install bubblewrap').then(() => app.toast(t('Orden copiada. Pégala en una terminal.'), { type: 'success' }), app.showError)}>
                    {t('Copiar la orden')}
                  </Button>
                ) : null}
                <Button size="sm" variant="secondary" icon="refresh" onClick={() => call('sandbox.status').then(setSt).catch(app.showError)}>
                  {t('Comprobar otra vez')}
                </Button>
              </span>
            ) : null}
          </span>
        </div>
      ) : null}
      {st && st.pages === false ? (
        <div className="info-box">
          <Icon name="alert" size={20} />
          <span>{t('Tu sistema no deja que el AppImage proteja las páginas que se ven dentro de Havi Hub (videos y redes). El aislamiento del juego es aparte. Con el paquete .deb sí quedan protegidas.')}</span>
        </div>
      ) : null}
      <Field label={t('Aislar el juego del resto del PC')} hint={on ? t('Recomendado. Se aplica la próxima vez que juegues.') : t('Desactivado: los mods tienen acceso a todo tu PC.')}>
        <Toggle checked={on} disabled={!supported} onChange={toggle} />
      </Field>
      {on ? (
        <>
          <Field label={t('Red')} hint={`${NET_HINTS[netMode] ? NET_HINTS[netMode]() : ''} ${t('Cada perfil puede tener la suya.')}`}>
            <Select
              value={netMode}
              onChange={async (v) => {
                await set({ networkMode: v, network: v !== 'none' });
                // Windows: the firewall's rules for every profile at once, instead of one question per profile
                if (v === 'games' && platform === 'win32' && (await app.confirm({ title: t('Preparar el Firewall de Windows'), message: t('Windows tiene que agregar reglas a su firewall. ¿Las preparo ahora para todos tus perfiles? Pide permiso de administrador una vez; si no, lo pide cada perfil al jugar.'), confirmLabel: t('Preparar ahora'), cancelLabel: t('Después') }))) {
                  const ok = await call('sandbox.setupFirewall', null).catch((e) => (app.showError(e), null));
                  if (ok) app.toast(t('Listo: tus perfiles quedan sin páginas web.'), { type: 'success' });
                  else if (ok === false) app.toast(t('No se crearon las reglas del firewall: faltó el permiso de administrador. Cada perfil lo pedirá al jugar.'), { type: 'warning', duration: 10000 });
                }
              }}
              options={['all', ...(platform === 'linux' || platform === 'win32' || netMode === 'games' ? ['games'] : []), 'none'].map((v) => ({ value: v, label: NET_LABEL[v]() }))}
            />
          </Field>
          <Field label={t('Limitar la memoria y el procesador que usa el juego')} hint={t('Para que no acapare tu PC: como máximo usa una vez y media su memoria de Java, más 2 GB, y deja libre un núcleo del procesador.')}>
            <Toggle checked={sb.limits !== false} onChange={(v) => set({ limits: v })} />
          </Field>
          <Field label={t('Permitir leer la carpeta Descargas')} hint={t('Para instalar mapas, texturas o schematics desde ahí.')}>
            <Toggle checked={sb.downloads === true} onChange={(v) => set({ downloads: v })} />
          </Field>
          <Field label={t('Dejar que los mods guarden y abran archivos')} hint={t('Al guardar o abrir algo en Flashback, Replay Mod y otros, sale la ventana de tu sistema para elegir archivos, con todas tus carpetas. El mod solo recibe el archivo que eliges. Si no pregunta dónde, va a Videos/Havi Hub.')}>
            <Toggle checked={sb.exports !== false} onChange={(v) => set({ exports: v })} />
          </Field>
          <span className="label">{t('Otras carpetas permitidas')}</span>
          {folders.length ? (
            <div className="sandbox-folders">
              {folders.map((f) => (
                <div key={f.path} className="row">
                  <Input aria-label={t('Otras carpetas permitidas')} className="grow mono" value={f.path} readOnly />
                  <span className="muted small">{f.write ? t('Lectura y escritura') : t('Solo lectura')}</span>
                  <Button variant="ghost" onClick={() => call('sandbox.removeFolder', f.path).catch(app.showError)}>
                    {t('Quitar')}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted small">{t('Solo si un mod necesita archivos fuera de su perfil.')}</p>
          )}
          <div className="row wrap">
            <Button variant="outline" onClick={() => add(false)}>
              {t('Agregar carpeta (solo lectura)')}
            </Button>
            <Button variant="outline" onClick={() => add(true)}>
              {t('Agregar carpeta (lectura y escritura)')}
            </Button>
          </div>
          <p className="muted small">{t('El micrófono, la cámara y el USB se permiten en Opciones del perfil → Aislamiento. Simple Voice Chat y Plasmo Voice ya pueden usar el micrófono.')}</p>
          <p className="muted small">
            {platform === 'win32'
              ? `${t('Un juego aislado no puede entrar a servidores de este mismo PC (localhost).')} ${t('En Windows, un mod todavía podría leer o cambiar lo que copias (el portapapeles).')}`
              : t('Con X11 o Xwayland (lo que suele usar Minecraft), un mod todavía podría ver lo que escribes en otras ventanas.')}
          </p>
        </>
      ) : null}
    </Section>
  );
}

// A ZIP to attach to a bug report (main/diagnostics.js)
// Discord Rich Presence: "Jugando X en Havi Hub" in the person's Discord
// profile while a game is open (main/app/discord-presence.js)
function DiscordSection({ app, config, cset }) {
  const d = { enabled: true, showProfile: true, joinable: true, appId: '', ...(config.discord || {}) };
  const builtin = Boolean(app.appState && app.appState.discordBuiltin);
  const [id, setId] = useState(d.appId || '');
  useEffect(() => setId(d.appId || ''), [d.appId]);
  const set = (patch) => cset({ discord: { ...d, ...patch } });
  return (
    <Section title={t('Tu actividad en Discord (Rich Presence)')} desc={t('Necesita la app de Discord abierta.')}>
      <Field label={t('Mostrar en Discord lo que juegas')}>
        <Toggle checked={d.enabled} onChange={(v) => set({ enabled: v })} />
      </Field>
      <Field label={t('Mostrar el nombre del perfil y la versión')} hint={t('Si lo desactivas, solo se ve "Minecraft en Havi Hub".')}>
        <Toggle checked={d.showProfile} disabled={!d.enabled} onChange={(v) => set({ showProfile: v })} />
      </Field>
      <Field label={t('Tus amigos pueden pedir unirse')} hint={t('En un servidor o con tu mundo en LAN, invita desde el + de cualquier chat de Discord. Tu amigo necesita tener Havi Hub.')}>
        <Toggle checked={d.joinable !== false} disabled={!d.enabled} onChange={(v) => set({ joinable: v })} />
      </Field>
      {!builtin ? (
        <Field label={t('ID de la aplicación de Discord')} hint={t('Crea una aplicación en el portal de desarrolladores de Discord y pega aquí su Application ID.')}>
          <Input
            value={id}
            maxLength={24}
            placeholder="123456789012345678"
            disabled={!d.enabled}
            onChange={(e) => setId(e.target.value.replace(/[^0-9]/g, ''))}
            onBlur={() => id !== (d.appId || '') && set({ appId: id })}
          />
        </Field>
      ) : null}
    </Section>
  );
}

function DiagnosticsSection({ app }) {
  const [busy, setBusy] = useState(false);
  return (
    <Section
      title={t('Información de diagnóstico')}
      desc={t('Un ZIP con tus logs y datos de tu PC para adjuntar a un reporte. Se ocultan contraseñas, cuentas, correos e IPs.')}
    >
      <div className="row wrap">
        <Button
          variant="outline"
          icon="download"
          loading={busy}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await exportDiagnostics(app);
            setBusy(false);
          }}
        >
          {t('Exportar diagnóstico (.zip)')}
        </Button>
        <Button variant="ghost" icon="folder" onClick={() => call('app.openLogsFolder').catch((e) => app.showError(e))}>
          {t('Abrir carpeta de logs de Havi Hub')}
        </Button>
      </div>
    </Section>
  );
}

function AdvancedSection({ app, pget, pbool, pset }) {
  return (
    <>
      <h1>{t('Avanzado')}</h1>
      <Section title={t('Carpeta de datos de Havi Hub')} desc={t('Tus perfiles, cuentas y skins. Cambiarla no mueve tus archivos.')}>
        <div className="row">
          <Input className="grow" value={app.appState.prism.dataDir || ''} readOnly />
          <Button
            variant="outline"
            onClick={async () => {
              const d = await call('app.pickFolder', { title: t('Carpeta de datos de Havi Hub'), defaultPath: app.appState.prism.dataDir || undefined });
              if (!d) return;
              try {
                await call('app.setDataDir', d);
                await app.refreshState();
                await app.refreshInstances();
                await app.refreshAccounts();
              } catch (e) {
                app.showError(e);
              }
            }}
          >
            {t('Cambiar')}
          </Button>
          {app.appState.prism.dataDir !== app.appState.prism.defaultDataDir ? (
            <Button
              variant="ghost"
              onClick={async () => {
                try {
                  await call('app.setDataDir', '');
                  await app.refreshState();
                  await app.refreshInstances();
                  await app.refreshAccounts();
                } catch (e) {
                  app.showError(e);
                }
              }}
            >
              {t('Usar la carpeta por defecto')}
            </Button>
          ) : null}
        </div>
      </Section>
      <DiagnosticsSection app={app} />
      <Experts
        what={t('Motor, inicio de sesión, carpetas, proxy y servidores de descarga.')}
        inUse={Boolean((app.config && (app.config.engineExe || app.config.msaClientId)) || ['SOCKS5', 'HTTP'].includes(pget('ProxyType', 'None')) || pget('MetaURLOverride') || pget('ResourceURLOverride'))}
      >
        <Section title={t('Motor personalizado')} desc={t('Usa otro motor compatible en vez del que se actualiza solo.')}>
          <div className="row">
            <Input className="grow" value={(app.config && app.config.engineExe) || ''} readOnly placeholder={t('Automático (recomendado)')} />
            <Button
              variant="outline"
              onClick={async () => {
                const f = await call('app.pickFiles', { title: 'prismlauncher', filters: platform === 'win32' ? [{ name: 'Prism Launcher', extensions: ['exe'] }] : undefined });
                if (!f[0]) return;
                try {
                  await call('app.setEngineExe', f[0]);
                  await app.refreshState();
                } catch (e) {
                  app.showError(e);
                }
              }}
            >
              {t('Elegir…')}
            </Button>
            {app.config && app.config.engineExe ? (
              <Button
                variant="ghost"
                onClick={async () => {
                  await call('app.setEngineExe', '');
                  await app.refreshState();
                }}
              >
                {t('Volver al automático')}
              </Button>
            ) : null}
          </div>
        </Section>
        <MicrosoftAppSection />
        <Section title={t('Carpetas')} desc={t('Escribe la ubicación completa, o solo el nombre si está en la carpeta de datos. Cambiarla no mueve tus archivos.')}>
          {[
            ['InstanceDir', 'instances', t('Perfiles')],
            ['IconsDir', 'icons', t('Imágenes de perfiles')],
            ['SkinsDir', 'skins', t('Skins')],
            ['CentralModsDir', 'mods', t('Mods compartidos')],
            ['JavaDir', 'java', t('Java descargado')],
          ].map(([k, usual, l]) => (
            <Field key={k} label={l}>
              {/* what is saved now, so writing the first folder again changes it back */}
              <CommitInput value={pget(k, usual)} onCommit={(v) => pset(k, v)} />
            </Field>
          ))}
        </Section>
        <Section title={t('Proxy')} desc={t('Solo para el motor, al preparar el juego. Las búsquedas y descargas van por el proxy del sistema.')}>
          <Field label={t('Tipo')}>
            <Select
              value={pget('ProxyType', 'None')}
              onChange={(v) => pset('ProxyType', v)}
              options={[
                { value: 'None', label: t('Sin proxy') },
                { value: 'Default', label: t('Proxy del sistema') },
                { value: 'SOCKS5', label: 'SOCKS5' },
                { value: 'HTTP', label: 'HTTP' },
              ]}
            />
          </Field>
          {['SOCKS5', 'HTTP'].includes(pget('ProxyType', 'None')) ? (
            <>
              <Field label={t('Dirección')}>
                <CommitInput value={pget('ProxyAddr', '127.0.0.1')} onCommit={(v) => pset('ProxyAddr', v)} />
              </Field>
              <Field label={t('Puerto')}>
                <CommitInput value={String(pget('ProxyPort', 8080))} onCommit={(v) => pset('ProxyPort', Number(v) || 8080)} />
              </Field>
              <Field label={t('Usuario')}>
                <CommitInput value={pget('ProxyUser', '')} onCommit={(v) => pset('ProxyUser', v)} />
              </Field>
            </>
          ) : null}
        </Section>
        <Section title={t('Otros servidores de descarga')} desc={t('Déjalos vacíos para usar los oficiales.')}>
          <Field label={t('Servidor de versiones (meta)')}>
            <CommitInput maxLength={LIMITS.url} value={pget('MetaURLOverride', '')} placeholder="https://meta.prismlauncher.org/v1/" onCommit={(v) => pset('MetaURLOverride', v)} />
          </Field>
          <Field label={t('Servidor de recursos del juego')}>
            <CommitInput maxLength={LIMITS.url} value={pget('ResourceURLOverride', '')} placeholder="https://resources.download.minecraft.net/" onCommit={(v) => pset('ResourceURLOverride', v)} />
          </Field>
        </Section>
        <Section title={t('Consola del motor')}>
          <Field label={t('Máximo de líneas en la consola')}>
            <CommitInput value={String(pget('ConsoleMaxLines', 100000))} onCommit={(v) => pset('ConsoleMaxLines', Number(v) || 100000)} />
          </Field>
          <Field label={t('Detener el log al llegar al máximo')}>
            <Toggle checked={pbool('ConsoleOverflowStop', true)} onChange={(v) => pset('ConsoleOverflowStop', v)} />
          </Field>
        </Section>
      </Experts>
    </>
  );
}

function AccountsSection({ app }) {
  const { accounts } = app;
  return (
    <>
      <h1>{t('Cuentas')}</h1>
      <Section desc={t('Las cuentas que traes de Prism Launcher tienen que iniciar sesión una vez en Havi Hub.')}>
        <div className="account-list">
          {accounts.length === 0 ? <p className="muted">{t('Todavía no hay cuentas.')}</p> : null}
          {accounts.map((a) => (
            <div key={a.id} className={`account-item ${a.active ? 'active' : ''}`}>
              <AccountAvatar account={a} size={40} />
              <div className="grow">
                <strong>{shownName(a, app.config)}</strong>
                <small className="muted">
                  {a.type === 'Offline' ? t('Cuenta offline') : t('Cuenta de Microsoft')} · {a.needsLogin || a.renewRefused ? t('tiene que iniciar sesión de nuevo') : a.tokenValid ? (a.renews ? t('sesión activa (se renueva sola)') : t('sesión activa')) : a.renews ? t('sesión expirada: se renueva sola al conectarte a internet') : t('sesión expirada (se renueva al jugar)')}
                </small>
              </div>
              {a.needsLogin || a.renewRefused ? (
                <Button size="sm" variant="primary" icon="microsoft" onClick={() => app.openDialog(AddAccountDialog, { relogin: a.name, expired: !a.needsLogin })}>
                  {t('Iniciar sesión')}
                </Button>
              ) : null}
              {a.active ? (
                <span className="chip">{t('Predeterminada')}</span>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => call('accounts.setActive', a.id).then(app.refreshAccounts).catch(app.showError)}>
                  {t('Usar esta cuenta')}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                title={t('Quitar cuenta')}
                aria-label={t('Quitar cuenta')}
                onClick={async () => {
                  const ok = await app.confirm({ title: t('Quitar cuenta'), message: t('Para volver a usar {name} tendrás que iniciar sesión.', { name: shownName(a, app.config) }), confirmLabel: t('Quitar'), danger: true });
                  if (ok) call('accounts.remove', a.id).then(app.refreshAccounts).catch(app.showError);
                }}
              />
            </div>
          ))}
        </div>
        <div className="row wrap">
          <Button variant="primary" icon="microsoft" onClick={() => app.openDialog(AddAccountDialog, {})}>
            {t('Agregar cuenta de Microsoft')}
          </Button>
          <OfflineAccountButton className="inline-tip" />
          <Button variant="secondary" icon="import" onClick={() => app.openDialog(ImportLaunchersDialog, { only: ['prism'] })}>
            {t('Importar desde Prism Launcher…')}
          </Button>
        </div>
      </Section>
    </>
  );
}
