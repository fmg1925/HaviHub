// What the main process tells the page ('event' messages: a game that closed,
// settings that changed…). While the window is put away in the tray (sleep.js)
// there is no page: what it must still hear about waits for it.
const path = require('node:path');
const state = require('./state');
const tray = require('./tray');
const gameAssets = require('./game-assets');

let rendererReady = true;

// what is kept of a game after it ends (its worlds' points, its settings, its
// record): a terminal, which closes with the game, waits for it (src/cli/core.js)
const keeping = new Set();
function keep(p) {
  keeping.add(p);
  p.finally(() => keeping.delete(p));
}
const unfinished = () => keeping.size > 0;
async function settled() {
  while (keeping.size) await Promise.all(keeping);
}

const gameStarted = new Map(); // instance id -> when its game started

function worldPointsOnRunning(payload) {
  if (payload.running) {
    if (!gameStarted.has(payload.id)) gameStarted.set(payload.id, Date.now());
    return;
  }
  const since = gameStarted.get(payload.id);
  gameStarted.delete(payload.id);
  const svc = state.services && state.services.worldpoints;
  const on = !state.config || state.config.get().worldPoints !== false;
  if (!svc || !on || !since || payload.failed) return;
  keep(
    svc
      .afterGame(payload.id, since - 2000)
      .then((kept) => kept.length && emit('worldpoints:changed', { id: payload.id, folders: kept }))
      .catch((e) => console.error('world points', e.message)),
  );
}

// The mods of a game that just closed whose sums came from the disk: read
// again, a little at a time and with no game open (filesums.js)
async function recheckSums(id) {
  const { instances, launcher } = state.services;
  const { gameDirOf } = require('../prism/instances');
  const rest = (ms) => new Promise((r) => setTimeout(r, ms).unref());
  await rest(20000);
  const mods = path.join(gameDirOf(await instances.locate(id)), 'mods');
  const wrong = await require('../filesums').fileSums.recheck(mods, {
    wait: async () => {
      do await rest(100);
      while (launcher.anyEngineRunning());
    },
  });
  if (wrong.length) console.warn(`mods that are not what was noted (${id}): ${wrong.map((f) => path.basename(f)).join(', ')}`);
}

// kept only if the person lets the time played be kept (Ajustes → Privacidad →
// Tiempo de juego), and not of a measurement's game
async function notePlayed(payload) {
  const { playlog, instances } = state.services;
  if (payload.running) return playlog.onRunning(payload, {});
  const m = require('./bench').status();
  const inst = await instances.get(payload.id).catch(() => null);
  const { IniFile, asBool } = require('../util/ini');
  const cfg = state.ctx ? await IniFile.load(path.join(state.ctx.dataDir, 'prismlauncher.cfg')).catch(() => null) : null;
  const on = asBool(cfg ? cfg.get('RecordGameTime') : undefined, true) && !(m && m.id === payload.id);
  return playlog.onRunning(payload, { name: (inst && inst.name) || payload.id, mc: (inst && inst.mcVersion) || '', on });
}

let heldEvents = [];

