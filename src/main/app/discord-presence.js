// "Jugando X en Havi Hub" in the person's Discord profile while a game is open
// (Ajustes → Privacidad). Uses the Discord app on this computer, if it is
// running; nothing happens when it isn't.
const { DiscordIpc, fitText } = require('../discord');
const { DISCORD_APP_ID } = require('../buildinfo');
const state = require('./state');

const LOADER = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', liteloader: 'LiteLoader' };
const playing = new Map(); // instance id -> { startedAt, at }
let client = null;
let retry = null;
let busy = Promise.resolve();

function settings() {
  const c = (state.config && state.config.get().discord) || {};
  return { enabled: c.enabled !== false, showProfile: c.showProfile !== false, appId: String(c.appId || DISCORD_APP_ID || '').trim() };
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
  return {
    details: fitText(s.showProfile && name ? (es ? `Jugando ${name}` : `Playing ${name}`) : mc, 'Minecraft'),
    state: fitText(s.showProfile ? [mc, loader].filter(Boolean).join(' · ') : es ? 'en Havi Hub' : 'on Havi Hub', 'Minecraft'),
    timestamps: { start: startedAt || Date.now() },
    assets: { large_image: 'havihub', large_text: 'Havi Hub' },
    buttons: [{ label: es ? 'Descargar Havi Hub' : 'Get Havi Hub', url: 'https://havihub.github.io' }],
    instance: false,
  };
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
    client.onClose = () => scheduleRetry();
  }
  return client.connect().catch(() => false);
}

// Discord opened after the game: try again now and then while one is open
function scheduleRetry() {
  if (retry || !playing.size) return;
  retry = setTimeout(() => {
    retry = null;
    update();
  }, 30000);
  retry.unref();
}

function update() {
  busy = busy.then(async () => {
    const s = settings();
    if (!s.enabled || !s.appId || !playing.size) {
      if (client && client.connected) {
        await client.setActivity(null).catch(() => {});
        // the game closed: leave Discord's socket after a moment
        if (!playing.size || !s.enabled) client.close();
      }
      return;
    }
    if (!(await connect())) return scheduleRetry();
    // more than one game: the last one started
    const [id, p] = [...playing.entries()].sort((a, b) => b[1].at - a[1].at)[0];
    await client.setActivity(await activityFor(id, p.startedAt)).catch((e) => console.error('discord', e.message));
  });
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
  } else playing.delete(payload.id);
  update();
}

// Ajustes changed (on/off, profile name, app id)
function refresh() {
  return update();
}

function shutdown() {
  if (client) client.close();
  client = null;
}

module.exports = { onRunning, refresh, shutdown, settings, activityFor };
