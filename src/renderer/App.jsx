import { useEffect, useRef } from 'react';
import SavedMark from './components/SavedMark.jsx';
import { useApp, AppProvider } from './lib/store.jsx';
import { call } from './lib/api.js';
import { t } from './lib/i18n.js';
import SocialsDialog from './dialogs/SocialsDialog.jsx';
import CloseTasksDialog from './dialogs/CloseTasksDialog.jsx';
import OpenPackDialog from './dialogs/OpenPackDialog.jsx';
import { importArchive, showPackResult } from './lib/actions.js';
import { on } from './lib/api.js';
import { Titlebar, Sidebar, GameHeader, TopTabs } from './components/Shell.jsx';
import Icon from './components/Icon.jsx';
import { Spinner } from './components/ui.jsx';
import Library from './pages/Library.jsx';
import InstancePage from './pages/Instance.jsx';
import Discover from './pages/Discover.jsx';
import Browse from './pages/Browse.jsx';
import Project from './pages/Project.jsx';
import Servers from './pages/Servers.jsx';
import Skins from './pages/Skins.jsx';
import SeasonLayer, { Garland, SeasonBackdrop } from './components/Seasonal.jsx';
import Gallery from './pages/Gallery.jsx';
import Settings from './pages/Settings.jsx';
import Home from './pages/Home.jsx';
import { Help } from './pages/Misc.jsx';
import DataMissing from './pages/DataMissing.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import TooltipLayer from './components/Tooltip.jsx';
import WelcomeGate from './components/Welcome.jsx';
import Tour from './components/Tour.jsx';
import SafetyHost from './components/SafetyHost.jsx';
import { needsWelcome } from './lib/welcome.js';
import MrShell from './modrinth/MrShell.jsx';
import MrHome from './modrinth/MrHome.jsx';
import MrInstance from './modrinth/MrInstance.jsx';
import MrBrowse from './modrinth/MrBrowse.jsx';
import PlayTogether from './components/PlayTogether.jsx';
import DropFiles from './components/DropFiles.jsx';

