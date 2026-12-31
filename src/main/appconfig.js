// Havi Hub's own settings (palette, language, sources, defaults...). Stored as
// JSON in Electron's userData folder. Prism's own settings stay in prismlauncher.cfg.
const path = require('node:path');
const { readJsonState, setAside, writeFileAtomic } = require('./util/fsx');
const { seasonYear, activeSeason } = require('../shared/seasons.js');
const { MINECRAFT, HAVI } = require('../shared/gamedefaults.js');

const DEFAULTS = {
  dataDir: '', // Havi Hub's own launcher data ('' = <app data>/launcher)
  engineExe: '', // advanced: use this Prism Launcher executable instead of the managed engine
  engineAutoUpdate: true, // look for a newer engine at start and every 6 hours, and install it (Ajustes → Launcher)
  appUpdateCheck: true, // look for a new version of Havi Hub at start and every 6 hours, and ask about it (appupdate.js)
  legacyPrismDir: '', // Prism Launcher folder Havi Hub once worked on directly (offered for import)
  importPromptDone: false,
  welcomeDone: false, // the first-start welcome was finished (renderer/components/Welcome.jsx)
  language: '', // '' = auto (system)
  themePreset: 'forge',
  palette: {}, // overrides on top of the preset
  uiScale: 100, // 100 = same size as CurseForge
  autoScale: true, // a smaller window draws its contents smaller too
  reduceMotion: false,
  discoverSource: 'both', // 'modrinth' | 'curseforge' | 'both'
  curseforgeApiKey: '', // the person's own key ('' = the one Havi Hub is built with)
  curseforgeMirror: true, // with no key, CurseForge's data comes from the MCIM mirror (platforms/curseforge.js)
  engineCfKeyMark: '', // fingerprint of the CurseForge key Havi Hub last wrote into the engine's settings
  preferredRelease: 'release', // release | beta | alpha
  autoInstallDependencies: true,
  tourPending: false, // the guided tour after the welcome is due
  tourDone: false,
  favoriteProjects: [], // starred projects, at hand in every profile (shared/favorites.js): { key, alsoOn, source, id, title, type, icon, … }
  hiddenProjects: [], // projects the person chose never to see again (shared/hiddenProjects.js): { key, alsoOn, title, type, icon, at }
  hideInstalledContent: true, // "Hide already downloaded" in a profile's Add content, for every profile
  autoJava: true, // download Eclipse Temurin when a profile needs a Java that isn't installed
  backupWorldsBeforeUpdate: false, // zip saves/ before updating mods or a modpack (3 per profile)
  reviewUpdates: null, // Update opens the "Actualizar proyectos" window first (false: updates straight away; null: not asked yet)
  writePrismMetadata: true,
  checkUpdatesOnOpen: true,
  libraryView: 'grid',
  contentColumns: { action: true, author: true, env: true }, // the columns shown in a profile's content, as a table
  libraryTileSize: 236, // width of the profile and group cards in My modpacks
  librarySort: 'lastPlayed',
  libraryOrder: [], // profile ids in the order left by dragging (librarySort 'custom')
  extraGroups: [], // groups created here that have no instances yet
  groupImages: {}, // group name -> { file, recipe }: the picture of its card (files in <dataDir>/group-pictures)
  // downloads at once, files written at once, seconds without data before a download starts again (Ajustes > Descargas; also the engine's)
  downloads: { concurrent: 6, writes: 6, stallSeconds: 45 },
  // mods, resource packs and shaders kept once and shared by every profile
  // (contentStore.js); files no profile uses are kept up to the limit
  contentStore: { enabled: true, cacheLimitMB: 2048 },
  // Rich Presence (discord-presence.js); joinable: friends can ask to join a world opened to LAN or a server
  discord: { enabled: true, showProfile: true, joinable: true, appId: '' },
  // a world opened to LAN here, said again on Radmin VPN, Hamachi and ZeroTier (lanworlds.js)
  lanRepeat: true,
  closeOnLaunch: false,
  minimizeOnLaunch: true,
  trayOnLaunch: false, // hide to the system tray while a game is open
  sleepInTray: true, // put the window away (free its memory) after a minute hidden in the tray
  closeToTray: false, // the window's X keeps Havi Hub in the tray (off: the X closes it; never asked)
  layout: null, // 'curseforge' | 'modrinth' (null: not chosen yet, asked in the welcome)
  linuxMenu: true, // Linux: Havi Hub in ~/.local/share/applications
  msaClientId: '', // the person's own Microsoft app ID for the sign-in (empty: the engine's)
  previousVersions: {}, // instanceId -> { fileKey -> version used before the last update }
  trayHintShown: false,
  iconStyle: 0, // 2: the pictures of editor-made icons were redrawn with the game's textures
  iconRecents: [], // last generated instance icons saved ("background/symbol")
  // seasonal themes (each one turns itself on during its week) and the
  // hidden Halloween scare
  seasons: { halloween: true, christmas: true, newyear: true, scares: true },
  worldPoints: true, // a restore point of each world played, when the game closes (prism/worldpoints.js)
  seasonColorsOff: {}, // season -> the year whose season colors the person turned off by choosing a theme of their own then (seasons.js seasonColorsOn)
  snowOpacity: 20, // the Christmas snow, in percent (its slider shows only during Christmas)
  // the scene along the bottom (pumpkins, pines, the village), in percent: one
  // setting for the three seasons (Ajustes → Temas → Temas de temporada)
  seasonBackdropOpacity: 40,
  backdropOpacity: { christmas: 40, halloween: 40, newyear: 40 }, // before: one value per season (read once, to start the one above from it)
  skinViewerWidth: 0, // the skin viewer's width in Skins (0: the usual)
  scareNotice: '', // the year whose Halloween-week notice about the scare was answered
  seasonNotices: {}, // "halloween-2026": true once its notice was shown
  newYearShown: 0, // the last year greeted with fireworks (once each)
  lastScare: '', // day of the last scare (one per day at most)
  envRepairDone: [], // data folders whose profiles were checked for variables an import hid (prism/envrepair.js)
  envRepairNotice: null, // { names, profiles }: what that repair moved, until the page has said so
  sync: { groups: [] }, // profiles synced with CurseForge / Modrinth (sync.js)
  sharedInstances: { enabled: false, prismDir: '' }, // use Prism Launcher's profiles folder
  // the game runs isolated from the rest of the computer (sandbox.js): network,
  // the Downloads folder (read-only, off: people keep personal documents there), folders added here ({ path, write }), and
  // profiles left out of it (instance ids). On for everyone; off only when
  // the person turns it off past the warning (optedOut). allow: what each
  // profile may use besides ({ [id]: { mic, camera, usb, disks, screen,
  // identity } }, modperms.js); ack: mods the person was told need one of
  // those and chose to leave without it ({ [id]: { [perm]: [files] } })
  sandbox: { enabled: true, optedOut: false, network: true, downloads: false, folders: [], off: [], allow: {}, ack: {} },
  privacy: {
    maskServerIps: true,
    streamerMode: false,
    // Havikun's channels on the Home page load on their own (YouTube, Twitch and
    // Linktree when Havi Hub opens). Off: they stay there and load only when one
    // is opened. The first-start welcome sets it off without asking (a dialog
    // asks someone updating); until then nothing loads on its own.
    socialAutoload: true,
    socialAsked: false,
    // not shown on the Home page at all (Ajustes → Privacidad): nothing loads them
    socialHidden: false,
    // what mods do (activity.js), recorded in every profile: each can still be
    // turned off on its own (Seguridad). The welcome turns it on without asking
    activityAll: false,
    activityAsked: false,
    // the accounts' sessions encrypted on disk while no game is open
    // (prism/accountvault.js), where the system can protect them
    sealAccounts: true,
  },
  // festive: the scene chosen during a season ({ key: 'christmas-2026', mode }); snowShield: the Christmas snow does not fall over the 3D view
  skins: { background: 'night', paused: false, animation: 'walk', festive: null, snowShield: false, sound: false },
  // what's changed inside the game in one profile, in all of them (sharedsettings.js)
  sharedGameSettings: { enabled: false, options: true, servers: true },
  // what new profiles start with, and whose values they were at first: 'havi'
  // for who used Havi Hub before it started with Minecraft's own (gamedefaults.js)
  inGameDefaults: structuredClone(MINECRAFT),
  inGameBase: 'minecraft',
};

