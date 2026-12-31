// What the parts of the main process share. One object, so every part sees
// the current value: the window is replaced when it wakes from the tray, the
// data folder and its services when the person picks another folder.
module.exports = {
  win: null, // the main window (null while put away in the tray, see sleep.js)
  windowless: false, // true in the terminal (src/cli/core.js): no window, tray or Discord
  config: undefined, // AppConfig (appconfig.js), loaded once the app is ready
  ctx: null, // PrismContext for Havi Hub's own data folder
  dataProblem: null, // { dir, why }: the data folder could not be opened (datadir.js); nothing is loaded
  services: null, // instances, content, platforms… (services.js)
  engine: null, // EngineManager: the private Prism Launcher build (engine.js)
  updater: null, // AppUpdater: Havi Hub's own updates (appupdate.js)
  sharing: null, // profiles shared with Prism Launcher (sharing.js)
  openGames: null, // the search for games left open by an earlier run, a promise (services.js)
  login: null, // a Microsoft sign-in going on through the engine
  tray: null, // the icon next to the clock while hidden (tray.js)
  quitting: false, // true once the user really quits (tray menu, update, etc.)
  prismCfgKey: '', // FlameKeyOverride from the engine's settings, when the person put it there
  prismModrinthToken: '', // ModrinthToken from the engine's settings
  metaUrl: '', // MetaURLOverride from the engine's settings
  allowedRoots: [], // folders the page may show files from (protocol.js)
  wideRoots: [], // profiles' folders that are a whole disk or the person's folder (urls.js tooWide)
  extraRoots: new Set(), // import sources the renderer may show images from
};