// who else hears what the page does: the terminal (src/cli, desk.js)
const listeners = new Set();
function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(channel, payloadIn) {
  const payload = channel === 'config:changed' && state.config ? state.config.snapshot() : payloadIn;
  // Discord: "Jugando X en Havi Hub" while a game is open
  if (channel === 'instance:running' && !state.windowless) require('./discord-presence').onRunning(payload);
  // a game open: its world opened to LAN is said on the virtual networks too (lanworlds.js)
  if (channel === 'instance:running') require('./lanworlds').onRunning(payload);
  // its questions about sites, counted for each game (firewall.js)
  if (channel === 'instance:running') require('./firewall').onRunning(payload);
  if (channel === 'instance:running') require('./fullscreen').onRunning(payload);
  // the last profiles played, in the icon's menu (recents.js)
  if (channel === 'instance:running' || channel === 'instances:changed') require('./recents').soon();
  // Havi Hub out of the way once the game is there, and the start's own task (away.js, launchtask.js)
  if (channel === 'instance:running') {
    require('./away').onRunning(payload);
    require('./launchtask').onRunning(payload);
  }
  if (channel === 'instance:running' && payload && payload.running === false && state.services && state.services.gamestate) state.services.gamestate.end(payload.id);
  if (channel === 'instance:running' && payload && payload.running === false && !state.windowless) setTimeout(payload.crash || payload.failed ? tray.bringToFront : tray.restoreAfterGame, 400);
  // a first game may just have been downloaded: its textures can be used now
  const mcAssets = gameAssets.currentMcAssets();
  if (channel === 'instance:running' && mcAssets && !mcAssets.lastKey) mcAssets.recheck().catch(() => {});
  // a benchmark run: how its game ended (a crash is a result too)
  if (channel === 'instance:running' && payload && payload.running === false) require('./bench').onGameEnded(payload);
  // the engine: a game that got going, or one that never did (engine.js). Not
  // when it is known why: the Java, or its arguments, is not the engine's fault
  if (channel === 'instance:running' && payload && state.engine) {
    if (payload.running && payload.preparing === false) state.engine.gameStarted().catch(() => {});
    else if (payload.running === false && payload.failed && !payload.why) state.engine.gameFailed().catch((e) => console.error('engine game check', e));
  }
  // the look for a new version of Havi Hub that waited for the game (appupdate.js)
  if (channel === 'instance:running' && payload && payload.running === false && state.updater) state.updater.afterGame();
  // what the player changed in that game, for the other profiles (sharedsettings.js)
  if (channel === 'instance:running' && payload && payload.running === false && payload.id && state.services && state.services.sharedsettings) {
    keep(
      state.services.sharedsettings
        .afterGame(payload.id)
        .then((r) => r && (r.options.length || r.servers) && emit('sharedsettings:changed', { id: payload.id }))
        .catch((e) => console.error('shared settings', e.message)),
    );
  }
  // when it was played, for "Tu año en Minecraft" (../playlog.js)
  if (channel === 'instance:running' && payload && payload.id && state.services && state.services.playlog) {
    const noted = notePlayed(payload).catch((e) => console.error('play log', e.message));
    if (payload.running === false) keep(noted); // (as it opens there is nothing to wait for)
  }
  // what its mods export, out of the sandbox (exports.js)
  if (channel === 'instance:running' && payload && payload.id) {
    const last = require('./exports').onRunning(payload, emit);
    if (last) keep(last);
  }
  // a restore point of each world played in that game (prism/worldpoints.js)
  if (channel === 'instance:running' && payload && payload.id) worldPointsOnRunning(payload);
  if (channel === 'instance:running' && payload && payload.running === false && payload.id && !payload.error && state.services) recheckSums(payload.id).catch(() => {});
  // a recorded game's activity (activity.js) into the profile's record
  if (channel === 'instance:running' && payload && payload.running === false && state.services && state.services.activity) {
    keep(
      state.services.activity
        .onGameEnded(payload)
        .then(async (r) => {
          if (!r) return;
          emit('activity:recorded', { id: payload.id, run: r.run });
          // what the mods did, as notes to review (modreview.js)
          const added = state.services.modreview ? await state.services.modreview.fromActivity(payload.id, r) : 0;
          if (added) emit('modreview:changed', { added });
        })
        .catch((e) => console.error('activity', e.message)),
    );
  }
  for (const fn of [...listeners]) fn(channel, payload);
  if (state.windowless) return;
  if (!rendererReady) {
    // the window is asleep (or just waking up): keep what its page must still
    // hear about (a game that closed or crashed, a request to open something)
    const keep = channel === 'app:launch-request' || channel === 'app:open-pack' || channel === 'update:ready' || channel === 'update:available' || channel === 'sandbox:netAsk' || channel === 'game:dropped' || channel === 'toast' || (channel === 'instance:running' && payload && payload.running === false);
    if (keep) {
      heldEvents.push([channel, payload]);
      if (heldEvents.length > 50) heldEvents.shift();
    }
    return;
  }
  if (state.win && !state.win.isDestroyed()) state.win.webContents.send('event', channel, payload);
}

// the window is being put away: from now on, events wait for its next page
function holdEvents() {
  rendererReady = false;
  heldEvents = [];
}

// the page of a window that woke up is ready: it gets what it missed
function pageReady() {
  if (rendererReady) return;
  rendererReady = true;
  const held = heldEvents;
  heldEvents = [];
  for (const [channel, payload] of held) if (state.win && !state.win.isDestroyed()) state.win.webContents.send('event', channel, payload);
}

// tests only: say something to the page the way the services do
function listenForTestEvents() {
  if (process.env.HAVIHUB_MOCK_NET) process.on('havihub-test-emit', (channel, payload) => emit(channel, payload));
}

Object.assign(module.exports, { emit, subscribe, unfinished, settled, holdEvents, pageReady, listenForTestEvents });