class AppConfig {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.data = structuredClone(DEFAULTS);
    this.listeners = new Set();
  }

  // config.json; a damaged one is kept aside, and what can be got back comes
  // from it, or from the copy of the save before (config.json.bak).
  // this.recovered: { from: 'file' | 'backup' | '', aside } for the notice.
  async read() {
    const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
    const r = await readJsonState(this.file);
    if (r.state === 'missing') return {};
    if (r.state === 'ok' && plain(r.value)) {
      this.lastText = r.text;
      return r.value;
    }
    const aside = await setAside(this.file).catch((e) => {
      this.keepFirst = true; // (no room for the copy: nothing is written over the file until there is one)
      console.error('settings', e.message);
      return null;
    });
    let from = plain(r.value) ? 'file' : '';
    let value = from ? r.value : {};
    if (!from) {
      const b = await readJsonState(`${this.file}.bak`).catch(() => null);
      if (b && plain(b.value)) [value, from] = [b.value, 'backup'];
    }
    this.recovered = { from, aside };
    this.migrated = true; // written again at once
    return value;
  }

  // Writes what the settings are when its turn comes: changes made while
  // another save waits go in that one
  save() {
    if (!this.pending) this.pending = this.last = (this.last || Promise.resolve()).catch(() => {}).then(() => this.write());
    return this.pending;
  }

  async write() {
    if (this.keepFirst) {
      try {
        await setAside(this.file);
      } catch (e) {
        this.pending = null;
        throw e;
      }
      this.keepFirst = false;
    }
    // the settings as the last save left them (or as they were read), for read()
    if (this.lastText) await writeFileAtomic(`${this.file}.bak`, this.lastText, { mode: 0o600 }).catch(() => {});
    let text;
    await writeFileAtomic(
      this.file,
      () => {
        this.pending = null; // from here on, a change needs another save
        text = JSON.stringify(this.data, null, 2) + '\n';
        return text;
      },
      { durable: true, mode: 0o600 }, // (it may hold keys)
    ).finally(() => text === undefined && (this.pending = null));
    this.lastText = text;
  }

  async load() {
    const saved = await this.read();
    // A config that pointed Havi Hub at Prism Launcher's own folder: Havi Hub
    // now has its own folder and offers to import from that one.
    if (saved && saved.prismDataDir) {
      if (!saved.legacyPrismDir) saved.legacyPrismDir = saved.prismDataDir;
      this.migrated = true;
    }
    if (saved) {
      delete saved.prismDataDir;
      delete saved.prismExe;
      // an older config kept only two keys, by short name
      const keys = saved.inGameDefaults && saved.inGameDefaults.keys;
      if (keys && typeof keys === 'object') {
        for (const short of ['sneak', 'sprint']) {
          if (short in keys) {
            if (!(`key.${short}` in keys)) keys[`key.${short}`] = keys[short];
            delete keys[short];
            this.migrated = true;
          }
        }
      }
    }
    // who already used Havi Hub keeps the game settings it had, those never
    // touched included (a damaged file that lost everything is someone's too)
    if (saved && !saved.inGameBase && (Object.keys(saved).length || this.recovered)) {
      saved.inGameBase = 'havi';
      saved.inGameDefaults = deepMerge(structuredClone(HAVI), saved.inGameDefaults || {});
      this.migrated = true;
    }
    this.data = rightKinds(deepMerge(structuredClone(DEFAULTS), saved || {}), DEFAULTS);
    // the scene's opacity was set for each season: the one for the season
    // that is on now, or else one that was changed, becomes the setting for all three
    if (saved && saved.seasonBackdropOpacity === undefined && saved.backdropOpacity && typeof saved.backdropOpacity === 'object') {
      const old = saved.backdropOpacity;
      const valid = (v) => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100;
      const now = activeSeason(new Date());
      const pick = now && valid(old[now]) && Number(old[now]) !== 40 ? old[now] : Object.values(old).find((v) => valid(v) && Number(v) !== 40);
      if (pick !== undefined) {
        this.data.seasonBackdropOpacity = Number(pick);
        this.migrated = true;
      }
    }
    // the tests start from an empty config every time: the yearly notice about the scare is tested on its own
    if (process.env.HAVIHUB_MOCK_NET && !process.env.HAVIHUB_SCARE_NOTICE) {
      const fake = Date.parse(process.env.HAVIHUB_FAKE_DATE || '');
      this.data.scareNotice = String(seasonYear(Number.isFinite(fake) ? new Date(fake) : new Date(), 'halloween'));
    }
    // the same for the question about Havikun's channels (scripts/e2e-socials.mjs, e2e-welcome.mjs)
    if (process.env.HAVIHUB_MOCK_NET && !process.env.HAVIHUB_SOCIAL_ASK && !(saved && saved.privacy && 'socialAsked' in saved.privacy)) this.data.privacy.socialAsked = true;
    // and about noting what mods do (HAVIHUB_ACTIVITY_ASK: asked, scripts/e2e-welcome.mjs)
    if (process.env.HAVIHUB_MOCK_NET && !process.env.HAVIHUB_ACTIVITY_ASK && !(saved && saved.privacy && 'activityAsked' in saved.privacy)) this.data.privacy.activityAsked = true;
    // (a full disk: the settings are right in memory, and go in the next save)
    if (this.migrated) await this.save().catch((e) => console.error('settings', e.message));
    return this.data;
  }

  get() {
    return this.data;
  }

  // the config plus a revision number: replies and change events travel on
  // different IPC channels, so the renderer keeps only the newest one
  snapshot() {
    return { ...this.data, _rev: this.rev || 0 };
  }

  async update(patch) {
    this.rev = (this.rev || 0) + 1;
    this.data = deepMerge(this.data, patch);
    await this.save();
    for (const l of this.listeners) l(this.data);
    return this.data;
  }

  async replaceKey(key, value) {
    this.rev = (this.rev || 0) + 1;
    this.data[key] = value;
    await this.save();
    for (const l of this.listeners) l(this.data);
    return this.data;
  }

  // What the game sandbox keeps for a profile: out of it, given a permission,
  // a network and sites of its own… A profile that is deleted takes them with
  // it, or the next one with its name would have them.
  async forgetProfile(id) {
    const fold = (x) => (process.platform === 'linux' ? String(x) : String(x).toLowerCase());
    const mine = (x) => fold(x) === fold(id);
    const sandbox = { ...(this.data.sandbox || {}) };
    let changed = false;
    if (Array.isArray(sandbox.off) && sandbox.off.some(mine)) {
      sandbox.off = sandbox.off.filter((x) => !mine(x));
      changed = true;
    }
    for (const key of ['allow', 'ack', 'netProfile', 'netAllow', 'netSeen']) {
      const all = sandbox[key];
      if (!all || typeof all !== 'object' || !Object.keys(all).some(mine)) continue;
      sandbox[key] = Object.fromEntries(Object.entries(all).filter(([k]) => !mine(k)));
      changed = true;
    }
    if (changed) await this.replaceKey('sandbox', sandbox);
  }

  onChange(fn) {
    this.listeners.add(fn);
  }
}

// A list, or a group of settings, that is something else in the file (edited by
// hand) goes back to its default: whoever goes through it would fail, and with
// it the whole list of profiles
function rightKinds(data, defaults) {
  for (const [k, d] of Object.entries(defaults)) {
    if (!d || typeof d !== 'object') continue;
    const v = data[k];
    if (!v || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(d)) data[k] = structuredClone(d);
    else if (!Array.isArray(d)) rightKinds(v, d);
  }
  return data;
}

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch === undefined ? base : patch;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k]) && base[k] !== null) {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

module.exports = { AppConfig, DEFAULTS, deepMerge };
