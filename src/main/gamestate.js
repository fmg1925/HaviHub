// Where an open game is, read from the lines of its log as they come:
// a world opened to LAN (and its port), or a server it joined. Used to say
// where friends can join (the "Abierto en tu red" notice, Discord's "Unirse").
//   const g = new GameState(); g.lines(id, ['[Server thread/INFO]: Started serving on 51234']);
//   g.get(id) → { lan: { port: 51234 }, server: null, world: true }

// each version of the game says it its own way
const LAN_OPEN = [
  /Started serving on (\d{2,5})\b/, // 1.17 and later
  /Local game hosted on port (\d{2,5})\b/,
  /\bStarted on (\d{2,5})\b/, // 1.12 and before
  /Publish(?:ed|ing) (?:to|on) LAN.*?\bport (\d{2,5})\b/i,
];
const JOINING = /Connecting to ([A-Za-z0-9.\-[\]:]{1,253}), (\d{1,5})\b/;
const LEFT = [/Stopping (?:singleplayer )?server\b/, /Stopping!/];
const IN_WORLD = [/Loaded \d+ advancements/, /Preparing spawn area/, /Changing view distance to/];

class GameState {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.games = new Map();
  }

  get(id) {
    return this.games.get(id) || null;
  }

  // a game started or ended
  start(id) {
    this.games.set(id, { lan: null, server: null, world: false });
  }
  end(id) {
    if (this.games.delete(id)) this.onChange(id, null);
  }

  lines(id, list) {
    let g = this.games.get(id);
    if (!g) {
      g = { lan: null, server: null, world: false };
      this.games.set(id, g);
    }
    const before = JSON.stringify(g);
    for (const raw of list || []) {
      const line = String(raw).slice(0, 2000);
      let m;
      for (const re of LAN_OPEN) {
        if ((m = re.exec(line))) {
          const port = Number(m[1]);
          if (port > 0 && port < 65536) g.lan = { port };
          break;
        }
      }
      if ((m = JOINING.exec(line))) {
        const port = Number(m[2]);
        g.server = port > 0 && port < 65536 ? { host: m[1], port } : null;
        g.lan = null;
        g.world = false;
      }
      if (IN_WORLD.some((re) => re.test(line))) {
        g.world = true;
        g.server = null;
      }
      if (LEFT.some((re) => re.test(line))) {
        g.lan = null;
        g.world = false;
      }
    }
    if (JSON.stringify(g) !== before) this.onChange(id, { ...g });
  }
}

module.exports = { GameState };
