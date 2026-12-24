// What each mod did in a profile's games ("Actividad", the Security tab):
// the files it read and wrote outside the game's own, the connections it
// made, the programs it started. Turned on per profile (instance.cfg
// HaviHubActivity=true); the measuring agent (build/agent, Monitor.java)
// records it from inside the game with Java Flight Recorder (Java 14 and
// newer), and Havi Hub finds which mod each class is in (jarinfo.js).
//
// What the agent writes lives in the game folder, which the game can change:
// it is read as untrusted data (gamefs, size-limited, parsed defensively),
// and a mod made to hide could hide there too. It shows what mods do; it
// doesn't prove what they don't.
//
// <userData>/activity/<profile>/<run>.json: one per game, the last 10
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const gamefs = require('./util/gamefs');
const { hashFile } = require('./util/hash');

const DIR = 'havihub-benchmark';
const RUN = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
const KEEP = 10;
const MAX_REPORT = 8 * 1024 * 1024;
const KINDS = new Set(['read', 'write', 'net', 'exec']);

function newRun(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

// Where a path is, for the page: the game's own folder, Java and the
// system's files, or somewhere else of the person's. shared: the folders
// every game reads from (Minecraft itself, its libraries and assets, in
// Havi Hub's data folder), which count as the system's.
function placeOf(target, { gameDir, javaHome, home, shared = [] }) {
  const t = String(target || '');
  const norm = (p) => path.resolve(p).toLowerCase();
  const tt = path.isAbsolute(t) ? norm(t) : norm(path.join(gameDir, t));
  const under = (dir) => dir && (tt === norm(dir) || tt.startsWith(norm(dir) + path.sep));
  if (under(gameDir)) return 'game';
  if (javaHome && under(javaHome)) return 'system';
  if (shared.some(under)) return 'system';
  if (/^\/(proc|sys|dev|usr|lib|lib64|etc|run|nix|opt|bin|sbin)(\/|$)/.test(t) || /^[a-z]:\\windows\\/i.test(t)) return 'system';
  if (/^\/tmp(\/|$)/.test(t) || /\\temp\\/i.test(t)) return 'temp';
  // where libraries put their native code before loading it (JNA, LWJGL)
  if (/[\\/]\.cache[\\/](JNA|lwjgl)[\\/]|[\\/]\.lwjgl\d*[\\/]/i.test(t)) return 'temp';
  if (home && under(home)) return 'home';
  return 'other';
}

const MOD_FILE = /\.(jar|zip|litemod)$/i; // (turned off: .jar.disabled)

class Activity {
  // dir: <userData>/activity; content, instances (locate/getSettings), cache: jarinfo cache
  constructor({ dir, content, instances, cache, agent, dataDir = () => '', allProfiles = () => false }) {
    this.dir = dir;
    // whether every profile with mods records unless it says no (Ajustes → Privacidad)
    this.allProfiles = allProfiles;
    // Havi Hub's data folder (the engine's: libraries, assets, Java…)
    this.dataDir = dataDir;
    this.content = content;
    this.instances = instances;
    this.cache = cache;
    // agent(): the agent jar's path where games can read it (app/bench.js installAgent)
    this.agent = agent;
    this.pending = new Map(); // profile → { run, gameDir, startedAt }
  }

  // On for this profile: its own choice (true or false), else the one for all
  // profiles (Ajustes → Privacidad), where there are mods to watch
  async enabled(id) {
    const s = await this.instances.getSettings(id).catch(() => ({}));
    const own = String(s.HaviHubActivity);
    if (own === 'true' || own === 'false') return own === 'true';
    return Boolean(this.allProfiles()) && this.hasMods(id);
  }

  // whether the profile has a mod turned on, in its mods folder or in one
  // inside it (some loaders read those too); one that can't be told: yes
  async hasMods(id) {
    try {
      const { gameDir } = await this.instances.locate(id);
      const look = async (dir, deeper) => {
        for (const name of await fsp.readdir(dir)) {
          if (MOD_FILE.test(name)) return true;
          if (deeper && (await fsp.stat(path.join(dir, name)).catch(() => null))?.isDirectory() && (await look(path.join(dir, name), false))) return true;
        }
        return false;
      };
      return await look(path.join(gameDir, 'mods'), true);
    } catch (e) {
      return e.code !== 'ENOENT';
    }
  }

  async setEnabled(id, on) {
    // (off, with all profiles on: this one stays off)
    await this.instances.setSettings(id, { HaviHubActivity: on ? 'true' : this.allProfiles() ? 'false' : undefined });
  }

  // Before a game of a profile that records: the agent and the file that
  // tells it to. The extra environment for the engine, or null.
  async prepare(id, toolOptions) {
    if (!(await this.enabled(id))) return null;
    const jar = await this.agent().catch(() => null);
    if (!jar) return null;
    const inst = await this.instances.locate(id);
    const run = newRun();
    await gamefs.writeFile(inst.gameDir, path.join(inst.gameDir, DIR, `${run}.monitor`), 'activity\n');
    this.pending.set(id, { run, gameDir: inst.gameDir, startedAt: Date.now() });
    return { JDK_JAVA_OPTIONS: toolOptions(jar, run, process.env.JDK_JAVA_OPTIONS) };
  }

  // the start went to an engine already open (without the agent)
  async cancel(id) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    await this.cleanup(p).catch(() => {});
  }

  async cleanup({ gameDir, run }) {
    const dir = path.join(gameDir, DIR);
    for (const e of await gamefs.readdir(gameDir, dir)) {
      if (e.isFile() && (e.name === `${run}.monitor` || (e.name.startsWith(`${run}.activity.`) && /\.json(\.tmp)?$/.test(e.name)))) await fsp.unlink(path.join(dir, e.name)).catch(() => {});
    }
    if (!(await fsp.readdir(dir).catch(() => ['x'])).length) await fsp.rmdir(dir).catch(() => {});
  }

  // The game ended: what the agent wrote becomes the profile's record
  async onGameEnded(payload) {
    const id = payload && payload.id;
    const p = id && this.pending.get(id);
    if (!p) return null;
    this.pending.delete(id);
    try {
      return await this.collect(id, p, payload);
    } finally {
      await this.cleanup(p).catch(() => {});
    }
  }

  async collect(id, p, payload = {}) {
    const dir = path.join(p.gameDir, DIR);
    const reports = [];
    for (const e of await gamefs.readdir(p.gameDir, dir)) {
      if (!e.isFile() || !e.name.startsWith(`${p.run}.activity.`) || !e.name.endsWith('.json')) continue;
      const text = await gamefs.readText(p.gameDir, path.join(dir, e.name), { max: MAX_REPORT });
      try {
        const d = JSON.parse(text || 'null');
        if (d && Array.isArray(d.items)) reports.push(d);
      } catch {
        /* half written, or not the agent's */
      }
    }
    const index = await this.index(id).catch(() => new Map());
    const data = this.dataDir() || '';
    const shared = data ? ['libraries', 'assets', 'versions', 'meta', 'java', 'cache'].map((d) => path.join(data, d)) : [];
    const where = { gameDir: p.gameDir, javaHome: '', home: require('node:os').homedir(), shared };
    const merged = new Map();
    let dropped = 0;
    for (const r of reports) {
      dropped += Number(r.dropped) || 0;
      for (const it of r.items.slice(0, 20000)) {
        if (!it || !KINDS.has(it.k)) continue;
        const frames = (Array.isArray(it.f) ? it.f : []).filter((x) => typeof x === 'string').slice(0, 6).map((x) => x.slice(0, 300));
        const mod = modOf(frames, index);
        const target = String(it.t || '').slice(0, 400);
        const key = `${it.k}\u0000${target}\u0000${mod ? mod.file : frames[0] || ''}`;
        const cur = merged.get(key) || { kind: it.k, target, mod: mod ? mod.name : '', file: mod ? mod.file : '', classes: frames.slice(0, 3), n: 0, bytes: 0, first: Infinity, last: 0 };
        cur.n += Math.max(0, Number(it.n) || 0);
        cur.bytes += Math.max(0, Number(it.b) || 0);
        cur.first = Math.min(cur.first, Number(it.first) || Infinity);
        cur.last = Math.max(cur.last, Number(it.last) || 0);
        if (it.k === 'read' || it.k === 'write') cur.place = placeOf(target, where);
        merged.set(key, cur);
      }
    }
    const items = [...merged.values()].map((x) => ({ ...x, first: Number.isFinite(x.first) ? x.first : null }));
    const record = { version: 1, run: p.run, profileId: id, startedAt: p.startedAt, endedAt: Date.now(), recorded: reports.length > 0, crashed: Boolean(payload.crashed), dropped, items };
    const out = path.join(this.dir, safeId(id));
    await fsp.mkdir(out, { recursive: true });
    await fsp.writeFile(path.join(out, `${p.run}.json`), JSON.stringify(record));
    // only the last games
    const names = (await fsp.readdir(out).catch(() => [])).filter((f) => RUN.test(f.slice(0, -5)) && f.endsWith('.json')).sort();
    for (const f of names.slice(0, Math.max(0, names.length - KEEP))) await fsp.rm(path.join(out, f), { force: true });
    return record;
  }

  // package → [{ file, name }] of the profile's mods; map.needs: file → the
  // files (libraries) it needs (jarinfo.js dependents)
  async index(id) {
    const { items } = await this.content.list(id, 'mods').catch(() => ({ items: [] }));
    const map = new Map();
    const infos = [];
    for (const it of items) {
      if (it.isDir || !/\.jar$/i.test(it.baseName)) continue;
      const sha1 = await hashFile(it.path, 'sha1').catch(() => null);
      if (!sha1) continue;
      const info = await this.cache.get(it.path, sha1).catch(() => null);
      if (info) infos.push({ file: it.baseName, info });
      for (const pkg of (info && info.packages) || []) {
        if (!map.has(pkg)) map.set(pkg, []);
        const list = map.get(pkg);
        if (list.length < 4 && !list.some((x) => x.file === it.baseName)) list.push({ file: it.baseName, name: it.name || it.baseName });
      }
    }
    try {
      map.needs = require('./jarinfo').dependents(infos).needs;
    } catch {
      map.needs = new Map();
    }
    return map;
  }

  async list(id) {
    const out = path.join(this.dir, safeId(id));
    const names = (await fsp.readdir(out).catch(() => [])).filter((f) => f.endsWith('.json') && RUN.test(f.slice(0, -5))).sort().reverse();
    const list = [];
    for (const f of names) {
      try {
        const r = JSON.parse(await fsp.readFile(path.join(out, f), 'utf8'));
        list.push(r);
      } catch {
        /* skipped */
      }
    }
    return list;
  }

  async clear(id) {
    await fsp.rm(path.join(this.dir, safeId(id)), { recursive: true, force: true });
  }
}

function safeId(id) {
  const s = String(id || '');
  if (!s || /[\\/]/.test(s) || s === '.' || s === '..') throw new Error('bad profile');
  return s;
}

// the first class in the call that one of the profile's mods has; but a
// library's code called by a mod that needs it counts for that mod
// (CraftPresence reaching Discord through UniLib's helpers is CraftPresence)
function modOf(frames, index) {
  let found = null;
  for (const c of frames) {
    const cls = c.split('$')[0];
    const pkg = cls.includes('.') ? cls.slice(0, cls.lastIndexOf('.')) : '';
    const list = index.get(pkg);
    if (!list || !list.length) continue;
    const mod = list.length === 1 ? list[0] : { file: list[0].file, name: list.map((x) => x.name).join(' / ') };
    if (!found) found = mod;
    else if (mod.file !== found.file && index.needs && (index.needs.get(mod.file) || new Set()).has(found.file)) found = mod;
  }
  return found;
}

module.exports = { Activity, placeOf, modOf, newRun };
