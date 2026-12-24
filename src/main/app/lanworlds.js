// The worlds opened to LAN nearby (../lanworlds.js), heard while someone
// looks at them (Servidores → En tu red) or while a game started here is
// open (to say its world again on Radmin VPN, Hamachi and ZeroTier).
const { LanWorlds } = require('../lanworlds');
const netkinds = require('../netkinds');
const { isHere } = require('../joinsecret');
const state = require('./state');
const { emit } = require('./events');

let worlds = null;
let watchers = 0;
const games = new Set();
let netTimer = null;

// Ajustes → Privacidad: a world opened here, said on the virtual networks too
const repeatOn = () => !state.config || state.config.get().lanRepeat !== false;

function make() {
  // the tests play a friend's world from this same computer: it is told by its name
  const peer = process.env.HAVIHUB_TEST_LAN_PEER;
  const isOwn = peer ? (address, motd, mine) => mine && !motd.includes(peer) : null;
  if (!worlds) worlds = new LanWorlds({ onChange: (list) => emit('lanworlds:changed', list), repeat: repeatOn, isOwn });
  return worlds;
}

function ensure() {
  make();
  if (watchers > 0 || games.size) {
    worlds.start();
    // a VPN turned on or off while listening
    if (!netTimer) {
      netTimer = setInterval(() => worlds && worlds.refresh(), 15000);
      netTimer.unref?.();
    }
  } else {
    worlds.stop();
    clearInterval(netTimer);
    netTimer = null;
  }
}

function watch() {
  watchers++;
  ensure();
  return list();
}
function unwatch() {
  watchers = Math.max(0, watchers - 1);
  ensure();
}
// the page that was looking is gone (the window put away): nobody looks now
function forget() {
  watchers = 0;
  ensure();
}
function list() {
  return worlds ? worlds.list() : [];
}

// from events.emit('instance:running', …)
function onRunning(payload) {
  if (!payload || !payload.id) return;
  if (payload.running) games.add(payload.id);
  else games.delete(payload.id);
  ensure();
}

// where friends reach a world of this computer, network by network
function reachAt(port) {
  return make().reachAt(port);
}

// …and an open game (gamestate.js): its world, or a server on this same computer
function reachOf(where) {
  if (!where) return [];
  if (where.lan) return reachAt(where.lan.port);
  return where.server && isHere(where.server.host) ? reachAt(where.server.port) : [];
}

// what the page shows of an open game: where it is, the addresses friends
// reach it at when it is on this computer, and the network of a friend's
// world joined
function seen(where) {
  const server = where && where.server;
  return { where, reach: reachOf(where), net: server && !isHere(server.host) ? netkinds.networkOfFriend(server.host) : null };
}

function shutdown() {
  watchers = 0;
  games.clear();
  ensure();
}

module.exports = { watch, unwatch, forget, list, onRunning, seen, shutdown };
