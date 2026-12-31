// Where an open game is, read from the lines of its log as they come:
// a world opened to LAN (and its port), or a server it joined. Used to say
// where friends can join (the "Abierto en tu red" notice, Discord's "Unirse").
//   const g = new GameState(); g.lines(id, ['[Server thread/INFO]: Started serving on 51234']);
//   g.get(id) → { lan: { port: 51234 }, server: null, world: true }

// each version of the game says it its own way
const LAN_OPEN = [
  /^Published LAN server on port (\d{2,5})\b/, // 26.2 and later
  /^Started serving on (\d{2,5})\b/, // 1.13 to 26.1
  /^Local game hosted on port (\d{2,5})\b/,
  /^Started on (\d{2,5})\b/, // 1.12 and before
  /^Publish(?:ed|ing) (?:to|on) LAN.*?\bport (\d{2,5})\b/i,
];
// 26.2 and later: closed to LAN, and the world goes on
const LAN_CLOSED = /^Unpublishing integrated server\b/;
const JOINING = /^Connecting to ([A-Za-z0-9._\-[\]:]{1,253}), (\d{1,5})\b/;
const LEFT_SERVER = [/^Client disconnected with reason/, /^Couldn't connect to server/, /^Stopping!/];
const LEFT_WORLD = [/^Stopping (?:singleplayer )?server\b/, /^Stopping!/];
// only the game's own server says these: a world of one player ("Loaded N
// advancements" doesn't count, the game says it on joining a server too)
const IN_WORLD = [/^Starting integrated minecraft server/, /^Preparing spawn area/, /^Changing view distance to/];

// what a log line says, without its time, thread and logger; '' for the chat
// (anyone can write "Connecting to …" there)
//   [12:00:01] [Render thread/INFO]: Connecting to a.b, 25565
//   [12:00:01] [Render thread/INFO] (Minecraft) Connecting to a.b, 25565     (Fabric)
//   [30Dec2026 12:00:01.123] [Render thread/INFO] [net.minecraft…/]: Connecting to a.b, 25565     (Forge)
//   2013-07-01 12:00:01 [CLIENT] [INFO] Connecting to a.b, 25565     (1.6 and before)
const HEAD = /^(?:\d{4}-\d\d-\d\d \d\d:\d\d:\d\d (?:\[[^\]]*\] ){1,3}|(?:\[[^\]]*\d\d:\d\d:\d\d[^\]]*\] )?\[[^\]]*\/[A-Z]+\](?: \[[^\]]*\])?(?:: | \([^)]*\) ))/;
// (a line with no thread in front is the rest of a longer message)
function said(line) {
  if (line.includes('[CHAT]')) return '';
  const head = HEAD.exec(line);
  return head ? line.slice(head[0].length) : '';
}

// The reason a server gives to close the connection goes in the log as it
// comes: after a line break it can write what looks like another line of the
// game's, with any time in front. It all arrives at once, so in the moment
// after a disconnection a line may be the server's: also one whose time goes
// back, or hasn't come yet when it is read.
const MOMENT = 2; // seconds
const CLOCK = /^(?:\d{4}-\d\d-\d\d |\[(?:[^\]]{0,20} )?)(\d\d):(\d\d):(\d\d)/;
// seconds from b to a, of two times of day less than 12 hours apart
const between = (b, a) => ((a - b + 129600) % 86400) - 43200;
class Disconnections {
  constructor() {
    this.at = null; // when the last one was, by the log's clock
  }

  // Whether a line may be a server's. now: when it was read, or its file last written
  mayBeServers(line, now = null) {
    const m = CLOCK.exec(line);
    const at = m && Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (this.at !== null) {
      if (at === null || between(this.at, at) < MOMENT) return true;
      if (now !== null) {
        const d = new Date(now);
        const read = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
        // (a disconnection that hasn't come yet either: the log goes by another clock)
        if (between(this.at, read) >= 0 && between(at, read) < 0) return true;
      }
    }
    this.at = at !== null && /disconnect/i.test(said(line)) ? at : null;
    return false;
  }
}

