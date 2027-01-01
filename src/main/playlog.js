// When each profile was played: for "Tu año en Minecraft". It stays on this
// computer. Noted as each game ends (playlog.json) and, for what was played
// before Havi Hub noted it, read from the games' own logs: each one's name says
// its day, and its lines, the hour it began and ended.
//
// The logs are the game's, and a mod can write what it wants there: they are
// read by size and without following links, only the hours are taken from them,
// and nothing longer than a day counts.
const path = require('node:path');
const zlib = require('node:zlib');
const { readJsonState, setAside, writeJson } = require('./util/fsx');
const gamefs = require('./util/gamefs');
const { IniFile, asBool } = require('./util/ini');
const { gameDirOf } = require('./prism/instances');

const HOUR = 3600 * 1000;
const LONGEST = 24 * HOUR;
const SHORTEST = 60 * 1000; // (one that opened and closed)
const MAX_LOG = 6 * 1024 * 1024; // compressed
const MAX_TEXT = 80 * 1024 * 1024; // and what comes out of it
const NAME = /^(\d{4})-(\d{2})-(\d{2})-\d+\.log\.gz$/;
const TIME = /^\[(?:\d{1,2}[A-Za-z]{3}\d{4} )?(\d{2}):(\d{2}):(\d{2})/;

const at = (line) => {
  const m = TIME.exec(line);
  return m && Number(m[1]) < 24 ? ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 : null;
};

// The hours a log's text begins and ends at, and how long that is (a game that
// goes past midnight begins the day again)
function spanOf(text) {
  let first = null;
  let last = null;
  let days = 0;
  for (const line of text.split('\n')) {
    const t = at(line);
    if (t === null) continue;
    if (first === null) first = t;
    else if (last !== null && last - t > 12 * HOUR) days++;
    last = t;
  }
  return first === null ? null : { first, length: last - first + days * LONGEST };
}

const gunzip = (buf) =>
  new Promise((resolve) => {
    zlib.gunzip(buf, { maxOutputLength: MAX_TEXT }, (e, out) => resolve(e ? null : out.toString('latin1')));
  });

// A profile's games, from its logs. known: { "<name>|<size>": [start, end] | 0 },
// what was read before; it is filled in
async function fromLogs(root, known = {}) {
  const game = gameDirOf(root);
  const dir = path.join(game, 'logs');
  for (const e of (await gamefs.readdir(game, dir)) || []) {
    const m = NAME.exec(e.name);
    if (!m) continue;
    const file = path.join(dir, e.name);
    const st = await gamefs.stat(game, file);
    if (!st || !st.isFile() || st.size > MAX_LOG) continue;
    const key = `${e.name}|${st.size}`;
    if (known[key] === undefined) {
      const buf = await gamefs.readFile(game, file, { max: MAX_LOG });
      const span = buf && spanOf((await gunzip(buf)) || '');
      const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
      known[key] = span && span.length >= SHORTEST && span.length <= LONGEST ? [day + span.first, day + span.first + span.length] : 0;
    }
  }
  // (also those of logs that were deleted since)
  return Object.values(known)
    .filter((k) => Array.isArray(k) && k.length === 2 && k[1] > k[0])
    .map(([start, end]) => ({ start, end }));
}

// Whether the person lets a profile's time played be kept: Ajustes → Privacidad
// → Tiempo de juego, or the profile's own options, which win
async function keepsTime(dataDir, root) {
  const read = (dir, file) => (dir ? IniFile.load(path.join(dir, file)).catch(() => null) : null);
  const own = await read(root, 'instance.cfg');
  const cfg = own && asBool(own.get('OverrideGameTime'), false) ? own : await read(dataDir, 'prismlauncher.cfg');
  return asBool(cfg ? cfg.get('RecordGameTime') : undefined, true);
}

class PlayLog {
  constructor({ dir, now = Date.now }) {
    this.file = path.join(dir, 'playlog.json');
    this.now = now;
    this.open = new Map(); // profile → when its game opened
    this.turn = Promise.resolve();
  }

  // Once, whoever asks at the same time. One that can't be read now is an error
  // (taken as empty, the next save would leave only that game); a copy of a
  // damaged one stays next to it.
  load() {
    if (!this.loading) {
      this.loading = readJsonState(this.file).then(async ({ state, value: d }) => {
        if (state === 'damaged') await setAside(this.file);
        this.data = d && Array.isArray(d.games) ? { games: d.games, logs: d.logs && typeof d.logs === 'object' ? d.logs : {} } : { games: [], logs: {} };
        return this.data;
      });
      this.loading.catch(() => (this.loading = null));
    }
    return this.loading;
  }
  save() {
    this.turn = this.turn.then(() => writeJson(this.file, this.data, 0, { durable: true })).catch((e) => console.error('play log', e.message));
    return this.turn;
  }

  // events.js: a game that opened or ended. name: the profile's; on: whether the
  // person lets the time played be kept
  async onRunning({ id, running, preparing }, { name, mc, on }) {
    if (!id || preparing) return;
    if (running) {
      if (!this.open.has(id)) this.open.set(id, this.now());
      return;
    }
    const start = this.open.get(id);
    this.open.delete(id);
    const end = this.now();
    if (!start || !on || end - start < SHORTEST || end - start > LONGEST * 3) return;
    const d = await this.load();
    d.games.push({ id, name, mc, start, end });
    await this.save();
  }

  // Every game known: the noted ones, and the logs' that aren't one of them
  async all(profiles) {
    const d = await this.load();
    const before = JSON.stringify(d.logs).length;
    const out = [...d.games];
    for (const p of profiles) {
      const known = (d.logs[p.id] = d.logs[p.id] || {});
      for (const g of await fromLogs(p.root, known).catch(() => [])) {
        if (d.games.some((x) => x.id === p.id && x.start < g.end && x.end > g.start)) continue;
        out.push({ id: p.id, name: p.name, mc: p.mcVersion, ...g });
      }
    }
    if (JSON.stringify(d.logs).length !== before) await this.save();
    return out;
  }
}

const dayOf = (ms) => {
  const x = new Date(ms);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
};

// What a year was like. → null with nothing played
function yearOf(games, year) {
  const from = new Date(year, 0, 1).getTime();
  const to = new Date(year + 1, 0, 1).getTime();
  const list = games.filter((g) => g.end > from && g.start < to).map((g) => ({ ...g, start: Math.max(g.start, from), end: Math.min(g.end, to) }));
  if (!list.length) return null;
  const by = (key, more = () => ({})) => {
    const m = new Map();
    for (const g of list) {
      const k = key(g);
      const x = m.get(k) || { key: k, ms: 0, games: 0 };
      x.ms += g.end - g.start;
      x.games++;
      Object.assign(x, more(g));
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.ms - a.ms);
  };
  const days = by((g) => dayOf(g.start));
  const months = Array.from({ length: 12 }, () => 0);
  const hours = Array.from({ length: 24 }, () => 0);
  for (const g of list) {
    months[new Date(g.start).getMonth()] += g.end - g.start;
    // hour by hour (a game from 22:30 to 1:00 counts in the four)
    for (let t = g.start; t < g.end; ) {
      const h = new Date(t);
      const next = Math.min(g.end, new Date(h.getFullYear(), h.getMonth(), h.getDate(), h.getHours() + 1).getTime());
      hours[h.getHours()] += Math.max(1, next - t);
      t = next > t ? next : g.end; // (the hour a clock is moved back)
    }
  }
  // days in a row, by the calendar (some have 23 or 25 hours)
  const played = days.map((d) => d.key).sort((a, b) => a - b);
  let streak = { days: 0, to: 0 };
  let run = 0;
  played.forEach((d, i) => {
    const prev = new Date(d);
    prev.setDate(prev.getDate() - 1);
    run = i && played[i - 1] === prev.getTime() ? run + 1 : 1;
    if (run > streak.days) streak = { days: run, to: d };
  });
  const longest = list.reduce((a, g) => (g.end - g.start > a.end - a.start ? g : a));
  return {
    year,
    ms: list.reduce((n, g) => n + g.end - g.start, 0),
    games: list.length,
    days: days.length,
    profiles: by((g) => g.id, (g) => ({ id: g.id, name: g.name })).slice(0, 5),
    versions: by((g) => g.mc || '').filter((v) => v.key).slice(0, 3).map((v) => ({ version: v.key, ms: v.ms })),
    months,
    hours,
    streak,
    bestDay: { at: days[0].key, ms: days[0].ms },
    longest: { at: longest.start, ms: longest.end - longest.start, name: longest.name },
    first: list.reduce((a, g) => (g.start < a.start ? g : a)).start,
  };
}

module.exports = { keepsTime, PlayLog, fromLogs, spanOf, yearOf };
