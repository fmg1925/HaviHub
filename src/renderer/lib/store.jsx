// Global app state and actions (React context).
import { toastClocks, toastMs } from './toasts.js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { call, on, saved } from './api.js';
import { applyTheme } from './theme.js';
import { now, setClockOffset } from './clock.js';
import { activeSeason, seasonColorsOn } from '../../shared/seasons.js';
import { setLanguage, t, tm } from './i18n.js';
import { ConfirmDialog, PromptDialog } from '../components/Modal.jsx';
import UpdateDialog from '../dialogs/UpdateDialog.jsx';
import ModpackKeysDialog from '../dialogs/ModpackKeysDialog.jsx';
import CrashDoctorDialog from '../dialogs/CrashDoctorDialog.jsx';
import { capturingInput } from './inputCapture.js';
import { setQuiet } from './quiet.js';
import { loadMcTextures, useMcTextures } from './mc-textures.js';
import { parseRecipe, recipeKey, iconPng, usingMinecraft } from './instance-icons.js';
import { setInputNotice } from './inputGuard.js';

const Ctx = createContext(null);

export function useApp() {
  return useContext(Ctx);
}

let toastId = 1;

// After sleeping in the tray the window opens on the page it was on.
function resumeRoute() {
  if (typeof location === 'undefined' || location.hash !== '#resume') return null;
  try {
    const r = JSON.parse(localStorage.getItem('havihub.route') || 'null');
    return r && typeof r.page === 'string' ? r : null;
  } catch {
    return null;
  }
}