// The game's own "Stopping!", which it writes when the player quits, in the
// end of its log: not someone saying it in the chat, nor a server, and with no
// other game after it. writtenAt: when the log was last written (ms)
function quitIn(text, writtenAt = null) {
  const gone = new Disconnections();
  let quit = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.slice(0, 2000);
    if (gone.mayBeServers(l, writtenAt)) continue;
    const line = said(l);
    if (/^Stopping!\s*$/.test(line)) quit = true;
    else if (JOINING.test(line) || /^Starting integrated minecraft server/.test(line)) quit = false;
  }
  return quit;
}

// The game's own "Out of memory": it stays open, with a screen that says so
// (1.12 and before write nothing)
const outOfMemoryIn = (text) => String(text).split(/\r?\n/).some((l) => /^Out of memory\s*$/.test(said(l.slice(0, 2000))));

// Fabric or Quilt refusing to open the game with those mods (one that lacks
// another, or two that don't go together): it writes this and ends
const REFUSED = /^Incompatible mods?(?: set)?(?: found)?!/;
const REFUSED_ERROR = /^(?:net\.fabricmc|org\.quiltmc)\.loader\.[\w.$]{0,200}(?:Formatted|Resolution|Solving)\w{0,40}Exception\b/;
function refusedIn(text) {
  for (const l of String(text).split(/\r?\n/)) {
    const line = said(l.slice(0, 2000));
    if (REFUSED.test(line) || REFUSED_ERROR.test(l)) return true;
    // (it got to a server: it opened, and what comes next may be the server's)
    if (/disconnect/i.test(line)) return false;
  }
  return false;
}

// The game has its window from here on (its libraries say so just before
// it): 1.14 and later, and the ones before
const showsWindow = (list) => list.some((l) => /^(?:Backend library|LWJGL Version): /.test(said(String(l).slice(0, 2000))));

const portOk = (p) => Number.isInteger(p) && p > 0 && p < 65536;

class GameState {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.games = new Map();
    this.gone = new Map(); // id -> its Disconnections
  }

  get(id) {
    return this.games.get(id) || null;
  }

  // what get() said in an earlier run of Havi Hub, with the game still open
  set(id, w) {
    const g = { lan: w.lan && portOk(w.lan.port) ? { port: w.lan.port } : null, server: w.server && portOk(w.server.port) ? { host: String(w.server.host), port: w.server.port } : null, world: Boolean(w.world) };
    this.games.set(id, g);
    this.onChange(id, { ...g });
  }
  // a game ended
  end(id) {
    this.gone.delete(id);
    if (this.games.delete(id)) this.onChange(id, null);
  }

  lines(id, list) {
    let g = this.games.get(id);
    if (!g) {
      g = { lan: null, server: null, world: false };
      this.games.set(id, g);
    }
    if (!this.gone.has(id)) this.gone.set(id, new Disconnections());
    const gone = this.gone.get(id);
    const before = JSON.stringify(g);
    for (const raw of list || []) {
      const l = String(raw).slice(0, 2000);
      const servers = gone.mayBeServers(l, Date.now());
      const line = said(l);
      if (!line) continue;
      if (LEFT_SERVER.some((re) => re.test(line))) g.server = null;
      if (LEFT_WORLD.some((re) => re.test(line))) {
        g.lan = null;
        g.world = false;
      }
      // (what a server may have written closes, at most, what it closed itself)
      if (servers) continue;
      let m;
      for (const re of LAN_OPEN) {
        if ((m = re.exec(line))) {
          const port = Number(m[1]);
          if (portOk(port)) {
            g.lan = { port };
            g.server = null;
          }
          break;
        }
      }
      if (LAN_CLOSED.test(line)) g.lan = null;
      if ((m = JOINING.exec(line))) {
        const port = Number(m[2]);
        // 1.8 writes a server found through its DNS record with a dot at the end
        g.server = portOk(port) ? { host: m[1].replace(/\.$/, ''), port } : null;
        g.lan = null;
        g.world = false;
      }
      if (IN_WORLD.some((re) => re.test(line))) {
        g.world = true;
        g.server = null;
      }
    }
    if (JSON.stringify(g) !== before) this.onChange(id, { ...g });
  }
}

module.exports = { GameState, said, quitIn, outOfMemoryIn, refusedIn, showsWindow };
