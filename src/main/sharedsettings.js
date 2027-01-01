// "Mismos ajustes del juego en todos los perfiles" (Ajustes → Minecraft):
// what the player changes inside the game in one profile (video, controls,
// sounds, chat, accessibility…) and their server list reach every other
// profile the next time it starts. Kept in Havi Hub's folder:
//   shared-game/store.json  { options: { <family>: { key: value } },
//                             profiles: { <id>: { family, at, servers } } }
//   shared-game/servers.dat
// `at` is what a profile's options.txt held when its game started: when it
// ends, what differs is what the player changed, and only that is carried.
// A profile joins with what it has: its options the others don't have yet
// and its servers are added, and its own files are copied aside first
// (OWN_DIR), so it can go back to them. A profile can keep its own
// (instance.cfg OWN_KEY): then nothing is written into it or taken from it.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { readJsonState, setAside, writeJson, writeFileAtomic, exists } = require('./util/fsx');
const { IniFile, asBool } = require('./util/ini');
const gamefs = require('./util/gamefs');
const nbt = require('./util/nbt');
const { usesLegacyKeys } = require('../shared/mckeys-legacy');
const { gameDirOf, readOptions, writeOptions } = require('./prism/instances');

const OWN_KEY = 'HaviHubOwnGameSettings';
const OWN_DIR = '.havihub-own-settings';
// what belongs to one profile: its packs (another profile has other ones)
// and the version its file was saved in (each game writes its own)
const KEEP = new Set(['version', 'resourcePacks', 'incompatibleResourcePacks', 'lastServer']);

// options.txt changed its format twice: the keys' names in 1.13 (17w43a)
// and the quoted values in 1.19 (22w11a). A value goes only to profiles that
// read it the same way.
function familyOf(mcVersion) {
  const s = String(mcVersion || '').trim().toLowerCase();
  if (usesLegacyKeys(s)) return 'legacy';
  const rel = /^1\.(\d+)/.exec(s);
  if (rel) return Number(rel[1]) < 19 ? '1.13' : 'modern';
  const snap = /^(\d\d)w(\d\d)[a-z]$/.exec(s);
  if (snap) return Number(snap[1]) < 22 || (Number(snap[1]) === 22 && Number(snap[2]) < 11) ? '1.13' : 'modern';
  return 'modern';
}

// servers.dat's list: [{ ip, address, sig, item }] (item: the typed compound, written
// back as it was), or null when it isn't one: missing, empty (a full disk
// leaves 0 bytes) or damaged. Not the same as a list with no servers: only
// that one says that they were taken out.
function serverList(buf) {
  if (!buf || !buf.length) return null;
  let root;
  try {
    root = nbt.parse(buf);
  } catch {
    return null;
  }
  const list = root.value.servers;
  if (!list || list.t !== nbt.T.List) return null;
  if (list.v.et !== nbt.T.Compound) return list.v.items.length ? null : [];
  return numbered(
    list.v.items.map((item) => {
      const s = nbt.simplify(item);
      const { icon, ...rest } = s;
      return { address: String(s.ip || '').trim().toLowerCase(), sig: JSON.stringify(rest), item };
    }),
  );
}
// Each server goes by its address (ip) in here; of several with the same one
// (two names for a network), by its place among them too: "mc.x.com#2"
function numbered(list) {
  const seen = new Map();
  return list.map((x) => {
    const address = x.address ?? x.ip;
    const n = (seen.get(address) || 0) + 1;
    seen.set(address, n);
    return { ...x, address, ip: n > 1 ? `${address}#${n}` : address };
  });
}
const serverBytes = (list) => nbt.serialize({ name: '', value: { servers: nbt.tag.list(nbt.T.Compound, list.map((x) => x.item)) } });
const sigsOf = (list) => Object.fromEntries(list.map((x) => [x.ip, x.sig]));

// What changed in a profile's list during its game (from `at` to `now`),
// into the shared one. Nobody else changed the shared list meanwhile: it
// becomes the profile's, order and all.
function mergeServers(shared, at, now) {
  const sharedIps = shared.map((x) => x.ip).sort().join('\n');
  if (sharedIps === Object.keys(at).sort().join('\n') && shared.every((x) => at[x.ip] === x.sig)) return now;
  const nowBy = new Map(now.map((x) => [x.ip, x]));
  const out = [];
  for (const x of shared) {
    if (x.ip in at && !nowBy.has(x.ip)) continue; // removed in that game
    const mine = nowBy.get(x.ip);
    out.push(mine && mine.sig !== at[x.ip] ? mine : x);
  }
  const have = new Set(out.map((x) => x.ip));
  for (const x of now) if (!(x.ip in at) && !have.has(x.ip)) out.push(x); // added
  return numbered(out);
}

class SharedSettings {
  constructor({ dir, instances, enabled }) {
    this.dir = dir;
    this.instances = instances;
    this.enabled = enabled; // () => the config's sharedGameSettings
    this.queue = Promise.resolve();
    this.skipped = new Set();
  }

