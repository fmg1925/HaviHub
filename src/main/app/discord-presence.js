// "Jugando X en Havi Hub" in the person's Discord profile while a game is open
// (Ajustes → Privacidad). Uses the Discord app on this computer, if it is
// running; nothing happens when it isn't.
//
// With a world opened to LAN or a server joined (gamestate.js), friends can
// join: the person invites from any chat's "+" in Discord, and their friends
// see "Pedir unirse", which is answered yes or no here
// and the friend's Havi Hub gets where the game is and starts theirs there
// (both wait in takePending until the page asks for them: discord:pending).
// Havi Hub stays connected to Discord while it is open (not only while
// playing) to hear that.
const { DiscordIpc, fitText } = require('../discord');
const { DISCORD_APP_ID } = require('../buildinfo');
const joinsecret = require('../joinsecret');
const netkinds = require('../netkinds');
const state = require('./state');
const { emit } = require('./events');
const tray = require('./tray');
const applog = require('../applog');
const { registerWithDiscord } = require('./discord-register');

const where = new Map(); // instance id -> gamestate's { lan, server }
// a party per game: the same while it stays open
const parties = new Map();
// how many Discord says fit (a world opened to LAN takes 8 players)
const PARTY_MAX = 8;
let listening = false;
// what Discord said that the page still has to ask about: the window may be
// put away in the tray, or just opening (Discord opens Havi Hub for a "Unirse")
const PENDING_MS = 30 * 60 * 1000;
let pendingJoin = null; // { to, at }
let pendingAsks = []; // [{ userId, name, at }]

const LOADER = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', liteloader: 'LiteLoader' };
const playing = new Map(); // instance id -> { startedAt, at }
let client = null;
let retry = null;
let busy = Promise.resolve();

function settings() {
  const c = (state.config && state.config.get().discord) || {};
  return { enabled: c.enabled !== false, showProfile: c.showProfile !== false, joinable: c.joinable !== false, appId: String(c.appId || DISCORD_APP_ID || '').trim() };
}

// what a friend needs to join this game, or '' (nowhere to join)
async function secretFor(id, inst) {
  const w = where.get(id);
  if (!w || !inst) return '';
  const base = { mc: inst.mcVersion, loader: (inst.loader && inst.loader.id) || 'vanilla' };
  if (w.server && !joinsecret.isHere(w.server.host)) return joinsecret.encode({ ...base, server: w.server });
  // a world opened to LAN, or a server on this same computer: this computer's addresses
  const port = w.lan ? w.lan.port : w.server ? w.server.port : 0;
  return port ? joinsecret.encode({ ...base, port, addresses: netkinds.networks().map((n) => n.address) }) : '';
}

async function activityFor(id, startedAt) {
  const s = settings();
  let inst = null;
  try {
    inst = state.services && state.services.instances ? await state.services.instances.get(id) : null;
  } catch {
    inst = null;
  }
  const mc = inst && inst.mcVersion ? `Minecraft ${inst.mcVersion}` : 'Minecraft';
  const loader = inst && inst.loader ? LOADER[inst.loader.id] || inst.loader.name || '' : '';
  const name = inst ? inst.name : '';
  const es = !state.config || /^es/i.test(state.config.get().language || require('electron').app.getLocale() || 'es');
  const activity = {
    details: fitText(s.showProfile && name ? (es ? `Jugando ${name}` : `Playing ${name}`) : mc, 'Minecraft'),
    state: fitText(s.showProfile ? [mc, loader].filter(Boolean).join(' · ') : es ? 'en Havi Hub' : 'on Havi Hub', 'Minecraft'),
    timestamps: { start: startedAt || Date.now() },
    assets: { large_image: 'havihub', large_text: 'Havi Hub' },
    buttons: [{ label: es ? 'Descargar Havi Hub' : 'Get Havi Hub', url: 'https://havihub.github.io' }],
    instance: false,
  };
  // friends can join: Discord shows its own "Pedir unirse" (it takes no other buttons with it)
  const secret = s.joinable ? await secretFor(id, inst) : '';
  if (secret) {
    if (!parties.has(id)) parties.set(id, require('node:crypto').randomUUID());
    delete activity.buttons;
    // without a size with room in it, Discord offers no invite at all
    activity.party = { id: parties.get(id), size: [1, PARTY_MAX] };
    activity.instance = true;
    activity.secrets = { join: secret };
  }
  return activity;
}

async function connect() {
  const s = settings();
  if (!s.enabled || !s.appId) return false;
  if (client && client.clientId !== s.appId) {
    client.close();
    client = null;
  }
  if (!client) {
    client = new DiscordIpc(s.appId);
    client.onClose = () => {
      listening = false;
      scheduleRetry();
    };
    client.onEvent = onDiscordEvent;
  }
  const ok = await client.connect().catch(() => false);
  // a friend's "Unirse", and friends asking to join this game
  if (ok && !listening) {
    listening = true;
    for (const evt of ['ACTIVITY_JOIN', 'ACTIVITY_JOIN_REQUEST']) await client.subscribe(evt).catch(() => {});
  }
  return ok;
}