// A page kept under a window that has a route of its own (Modrinth's Ajustes):
// it goes on with its route, and can't write in the window's
export function PageRoute({ route, children }) {
  const app = useContext(Ctx);
  const value = useMemo(() => (app.route === route ? app : { ...app, route, patchRoute: () => {} }), [app, route]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function AppProvider({ children }) {
  const [appState, setAppState] = useState(null);
  const [instances, setInstances] = useState([]);
  const [groups, setGroups] = useState([]);
  // by group name, without a prototype: a group can be called "constructor"
  const [groupImages, setGroupImages] = useState(() => Object.create(null));
  const [instancesLoaded, setInstancesLoaded] = useState(false);
  const [accounts, setAccounts] = useState([]);
  // what was read last, for launch(): it may be called right after a profile
  // is made or someone signs in, before the page is drawn again
  const latest = useRef({ instances: [], accounts: null });
  const [tasks, setTasks] = useState([]);
  const [running, setRunning] = useState(new Set());
  latest.current.running = running;
  const launchingNow = useRef(new Set()); // asked for here, until the main process has it under way
  const notStarted = useRef(new Map()); // and the ones that didn't start: when it was said
  const [launching, setLaunching] = useState(new Set());
  const [engineStatus, setEngineStatus] = useState(null);
  const [updateStatus, setUpdateStatus] = useState(null); // Havi Hub's own updates
  const updateAsked = useRef(false); // its window is open
  const [toasts, setToasts] = useState([]);
  const [dialogs, setDialogs] = useState([]);
  const [history, setHistory] = useState(() => ({ stack: [resumeRoute() || { page: 'library' }], index: 0 }));
  const [maximized, setMaximized] = useState(false);
  const [langVersion, setLangVersion] = useState(0);
  const [contentVersion, setContentVersion] = useState(0);
  const [skinsVersion, setSkinsVersion] = useState(0);

  const route = history.stack[history.index];

  // Sleeping in the tray (see main.js): the page remembers where it was, says
  // when it may be put away (nothing open, nothing starting) and, once built
  // again, when it is ready to hear what happened meanwhile.
  useEffect(() => {
    try {
      localStorage.setItem('havihub.route', JSON.stringify(route));
    } catch {
      // not essential
    }
  }, [route]);
  const idleRef = useRef(true);
  idleRef.current = dialogs.length === 0 && launching.size === 0;
  useEffect(() => {
    window.__havihubCanSleep = () => idleRef.current && !document.querySelector('.modal-backdrop');
    return () => {
      delete window.__havihubCanSleep;
    };
  }, []);
  useEffect(() => {
    if (instancesLoaded) call('ui.ready').catch(() => {});
  }, [instancesLoaded]);
  // Havi Hub stands still ("quiet": snow, bats, lights, the 3D skin view, spinners)
  // while it is not the window in use: at once if a game is open, after half a
  // minute otherwise. Everything moves again the moment you come back.
  const gameOpen = running.size > 0;
  useEffect(() => {
    let timer = 0;
    const update = () => {
      clearTimeout(timer);
      timer = 0;
      if (document.hasFocus()) setQuiet(false);
      else if (gameOpen) setQuiet(true);
      else timer = setTimeout(() => setQuiet(!document.hasFocus()), window.__havihubQuietAfterMs || 30000);
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      setQuiet(false);
    };
  }, [gameOpen]);

  // Files moved by hand while the window was behind: where the system doesn't
  // tell of them (lib/folderWatch.js), a profile's page looks again when it
  // comes back. (A moment later: the click that brought it may be changing one.)
  const onProfile = route.page === 'instance';
  useEffect(() => {
    if (!onProfile) return undefined;
    let timer = 0;
    let last = 0;
    const look = () => {
      if (Date.now() - last < 1500) return;
      last = Date.now();
      clearTimeout(timer);
      timer = setTimeout(() => setContentVersion((v) => v + 1), 300);
    };
    window.addEventListener('focus', look);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', look);
    };
  }, [onProfile]);

  // config arrives in replies and in change events (different IPC channels,
  // either can come first): keep only the newest revision
  const cfgRev = useRef(-1);
  const lastConfig = useRef(null);
  const freshConfig = useCallback((cfg) => {
    if (!cfg) return false;
    if (typeof cfg._rev === 'number') {
      if (cfg._rev < cfgRev.current) return false;
      cfgRev.current = cfg._rev;
    }
    lastConfig.current = cfg;
    return true;
  }, []);

  // ---- toasts ----
  const clocks = useRef(null);
  if (!clocks.current) clocks.current = toastClocks((id) => setToasts((l) => l.filter((x) => x.id !== id)));
  const dismissToast = useCallback((id) => {
    clocks.current.drop(id);
    setToasts((l) => l.filter((x) => x.id !== id));
  }, []);
  const holdToast = useCallback((id, on) => (on ? clocks.current.hold(id) : clocks.current.release(id)), []);
  const toast = useCallback(
    (message, opts = {}) => {
      const id = toastId++;
      const type = opts.type || 'info';
      // the same notice already on screen is not shown twice
      setToasts((l) => (l.some((x) => x.message === message && x.type === type) ? l : [...l.slice(-4), { id, message, type, action: opts.action, title: opts.title }]));
      clocks.current.start(id, toastMs(opts));
      return id;
    },
    [],
  );

  useEffect(() => {
    setInputNotice((max) => toast(t('El texto se recortó: caben {n} caracteres.', { n: max }), { type: 'warning' }));
  }, [toast]);

  const showError = useCallback(
    (e) => {
      if (e && e.code === 'CANCELLED') return; // stopped on purpose
      console.error(e);
      toast(e && e.message ? e.message : String(e), { type: 'error' });
    },
    [toast],
  );

  // ---- dialogs ----
  const openDialog = useCallback(
    (Component, props = {}) =>
      new Promise((resolve) => {
        const id = toastId++;
        const onResolve = (value) => {
          setDialogs((l) => l.filter((d) => d.id !== id));
          resolve(value);
        };
        setDialogs((l) => [...l, { id, Component, props: { ...props, onResolve } }]);
      }),
    [],
  );
  // The window of a new version of Havi Hub, one at a time (start: they said yes already)
  const askUpdate = useCallback(
    async (props) => {
      if (updateAsked.current) return;
      updateAsked.current = true;
      await openDialog(UpdateDialog, props).catch(() => {});
      updateAsked.current = false;
    },
    [openDialog],
  );
  const confirm = useCallback((opts) => openDialog(ConfirmDialog, opts), [openDialog]);
  const prompt = useCallback((opts) => openDialog(PromptDialog, opts), [openDialog]);

  // ---- navigation ----
  const navigate = useCallback((r, { replace = false } = {}) => {
    setHistory((h) => {
      // (kept: what a search page had on, useKeptSearch: the same place all the same)
      const cur = { ...h.stack[h.index], kept: undefined };
      if (JSON.stringify(cur) === JSON.stringify(r)) return h;
      if (replace) {
        const stack = [...h.stack];
        stack[h.index] = r;
        return { stack, index: h.index };
      }
      const stack = [...h.stack.slice(0, h.index + 1), r].slice(-60);
      return { stack, index: stack.length - 1 };
    });
  }, []);
  const back = useCallback(() => setHistory((h) => (h.index > 0 ? { ...h, index: h.index - 1 } : h)), []);
  const forward = useCallback(() => setHistory((h) => (h.index < h.stack.length - 1 ? { ...h, index: h.index + 1 } : h)), []);
  const patchRoute = useCallback((patch) => setHistory((h) => {
    const stack = [...h.stack];
    stack[h.index] = { ...stack[h.index], ...patch };
    return { stack, index: h.index };
  }), []);

  // ---- data ----
  const refreshState = useCallback(async () => {
    const s = await call('app.state');
    if (!freshConfig(s.config) && lastConfig.current) s.config = lastConfig.current;
    setAppState(s);
    if (s.engine) setEngineStatus(s.engine);
    if (s.update) setUpdateStatus(s.update);
    return s;
  }, [freshConfig]);

  const refreshInstances = useCallback(async () => {
    try {
      const r = await call('instances.list');
      latest.current.instances = r.instances;
      setInstances(r.instances);
      setGroups(r.groups);
      setGroupImages(Object.assign(Object.create(null), r.groupImages));
    } catch (e) {
      if (e.code !== 'NO_DATA') showError(e);
      setInstances([]);
      setGroups([]);
      setGroupImages(Object.create(null));
    } finally {
      setInstancesLoaded(true);
    }
  }, [showError]);

  const refreshAccounts = useCallback(async () => {
    try {
      const list = await call('accounts.list');
      latest.current.accounts = list;
      setAccounts(list);
    } catch {
      setAccounts([]);
    }
  }, []);

  const updateConfig = useCallback(async (patch) => {
    const config = await call('app.updateConfig', patch);
    if (freshConfig(config)) setAppState((s) => ({ ...s, config }));
    // a setting changed by hand (the Settings page or window is open): say it was saved.
    // The many things Havi Hub notes down by itself go through here too, and say nothing.
    if (document.querySelector('.settings, .mr-settings-window')) saved();
    return config;
  }, [freshConfig]);

  // Switch layout: its original theme comes with it
  const setLayout = useCallback(async (layout) => {
    await call('app.setConfigKey', 'palette', {});
    const config = await call('app.updateConfig', { layout, themePreset: layout === 'modrinth' ? 'modrinth' : 'forge' });
    if (freshConfig(config)) setAppState((s) => ({ ...s, config }));
    return config;
  }, [freshConfig]);

  const setConfigKey = useCallback(async (key, value) => {
    const config = await call('app.setConfigKey', key, value);
    if (freshConfig(config)) setAppState((s) => ({ ...s, config }));
    return config;
  }, [freshConfig]);

  // apply theme & language whenever config changes
  const config = appState ? appState.config : null;

  // Minecraft's textures (from the game on this computer) for icons and the skin
  // stage. The pictures saved for editor-made icons are redrawn once with them,
  // so the game's own windows and the other launchers show the same icon.
  const mcVersion = useMcTextures();
  const iconsRedrawn = useRef(false);
  useEffect(() => {
    loadMcTextures();
  }, []);
  useEffect(() => {
    if (!instancesLoaded || !config || config.iconStyle === 2 || iconsRedrawn.current || !usingMinecraft()) return;
    iconsRedrawn.current = true;
    (async () => {
      for (const inst of instances) {
        const r = parseRecipe(inst.iconRecipe);
        if (!r) continue;
        try {
          await window.havihub.call('instances.setImage', inst.id, await iconPng(r), { recipe: recipeKey(r) }); // straight to the bridge: nobody asked for this, so no "saved" mark
        } catch {
          // that one keeps its picture
        }
      }
      await updateConfig({ iconStyle: 2 });
      refreshInstances();
    })();
  }, [instancesLoaded, mcVersion, config && config.iconStyle]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when everything it needs is there

  // seasonal theme: the one whose week it is (unless turned off), or the one
  // being previewed from Settings; checked again every half minute
  const [seasonPreview, setSeasonPreview] = useState(null);
  const [seasonTick, setSeasonTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeasonTick((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, []);
  if (appState) setClockOffset(appState.clockOffset);
  const seasonsKey = config ? JSON.stringify(config.seasons || {}) : '';
  const season = useMemo(() => {
    if (!config) return null;
    if (seasonPreview) return seasonPreview;
    return activeSeason(now(), config.seasons || {});
  }, [seasonsKey, seasonPreview, seasonTick, appState && appState.clockOffset]); // eslint-disable-line react-hooks/exhaustive-deps -- seasonsKey stands for the settings it reads; the tick, for the date

  // a theme or color chosen during the season wins over the season's colors
  // (seasons.js seasonColorsOn); a preview always shows them
  const seasonColorsKey = config ? JSON.stringify(config.seasonColorsOff || {}) : '';
  const seasonColors = useMemo(() => Boolean(season) && (Boolean(seasonPreview) || seasonColorsOn(now(), season, config && config.seasonColorsOff)), [season, seasonPreview, seasonColorsKey]); // eslint-disable-line react-hooks/exhaustive-deps -- seasonColorsKey stands for the setting it reads
  useEffect(() => {
    if (!config) return;
    applyTheme(config.themePreset, config.palette, { reduceMotion: config.reduceMotion, season, seasonColors, layout: config.layout || 'curseforge' });
  }, [config && config.themePreset, config && JSON.stringify(config.palette), config && config.reduceMotion, season, seasonColors, config && config.layout]); // eslint-disable-line react-hooks/exhaustive-deps -- only the settings the theme reads
  useEffect(() => {
    if (!appState) return;
    setLanguage(appState.config.language, appState.locale);
    setLangVersion((v) => v + 1);
  }, [appState && appState.config.language, appState && appState.locale]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another language

  // Variables an earlier import had hidden in each profile were moved to the
  // general ones (main: prism/envrepair.js): said once, with the way there
  const envNotice = config && config.envRepairNotice;
  useEffect(() => {
    if (!envNotice || !envNotice.profiles) return;
    setConfigKey('envRepairNotice', null).catch(() => {});
    toast(envNotice.profiles === 1 ? t('1 perfil traía variables de entorno de otro launcher. Puedes verlas o quitarlas en Ajustes → Java y memoria.') : t('{n} perfiles traían variables de entorno de otro launcher. Puedes verlas o quitarlas en Ajustes → Java y memoria.', { n: envNotice.profiles }), {
      type: 'info',
      duration: 20000,
      action: { label: t('Ver'), onClick: () => navigate({ page: 'settings', section: 'java' }) },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envNotice && envNotice.profiles]);

  // initial load + events
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    (async () => {
      try {
        const s = await refreshState();
        setLanguage(s.config.language, s.locale);
        setClockOffset(s.clockOffset);
        const startSeason = activeSeason(now(), s.config.seasons || {});
        applyTheme(s.config.themePreset, s.config.palette, { reduceMotion: s.config.reduceMotion, season: startSeason, seasonColors: seasonColorsOn(now(), startSeason, s.config.seasonColorsOff), layout: s.config.layout || 'curseforge' });
      } catch (e) {
        showError(e);
      }
      await Promise.all([refreshInstances(), refreshAccounts()]);
      try {
        setTasks(await call('tasks.list'));
        setRunning(new Set(await call('instances.running')));
      } catch {
        /* ignore */
      }
    })();
    const offs = [
      on('instances:changed', () => refreshInstances()),
      on('accounts:changed', () => refreshAccounts()),
      on('skins:changed', () => setSkinsVersion((v) => v + 1)),
      on('content:changed', () => setContentVersion((v) => v + 1)),
      on('tasks:update', (list) => setTasks(list)),
      on('config:changed', (cfg) => {
        if (freshConfig(cfg)) setAppState((s) => (s ? { ...s, config: cfg } : s));
      }),
      on('window:maximized', (m) => setMaximized(m)),
      on('engine:status', (st) => setEngineStatus(st)),
      on('update:status', (st) => setUpdateStatus(st)),
      // (the window that asks says it by itself, when it is open: UpdateDialog)
      on('update:ready', ({ version, gameOpen }) => {
        if (updateAsked.current) return;
        toast(t('Havi Hub {v} está lista: reinícialo para usarla.', { v: version }), {
          type: 'success',
          duration: 12000,
          action: gameOpen ? undefined : { label: t('Reiniciar ahora'), onClick: () => call('update.restart').catch(showError) },
        });
      }),
      on('update:available', ({ version }) => askUpdate({ version })),
      // a modpack installed with key bindings of its own: whose to use (ModpackKeysDialog)
      on('modpack:keys', async ({ id, name }) => {
        const choice = await openDialog(ModpackKeysDialog, { name });
        if (choice !== 'mine') return;
        try {
          await call('instances.applyKeysTo', id);
          toast(t('Tus teclas quedaron puestas en {name}', { name }), { type: 'success' });
        } catch (e) {
          showError(e);
        }
      }),
      on('toast', (x) => toast(x.vars ? t(x.message, Object.fromEntries(Object.entries(x.vars).map(([k, v]) => [k, typeof v === 'string' ? t(v) : v]))) : x.message, { type: x.type || 'info', duration: x.vars ? 12000 : undefined })),
      on('instance:running', ({ id, running: isRunning, preparing, crashed, crash, failed, why, error, signIn }) => {
        setLaunching((prev) => {
          const n = new Set(prev);
          if (isRunning && preparing) n.add(id);
          else n.delete(id);
          return n;
        });
        setRunning((prev) => {
          const n = new Set(prev);
          if (isRunning) n.add(id);
          else n.delete(id);
          return n;
        });
        // (one asked for just now is told by its own call, launch(): this can come after it)
        if (error && !launchingNow.current.has(id) && !(Date.now() - notStarted.current.get(id) < 3000)) toast(t('No se pudo iniciar el juego: {e}', { e: tm(error) }), { type: 'error', duration: 10000 });
        if (!isRunning) refreshInstances();
        // (the engine stopped at an account that has to sign in: that first, and then the game)
        if (signIn) window.dispatchEvent(new CustomEvent('havihub:signin', { detail: { id, name: signIn } }));
        if (crashed) window.dispatchEvent(new CustomEvent('havihub:crashed', { detail: { id, crash, failed, why } }));
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [refreshState, refreshInstances, refreshAccounts, freshConfig, openDialog, askUpdate, showError, toast]);

  // keyboard / mouse navigation (mouse back/forward buttons, Alt+arrows)
  useEffect(() => {
    const onMouse = (e) => {
      if (capturingInput()) return; // a control is being assigned
      if (e.button === 3) back();
      if (e.button === 4) forward();
    };
    const onKey = (e) => {
      if (capturingInput()) return;
      if (e.altKey && e.key === 'ArrowLeft') back();
      if (e.altKey && e.key === 'ArrowRight') forward();
    };
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mouseup', onMouse);
      window.removeEventListener('keydown', onKey);
    };
  }, [back, forward]);

  const launch = useCallback(
    async (id, opts = {}) => {
      if (launchingNow.current.has(id) || launching.has(id)) return; // a double click starts it once
      const alreadyOpen = () => toast(t('{name} ya está abierto.', { name: (latest.current.instances.find((i) => i.id === id) || { name: id }).name }), { type: 'info' });
      if (latest.current.running.has(id)) return void alreadyOpen();
      // nobody signed in yet: that first, and then straight into the game
      const signIn = async (props) => {
        // loaded here: the dialog itself uses this store
        const { default: AddAccountDialog } = await import('../dialogs/AddAccountDialog.jsx');
        return openDialog(AddAccountDialog, props);
      };
      if (!opts.offline && latest.current.accounts && !latest.current.accounts.length) {
        if (await signIn({ toPlay: true })) launch(id, opts);
        return;
      }
      // said at once: what is checked first can take seconds with many mods
      launchingNow.current.add(id);
      setLaunching((prev) => new Set(prev).add(id));
      const notStarting = () => {
        launchingNow.current.delete(id);
        setLaunching((prev) => {
          const n = new Set(prev);
          n.delete(id);
          return n;
        });
      };
      // a mod that won't work in its isolated profile is said before it starts
      // (loaded here: it uses the dialogs, which use this store)
      try {
        const { checkModPerms } = await import('./sandboxPerms.js');
        await checkModPerms({ config, instances: latest.current.instances, confirm, showError }, id);
      } catch {
        // starts all the same
      }
      // its mods, still what was installed (src/main/security.js)
      try {
        const { checkMods } = await import('./modCheck.js');
        const asked = latest.current.instances.find((i) => i.id === id);
        if (!(await checkMods({ openDialog, navigate }, { id, name: asked ? asked.name : id }))) {
          notStarting();
          return;
        }
      } catch (e) {
        notStarting();
        showError(e);
        return;
      }
      const inst = latest.current.instances.find((i) => i.id === id);
      const name = inst ? inst.name : id;
      // the first start of a profile downloads its Minecraft: said, or it looks stuck
      if (inst && inst.lastLaunch) toast(t('Iniciando {name}…', { name }), { type: 'success' });
      else toast(t('Iniciando {name}… La primera vez descarga el juego y puede tardar unos minutos.', { name }), { type: 'success', duration: 12000 });
      try {
        const r = await call('instances.launch', id, opts);
        // from here the main process says how it goes (nothing, when that game was open already)
        if (r && r.already) {
          notStarting();
          alreadyOpen();
        } else launchingNow.current.delete(id);
      } catch (e) {
        notStarted.current.set(id, Date.now());
        notStarting();
        if (e.code === 'NO_ENGINE') {
          toast(e.message, { type: 'error', duration: 10000, action: { label: t('Abrir ajustes'), onClick: () => navigate({ page: 'settings', section: 'launcher' }) } });
        } else if (e.code === 'NEEDS_FIREWALL') {
          // Windows: the firewall's rules for a game without web pages (once per profile)
          const ok = await confirm({
            title: t('Dejar a {name} sin páginas web', { name: inst ? inst.name : id }),
            message: t('Para que este perfil entre a servidores y LAN pero no a páginas web, Windows agrega reglas a su firewall. Pide permiso de administrador una sola vez.'),
            confirmLabel: t('Continuar'),
          });
          if (!ok) return;
          const done = await call('sandbox.setupFirewall', [id]).catch((err) => (showError(err), null));
          if (done) launch(id, opts);
          else if (done === false) toast(t('El juego no se inició: faltó el permiso de administrador para crear las reglas del firewall.'), { type: 'error', duration: 10000 });
        } else if (e.code === 'NEEDS_LOGIN') {
          const name = (e.data && e.data.account) || '';
          if (await signIn({ relogin: name })) launch(id, opts);
        } else if (e.code === 'NO_ACCOUNT') {
          if (await signIn({ toPlay: true })) launch(id, opts);
        } else showError(e);
      }
    },
    [config, launching, toast, showError, confirm, navigate, openDialog],
  );

  useEffect(() => {
    const onSignIn = async (e) => {
      const { default: AddAccountDialog } = await import('../dialogs/AddAccountDialog.jsx');
      if (await openDialog(AddAccountDialog, { relogin: e.detail.name })) launch(e.detail.id);
    };
    window.addEventListener('havihub:signin', onSignIn);
    return () => window.removeEventListener('havihub:signin', onSignIn);
  }, [launch, openDialog]);

  // A game that crashed: Havi Hub comes to the front (main process) and opens
  // the file that tells why. One that could not start says so, and its
  // console shows why (the engine's errors before the game ran).
  useEffect(() => {
    const onCrash = (e) => {
      const { id, crash, failed, why } = e.detail;
      // (a crash Havi Hub caused on purpose, in one of its tests: app/lab.js)
      if (window.havihubLab && window.havihubLab.id === id) return;
      const inst = instances.find((i) => i.id === id);
      const name = inst ? inst.name : id;
      if (crash) {
        navigate({ page: 'instance', id, tab: 'logs', logFile: crash.file });
        // the crash doctor says why in plain words, when it can tell (main/crashdoctor.js)
        call('crash.diagnose', id, crash.file)
          .catch(() => null)
          .then((d) => {
            if (d && inst) openDialog(CrashDoctorDialog, { instance: inst, diagnosis: d });
            else toast(t('{name} se cerró por un error.', { name }), { type: 'error', duration: 9000, action: inst && inst.loader ? { label: t('Buscar el mod culpable'), onClick: () => navigate({ page: 'instance', id, tab: 'bench', lab: 'bisect' }) } : undefined });
          });
      } else if (failed) {
        // the engine's Java check said no (it says so only in its own console, kept closed)
        const text =
          why && why.kind === 'incompatible'
            ? t('{name} no se pudo iniciar: necesita Java {list} y usa Java {have}.', { name, list: why.accepted.join(', '), have: why.have })
            : why && why.kind === 'missing' && why.again
              ? t('A la Java de {name} le faltaban archivos, así que la quité. Vuelve a darle a Jugar y se descarga otra vez.', { name })
            : why && why.kind === 'missing'
              ? t('{name} no se pudo iniciar: la Java elegida ya no está.', { name })
              : why && why.kind === 'forgeFiles'
                ? t('Forge tuvo que preparar {name} la primera vez. Ya está: vuelve a darle a Jugar.', { name })
              : why && why.kind === 'vmOption' && why.removed && why.removed.length
                ? t('Java {have} no acepta {options}, así que lo quité de los argumentos de {name}. Vuelve a darle a Jugar.', { name, have: why.have, options: why.removed.join(', ') })
                : why && why.kind === 'vmOption'
                ? why.own
                  ? t('{name} no se pudo iniciar: Java {have} no acepta {option}. Quítalo de los argumentos de Java del perfil.', { name, have: why.have, option: why.option })
                  : t('{name} no se pudo iniciar: Java {have} no acepta {option}. Quítalo de los argumentos en Ajustes → Java y memoria.', { name, have: why.have, option: why.option })
                : t('{name} no se pudo iniciar.', { name });
        toast(text, { type: 'error', duration: 12000, action: { label: t('Ver consola'), onClick: () => navigate({ page: 'instance', id, tab: 'console' }) } });
      }
    };
    window.addEventListener('havihub:crashed', onCrash);
    return () => window.removeEventListener('havihub:crashed', onCrash);
  }, [instances, navigate, toast, openDialog]);

  const activeAccount = accounts.find((a) => a.active) || accounts[0] || null;

  const value = useMemo(
    () => ({
      appState,
      config,
      engineStatus,
      updateStatus,
      askUpdate,
      launching,
      instances,
      groups,
      groupImages,
      instancesLoaded,
      accounts,
      activeAccount,
      tasks,
      running,
      toasts,
      route,
      history,
      maximized,
      langVersion,
      contentVersion,
      skinsVersion,
      bumpContent: () => setContentVersion((v) => v + 1),
      navigate,
      back,
      forward,
      patchRoute,
      toast,
      dismissToast,
      holdToast,
      showError,
      confirm,
      prompt,
      openDialog,
      refreshState,
      refreshInstances,
      refreshAccounts,
      updateConfig,
      setConfigKey,
      setLayout,
      launch,
      season,
      seasonColors,
      seasonPreview,
      setSeasonPreview,
    }),
    [season, seasonColors, seasonPreview, appState, config, engineStatus, updateStatus, launching, instances, groups, groupImages, instancesLoaded, accounts, activeAccount, tasks, running, toasts, route, history, maximized, langVersion, contentVersion, skinsVersion, navigate, back, forward, patchRoute, toast, dismissToast, holdToast, showError, confirm, prompt, openDialog, askUpdate, refreshState, refreshInstances, refreshAccounts, updateConfig, setConfigKey, setLayout, launch],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {dialogs.map((d) => (
        <d.Component key={d.id} {...d.props} />
      ))}
    </Ctx.Provider>
  );
}