  // a game whose options are not the player's (a measurement): not taken
  skipNext(id) {
    this.skipped.add(id);
  }

  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }
  storeFile() {
    return path.join(this.dir, 'store.json');
  }
  serversFile() {
    return path.join(this.dir, 'servers.dat');
  }
  // (one that can't be read is an error: taken as empty, every profile would
  // join again; a damaged one is kept aside before the next save)
  async load() {
    const r = await readJsonState(this.storeFile());
    this.damaged = r.state === 'damaged';
    const s = (r.value && typeof r.value === 'object' && r.value) || {};
    return { options: s.options && typeof s.options === 'object' ? s.options : {}, profiles: s.profiles && typeof s.profiles === 'object' ? s.profiles : {} };
  }
  async save(store) {
    if (this.damaged) await setAside(this.storeFile());
    this.damaged = false;
    await writeJson(this.storeFile(), store, 0, { durable: true });
  }
  // the shared list; null when it can't be read
  async sharedServers() {
    return serverList(await fsp.readFile(this.serversFile()).catch(() => null));
  }
  async saveServers(list) {
    await writeFileAtomic(this.serversFile(), serverBytes(list), { durable: true });
  }

  // The shared list was lost, and this profile's takes its place: what the
  // others have and it doesn't is added to it when they start, not taken out
  startAgain(store) {
    for (const p of Object.values(store.profiles)) p.servers = null;
  }

  async profile(id) {
    const inst = await this.instances.get(id);
    const cfg = await IniFile.load(path.join(inst.root, 'instance.cfg'));
    return { inst, root: inst.root, gameDir: gameDirOf(inst.root), family: familyOf(inst.mcVersion), own: asBool(cfg.get(OWN_KEY), false) };
  }

  // Before a profile's game: the shared settings and servers into it.
  beforeLaunch(id) {
    const conf = this.enabled() || {};
    if (!conf.enabled) return Promise.resolve(null);
    return this.serial(async () => {
      const p = await this.profile(id);
      if (p.own) return null;
      const store = await this.load();
      const folder = await fsp.realpath(p.gameDir).catch(() => p.gameDir);
      const was = store.profiles[id];
      // joining: it isn't in yet, or its folder is another one now (synced with
      // another launcher, or no longer; Prism Launcher's profile of that name):
      // what that one has or lacks isn't something the player changed
      const joining = !was || Boolean(was.folder && was.folder !== folder);
      const optionsFile = path.join(p.gameDir, 'options.txt');
      const serversFile = path.join(p.gameDir, 'servers.dat');
      // options
      const lines = await readOptions(optionsFile);
      if (joining) await this.keepOwn(p, [optionsFile, serversFile]);
      const shared = (store.options[p.family] = store.options[p.family] || {});
      if (joining) {
        for (const [k, v] of lines) if (!KEEP.has(k) && !(k in shared)) shared[k] = v;
      } else if (conf.options !== false && was.family === p.family) {
        // changed since its last game, outside it (Opciones del juego, Havi
        // Hub's keys, by hand): the newest choice, for all
        const at = was.at || {};
        for (const [k, v] of lines) if (!KEEP.has(k) && at[k] !== v) shared[k] = v;
      }
      let changed = false;
      if (conf.options !== false) {
        for (const [k, v] of Object.entries(shared)) {
          if (KEEP.has(k) || lines.get(k) === v) continue;
          lines.set(k, v);
          changed = true;
        }
      }
      let wrote = { options: 0, servers: 0 };
      if (changed && (await writeOptions(optionsFile, lines))) wrote.options = 1;
      // servers
      let servers = null;
      if (conf.servers !== false) {
        const st = await fsp.lstat(serversFile).catch(() => null);
        const mine = serverList(await gamefs.readFile(p.gameDir, serversFile, { max: 16 * 1024 * 1024 }));
        const shared = await this.sharedServers();
        // what this profile's list had after its last game
        const seen = joining ? null : was.servers;
        let list = shared || [];
        if (mine) {
          if (shared && seen) list = mergeServers(shared, seen, mine); // changed since, outside the game (Mis servidores)
          else {
            const have = new Set(list.map((x) => x.ip));
            list = numbered([...list, ...mine.filter((x) => !have.has(x.ip))]);
          }
        }
        // (nothing readable in either: nothing to write anywhere)
        if (mine || shared) {
          if (!shared || JSON.stringify(sigsOf(list)) !== JSON.stringify(sigsOf(shared))) await this.saveServers(list);
          if (!shared) this.startAgain(store);
          // (a file that is there and can't be read is left as it is, for the game to say)
          const readable = mine || !st || st.size === 0;
          if (readable && (!st || st.isFile()) && JSON.stringify(sigsOf(list)) !== JSON.stringify(sigsOf(mine || []))) {
            await gamefs.writeFile(p.gameDir, serversFile, serverBytes(list));
            wrote.servers = 1;
          }
          servers = readable ? sigsOf(list) : seen;
        }
      }
      const at = Object.fromEntries([...(await readOptions(optionsFile))].filter(([k]) => !KEEP.has(k)));
      store.profiles[id] = { family: p.family, at, servers, folder };
      await this.save(store);
      return wrote;
    });
  }

  // After a profile's game: what the player changed in it, for the others.
  afterGame(id) {
    if (this.skipped.delete(id)) return Promise.resolve(null);
    const conf = this.enabled() || {};
    if (!conf.enabled) return Promise.resolve(null);
    return this.serial(async () => {
      const store = await this.load();
      const seen = store.profiles[id];
      if (!seen) return null;
      const p = await this.profile(id).catch(() => null);
      if (!p || p.own) return null;
      const taken = { options: [], servers: false };
      if (conf.options !== false) {
        const lines = await readOptions(path.join(p.gameDir, 'options.txt'));
        const shared = (store.options[seen.family] = store.options[seen.family] || {});
        for (const [k, v] of lines) {
          if (KEEP.has(k)) continue;
          if (seen.at[k] === v && k in shared) continue;
          if (shared[k] !== v) taken.options.push(k);
          shared[k] = v;
        }
        seen.at = Object.fromEntries([...lines].filter(([k]) => !KEEP.has(k)));
      }
      if (conf.servers !== false && seen.servers) {
        const now = serverList(await gamefs.readFile(p.gameDir, path.join(p.gameDir, 'servers.dat'), { max: 16 * 1024 * 1024 }));
        if (now && JSON.stringify(sigsOf(now)) !== JSON.stringify(seen.servers)) {
          const shared = await this.sharedServers();
          await this.saveServers(shared ? mergeServers(shared, seen.servers, now) : now);
          if (!shared) this.startAgain(store);
          seen.servers = sigsOf(now);
          taken.servers = true;
        }
      }
      await this.save(store);
      return taken;
    });
  }

  // a profile's own files, the first time it takes the shared ones
  async keepOwn(p, files) {
    const dir = path.join(p.root, OWN_DIR);
    if (await exists(dir)) return;
    const bufs = [];
    for (const file of files) {
      const buf = await gamefs.readFile(p.gameDir, file, { max: 16 * 1024 * 1024 });
      // (options.txt gets written now: not without its copy. A servers.dat
      // that can't be read is left as it is)
      if (buf === null && path.basename(file) === 'options.txt' && (await gamefs.stillThere(p.gameDir, file))) throw new Error('options.txt could not be read');
      bufs.push([file, buf]);
    }
    for (const [file, buf] of bufs) if (buf !== null) await gamefs.writeFile(p.root, path.join(dir, path.basename(file)), buf);
    await gamefs.writeFile(p.root, path.join(dir, 'when.txt'), new Date().toISOString() + '\n');
  }

  async status(id) {
    const p = await this.profile(id);
    return { own: p.own, canRestore: await exists(path.join(p.root, OWN_DIR, 'when.txt')), joined: Boolean((await this.load()).profiles[id]) };
  }

  // This profile keeps its own settings (or takes the shared ones again).
  setOwn(id, own) {
    return this.serial(async () => {
      const p = await this.profile(id);
      await IniFile.edit(path.join(p.root, 'instance.cfg'), (cfg) => {
        if (own) cfg.set(OWN_KEY, 'true');
        else cfg.remove(OWN_KEY);
      });
      const store = await this.load();
      if (store.profiles[id]) {
        delete store.profiles[id];
        await this.save(store);
      }
      return this.status(id);
    });
  }

  // A deleted profile: a new one in a folder of the same name joins as any other
  forget(id) {
    return this.serial(async () => {
      const store = await this.load();
      if (!store.profiles[id]) return;
      delete store.profiles[id];
      await this.save(store);
    });
  }

  // Back to the options and servers the profile had before it took the
  // shared ones; from then on it keeps its own.
  restoreOwn(id) {
    return this.serial(async () => {
      const p = await this.profile(id);
      const dir = path.join(p.root, OWN_DIR);
      if (!(await exists(path.join(dir, 'when.txt')))) return { restored: 0 };
      let restored = 0;
      for (const name of ['options.txt', 'servers.dat']) {
        const buf = await gamefs.readFile(p.root, path.join(dir, name));
        const target = path.join(p.gameDir, name);
        if (buf !== null) {
          await gamefs.writeFile(p.gameDir, target, buf);
          restored++;
        } else if ((await fsp.lstat(target).catch(() => null))?.isFile()) await fsp.rm(target, { force: true }); // it had none
      }
      await IniFile.edit(path.join(p.root, 'instance.cfg'), (cfg) => cfg.set(OWN_KEY, 'true'));
      await fsp.rm(dir, { recursive: true, force: true });
      const store = await this.load();
      delete store.profiles[id];
      await this.save(store);
      return { restored };
    });
  }

  // how much is shared now (for Ajustes)
  async summary() {
    const store = await this.load();
    const options = Object.values(store.options).reduce((n, o) => Math.max(n, Object.keys(o).length), 0);
    return { profiles: Object.keys(store.profiles).length, options, servers: ((await this.sharedServers()) || []).length };
  }
}

module.exports = { SharedSettings, familyOf, mergeServers, serverList, serverBytes, OWN_KEY, OWN_DIR, KEEP };