function onDiscordEvent(evt, data) {
  if (evt === 'ACTIVITY_JOIN') {
    const to = joinsecret.decode(data.secret);
    applog.write('INFO', [`[discord] a friend's game to join${to ? '' : ' (not understood)'}`]);
    if (!to) return;
    pendingJoin = { to, at: Date.now() };
    emit('discord:pending', {});
    tray.bringToFront();
  } else if (evt === 'ACTIVITY_JOIN_REQUEST' && data.user && /^\d{1,24}$/.test(String(data.user.id))) {
    const u = data.user;
    const ask = { userId: String(u.id), name: fitText(String(u.global_name || u.username || ''), '').slice(0, 64).trim(), at: Date.now() };
    pendingAsks = [...pendingAsks.filter((a) => a.userId !== ask.userId), ask].slice(-20);
    emit('discord:pending', {});
    tellAsk(ask.name);
  }
}

// a friend asks to join while the game covers Havi Hub: the desktop says it too
function tellAsk(name) {
  if (state.win && !state.win.isDestroyed() && state.win.isFocused()) return;
  try {
    const { Notification } = require('electron');
    if (!Notification.isSupported()) return;
    const n = new Notification({
      title: tray.words({ es: `${name || 'Alguien'} quiere unirse a tu partida`, en: `${name || 'Someone'} wants to join your game`, pt: `${name || 'Alguém'} quer entrar no seu jogo` }),
      body: tray.words({ es: 'Haz clic para responder.', en: 'Click to answer.', pt: 'Clique para responder.' }),
    });
    n.on('click', tray.showWindow);
    n.show();
  } catch {
    /* only a heads-up */
  }
}

// what waits for the page, taken once: { join, asks }
function takePending() {
  const fresh = (x) => x && Date.now() - x.at < PENDING_MS;
  const r = { join: fresh(pendingJoin) ? pendingJoin.to : null, asks: pendingAsks.filter(fresh).map(({ userId, name }) => ({ userId, name })) };
  pendingJoin = null;
  pendingAsks = [];
  return r;
}

// the answer to a friend who asked to join
async function answerJoin(userId, accept) {
  if (!/^\d{1,24}$/.test(String(userId)) || !client || !client.connected) return false;
  await client.request(accept ? 'SEND_ACTIVITY_JOIN_INVITE' : 'CLOSE_ACTIVITY_REQUEST', { user_id: String(userId) });
  return true;
}

// Discord opened after the game: try again now and then while one is open
function scheduleRetry(ms = 30000) {
  if (retry || (!playing.size && !settings().joinable)) return;
  retry = setTimeout(() => {
    retry = null;
    update();
  }, ms);
  retry.unref();
}

function update() {
  // (one that goes wrong doesn't stop the ones after it)
  busy = busy.then(async () => {
    const s = settings();
    if (!s.enabled || !s.appId || !playing.size) {
      if (client && client.connected) {
        await client.setActivity(null).catch(() => {});
        // the game closed: leave Discord's socket, unless a friend's "Unirse" may come
        if (!s.enabled || !s.joinable) client.close();
      } else if (s.enabled && s.appId && s.joinable && !playing.size) {
        // stay where a friend's "Unirse" reaches this computer
        if (!(await connect())) scheduleRetry();
      }
      return;
    }
    if (!(await connect())) return scheduleRetry();
    // (the game closed while Discord answered: its own update, after this one, says so)
    if (!playing.size) return;
    // more than one game: one friends can join, or the last one started
    const [id, p] = [...playing.entries()].sort((a, b) => Number(where.has(b[0])) - Number(where.has(a[0])) || b[1].at - a[1].at)[0];
    await client.setActivity(await activityFor(id, p.startedAt)).catch((e) => {
      console.error('discord', e.message);
      scheduleRetry(5000); // it didn't take it: told again
    });
  }).catch((e) => console.error('discord', e.message));
  return busy;
}

// from events.emit('instance:running', …)
function onRunning(payload) {
  if (!payload || !payload.id) return;
  if (payload.running) {
    if (!playing.has(payload.id)) playing.set(payload.id, { startedAt: payload.startedAt || Date.now(), at: Date.now() });
    else if (payload.startedAt) playing.get(payload.id).startedAt = payload.startedAt;
    // still preparing (downloading the game): shown once it starts
    if (payload.preparing) return;
  } else {
    playing.delete(payload.id);
    where.delete(payload.id);
    parties.delete(payload.id);
  }
  update();
}

// from gamestate.js: a world opened to LAN, a server joined, or neither
function onWhere(id, w) {
  const before = JSON.stringify(where.get(id) || null);
  if (w && (w.lan || w.server)) where.set(id, { lan: w.lan, server: w.server });
  else where.delete(id);
  if (JSON.stringify(where.get(id) || null) === before) return;
  // (where exactly is not for a log)
  applog.write('INFO', [`[game] ${id}: ${!w ? 'closed' : w.server ? 'in a server' : w.lan ? 'open to LAN' : 'not in a server'}`]);
  if (playing.has(id)) update();
}

// Ajustes changed (on/off, profile name, app id)
function refresh() {
  register();
  return update();
}

// Discord opens Havi Hub for a friend's "Unirse" when it is closed (discord-register.js)
function register() {
  const s = settings();
  registerWithDiscord(s.appId, s.enabled && s.joinable).catch((e) => console.error('discord register', e.message));
}

function start() {
  register();
  return update();
}

// Discord opened Havi Hub ("discord-<id>://"): a friend's game comes next,
// through its socket
function openedByDiscord(argv) {
  const { appId } = settings();
  if (!appId || !(argv || []).slice(1).some((a) => String(a).toLowerCase().startsWith(`discord-${appId}:`))) return false;
  tray.showWindow();
  update();
  return true;
}

function shutdown() {
  if (client) client.close();
  client = null;
}

module.exports = { onRunning, onWhere, answerJoin, takePending, openedByDiscord, refresh, shutdown, settings, activityFor, start };