function Toasts() {
  const { toasts, dismissToast, holdToast } = useApp();
  return (
    // always there: a screen reader only says what is added to a region it already knows
    <div className="toasts" role="status" aria-live="polite" aria-atomic="false">
      {toasts.map((x) => (
        <div
          key={x.id}
          className={`toast ${x.type}`}
          onMouseEnter={() => holdToast(x.id, true)}
          onMouseLeave={() => holdToast(x.id, false)}
          onFocus={() => holdToast(x.id, true)}
          onBlur={() => holdToast(x.id, false)}
        >
          <Icon name={x.type === 'error' ? 'xCircle' : x.type === 'success' ? 'checkCircle' : x.type === 'warning' ? 'alert' : 'info'} size={20} />
          <div className="toast-text">
            {x.title ? <strong>{x.title}</strong> : null}
            {x.message}
            {x.action ? (
              <div>
                <button
                  className="toast-action"
                  onClick={() => {
                    x.action.onClick();
                    dismissToast(x.id);
                  }}
                >
                  {x.action.label}
                </button>
              </div>
            ) : null}
          </div>
          <button className="icon-btn" aria-label={t('Cerrar')} onClick={() => dismissToast(x.id)}>
            <Icon name="x" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

function Main() {
  const { route, appState, langVersion } = useApp();
  if (!appState) {
    return (
      <div className="main">
        <div className="center-spinner full">
          <Spinner size={36} />
        </div>
      </div>
    );
  }
  if (route.page === 'settings')
    return (
      <ErrorBoundary resetKey={JSON.stringify(route)}>
        <Settings key={langVersion} />
      </ErrorBoundary>
    );
  const gamePage = ['library', 'instance', 'discover', 'browse', 'project', 'servers', 'screenshots', 'skins'].includes(route.page);
  let page;
  switch (route.page) {
    case 'home':
      page = <Home />;
      break;
    case 'instance':
      page = <InstancePage />;
      break;
    case 'discover':
      page = <Discover />;
      break;
    case 'browse':
      page = <Browse />;
      break;
    case 'project':
      page = <Project />;
      break;
    case 'servers':
      page = <Servers />;
      break;
    case 'skins':
      page = <Skins />;
      break;
    case 'screenshots':
      page = <Gallery />;
      break;
    case 'help':
      page = <Help />;
      break;
    default:
      page = <Library />;
  }
  return (
    <div className="main" key={langVersion}>
      <SeasonBackdrop />
      {gamePage ? (
        <>
          <Garland />
          <GameHeader />
          <TopTabs />
        </>
      ) : null}
      <ErrorBoundary resetKey={JSON.stringify(route)}>{page}</ErrorBoundary>
    </div>
  );
}

// Whoever updated from a version that didn't ask it yet whether Havikun's
// channels load on their own. A new installation gets it set in the welcome
// (components/Welcome.jsx: only when opened). Asked once per start, even if
// the shell changes layout under it.
let firstRunStarted = false;
function FirstRun() {
  const app = useApp();
  useEffect(() => {
    if (firstRunStarted || !app.config || !app.instancesLoaded) return;
    firstRunStarted = true;
    // decided once per start, like the welcome: a welcome shown now sets it
    // itself, even once its layout makes it look no longer due
    if (needsWelcome(app.config)) return;
    if (app.config.privacy && (app.config.privacy.socialAsked || app.config.privacy.socialHidden)) return;
    (async () => {
      const auto = await app.openDialog(SocialsDialog, {});
      await app.updateConfig({ privacy: { socialAutoload: auto !== false, socialAsked: true } });
    })();
  }, [app.config, app.instancesLoaded]); // eslint-disable-line react-hooks/exhaustive-deps -- once per start, when both are there
  return null;
}

// A desktop shortcut asked to start an instance: show its page and start it
function LaunchRequests() {
  const app = useApp();
  const ref = useRef(app);
  ref.current = app;
  const ready = Boolean(app.appState && app.instancesLoaded);
  const take = async () => {
    const a = ref.current;
    const id = await call('app.takePendingLaunch').catch(() => null);
    if (!id) return;
    const inst = a.instances.find((i) => i.id === id);
    if (!inst) {
      a.toast(t('El perfil de ese acceso directo ({id}) ya no existe.', { id }), { type: 'error', duration: 9000 });
      return;
    }
    a.navigate({ page: 'instance', id });
    a.launch(id);
  };
  useEffect(() => {
    if (ready) take();
  }, [ready]);
  useEffect(
    () =>
      on('app:launch-request', () => {
        const a = ref.current;
        if (a.appState && a.instancesLoaded) take();
      }),
    [],
  );
  return null;
}

// A .mrpack opened with Havi Hub (double click in the file manager): ask
// whether to import it, then import it as the Import button does
function PackRequests() {
  const app = useApp();
  const ref = useRef(app);
  ref.current = app;
  const asking = useRef(false);
  const ready = Boolean(app.appState && app.instancesLoaded);
  // one question at a time; the imports go on by themselves meanwhile
  const take = async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      for (;;) {
        const a = ref.current;
        const info = await call('app.takePendingPack').catch(() => null);
        if (!info) return;
        if (!info.valid) a.toast(t('{file} no es un modpack de Modrinth válido.', { file: info.file }), { type: 'error', duration: 9000 });
        else if (await a.openDialog(OpenPackDialog, { info })) bring(a, info.path);
      }
    } catch (e) {
      ref.current.showError(e);
    } finally {
      asking.current = false;
    }
  };
  const bring = async (a, path) => {
    try {
      const r = await importArchive(a, { path });
      if (r && r.id) {
        await showPackResult(a, r, t('Importación'));
        a.navigate({ page: 'instance', id: r.id, tab: 'content', sub: 'mods' });
      }
    } catch (e) {
      ref.current.showError(e);
    }
  };
  useEffect(() => {
    if (ready) take();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps -- once the profiles are there; take reads what is current
  useEffect(
    () =>
      on('app:open-pack', () => {
        const a = ref.current;
        if (a.appState && a.instancesLoaded) take();
      }),
    [], // eslint-disable-line react-hooks/exhaustive-deps -- the same: heard for as long as the window lives
  );
  return null;
}

// The window's X: main asks, this answers, only while tasks are running:
// whether to stop them (CloseTasksDialog). Otherwise the X just closes (or
// keeps Havi Hub in the tray, if Ajustes → Launcher → Comportamiento says so).
function CloseGuard() {
  const { openDialog } = useApp();
  const open = useRef(false);
  useEffect(
    () =>
      on('app:close-request', async ({ tasks, tray }) => {
        if (open.current) return;
        open.current = true;
        await openDialog(CloseTasksDialog, { tasks, tray });
        open.current = false;
      }),
    [openDialog],
  );
  return null;
}

// Pages of the Modrinth layout (the shared ones are the same components)
const MR_PAGES = {
  pick(route) {
    switch (route.page) {
      case 'instance':
        return MrInstance;
      case 'discover':
        return Discover;
      case 'browse':
        return MrBrowse;
      case 'project':
        return Project;
      case 'servers':
        return Servers;
      case 'skins':
        return Skins;
      case 'screenshots':
        return Gallery;
      case 'help':
        return Help;
      default:
        return MrHome;
    }
  },
  Settings,
};

function Shell() {
  const app = useApp();
  const { route } = app;
  const layout = (app.config && app.config.layout) || 'curseforge';
  if (app.appState && !app.appState.prism.ok)
    return (
      <>
        <DataMissing />
        <Toasts />
        <CloseGuard />
        <TooltipLayer />
      </>
    );
  const tree =
    layout === 'modrinth' ? (
      <>
        <MrShell pages={MR_PAGES} />
        <Toasts />
        <SavedMark />
        <FirstRun />
        <CloseGuard />
        <LaunchRequests />
        <PackRequests />
        <PlayTogether />
        <DropFiles />
        <TooltipLayer />
        <ErrorBoundary resetKey="season" fallback={() => null}>
          <SeasonLayer />
        </ErrorBoundary>
      </>
    ) : (
      <div className="app">
        <Titlebar />
        <div className={`app-body ${route.page === 'settings' ? 'settings-open' : ''}`}>
          {route.page === 'settings' ? null : <Sidebar />}
          <Main />
        </div>
        <Toasts />
        <SavedMark />
        <FirstRun />
        <CloseGuard />
        <LaunchRequests />
        <PackRequests />
        <PlayTogether />
        <DropFiles />
        <TooltipLayer />
        <ErrorBoundary resetKey="season" fallback={() => null}>
          <SeasonLayer />
        </ErrorBoundary>
      </div>
    );
  // the welcome sits outside both layouts, so choosing one in it keeps it in place
  return (
    <>
      {tree}
      <SafetyHost />
      {/* the tour waits for the welcome, if there is one; Ayuda → Ver el tutorial starts it at any time */}
      <WelcomeGate after={<Tour />} />
    </>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
