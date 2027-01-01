// Worlds (saves/*/level.dat) and servers (servers.dat).
const fsp = require('node:fs/promises');
const path = require('node:path');
const nbt = require('../util/nbt');
const { readFolder, statSafe, exists, safeName, isChildName, inTurn, isMissing } = require('../util/fsx');
const { LIMITS, cleanText } = require('../../shared/limits.js');
const { fileUrl } = require('../urls');
const { gameDirOf } = require('./instances');
const zip = require('../util/zip');
const { UserError } = require('../../shared/usertext');
const gamefs = require('../util/gamefs');
const { toTrash } = require('../util/trash');
const stages = require('./worldstage');
const { throwIfCancelled } = require('../util/cancel');

// the profile's backups folder (in the game folder: a real folder inside it)
async function backupsDir(game) {
  const dir = path.join(game, 'backups');
  await fsp.mkdir(dir, { recursive: true });
  if (!(await gamefs.safeDir(game, dir))) throw new UserError('La carpeta de copias del perfil no es válida');
  return dir;
}

// a backup that was being written (the name of backup and backupAll)
const HALF_BACKUP = /_\d{4}(-\d\d){5}\.zip\.part$/;

const GAME_MODES = ['survival', 'creative', 'adventure', 'spectator'];

// more than these in one zip: each is looked for in all of it, which would never end
const MAX_WORLDS = 500;

const textOf = (v, max) => (['string', 'number', 'bigint'].includes(typeof v) ? String(v).slice(0, max) : '');

async function readLevel(worldDir, name = 'level.dat') {
  const file = path.join(worldDir, name);
  // (a plain file: a pipe, say, would never end)
  const buf = await gamefs.readFile(worldDir, file, { max: 64 * 1024 * 1024 });
  if (!buf) throw new Error('not a file');
  const root = nbt.simplify(nbt.parse(buf).value);
  const data = root.Data || root.data || {};
  return {
    // (as text: a mod can write anything there)
    levelName: textOf(data.LevelName, 200) || path.basename(worldDir),
    gameMode: GAME_MODES[Number(data.GameType)] || 'survival',
    hardcore: Boolean(data.hardcore),
    lastPlayed: Number(data.LastPlayed) || 0,
    version: textOf(data.Version && data.Version.Name, 100),
    seed: data.WorldGenSettings && data.WorldGenSettings.seed !== undefined ? String(data.WorldGenSettings.seed) : data.RandomSeed !== undefined ? String(data.RandomSeed) : '',
    cheats: Boolean(data.allowCommands),
  };
}

// A world by its folder's name: never the whole "saves", nor anything outside it
function worldFolder(folder) {
  if (!isChildName(folder)) throw new UserError('Ese mundo no existe');
  return folder;
}

// What a server is saved with: clean text of the length the game takes, and an address
function serverText({ name, ip }) {
  const out = {};
  if (ip !== undefined) {
    out.ip = cleanText(ip, LIMITS.serverAddress);
    if (!out.ip) throw new UserError('Escribe la dirección del servidor.');
  }
  if (name !== undefined) out.name = cleanText(name, LIMITS.serverName);
  return out;
}

// a server of servers.dat, with the name and address the list shows
const shownServer = (s) => ({ name: textOf(s.name, 500) || textOf(s.ip, 500) || 'Minecraft Server', ip: textOf(s.ip, 500) });
function sameServer(item, was) {
  if (!was) return;
  const now = shownServer(nbt.simplify(item));
  if (now.name !== was.name || now.ip !== was.ip) throw new UserError('La lista de servidores cambió. Prueba otra vez.');
}

class Worlds {
  // isRunning(id): its game is open
  constructor(instances, { isRunning = () => false } = {}) {
    this.isRunning = isRunning;
    this.instances = instances;
  }

  async savesDir(id) {
    return path.join(gameDirOf(await this.instances.locate(id)), 'saves');
  }

  // the same, to change what is in it: never where a link leads out of the profile
  async ownSaves(id) {
    const saves = await this.savesDir(id);
    return gamefs.ownDir(path.dirname(saves), saves);
  }

  async list(id) {
    const saves = await this.savesDir(id);
    const out = [];
    for (const ent of await readFolder(saves)) {
      if (!ent.isDirectory() || ent.name.startsWith(stages.STAGE_NAME)) continue;
      const dir = path.join(saves, ent.name);
      // A world without its level.dat (the computer went off while the game
      // saved) is still a world: shown, so its points can bring it back
      const files = await Promise.all(['level.dat', 'level.dat_old', 'region'].map((n) => exists(path.join(dir, n))));
      if (!files.includes(true)) continue;
      let lvl;
      try {
        lvl = await readLevel(dir);
      } catch {
        // (the game keeps the one from before next to it)
        const old = await readLevel(dir, 'level.dat_old').catch(() => ({ levelName: ent.name, gameMode: 'survival', lastPlayed: 0 }));
        lvl = { ...old, broken: true };
      }
      // (a plain file: a pipe, say, would hold whoever opens it)
      const icon = await gamefs.stat(dir, path.join(dir, 'icon.png'));
      const st = (await statSafe(path.join(dir, 'level.dat'))) || (await statSafe(dir));
      out.push({
        folder: ent.name,
        path: dir,
        ...lvl,
        lastPlayed: lvl.lastPlayed || (st ? st.mtimeMs : 0),
        icon: icon ? fileUrl(path.join(dir, 'icon.png'), icon.mtimeMs) : null,
      });
    }
    out.sort((a, b) => b.lastPlayed - a.lastPlayed);
    return out;
  }

  // forever: without the trash (util/trash.js). path: where the world the person
  // sees is (as list gave it): another profile's with the same name isn't touched
  async remove(id, folder, trashFn, { path: seen, ...opts } = {}) {
    const dir = path.join(await this.ownSaves(id), worldFolder(folder));
    if (seen && seen !== path.join(await this.savesDir(id), folder)) throw new UserError('La lista de mundos cambió. Prueba otra vez.');
    await toTrash(dir, trashFn, opts);
  }

  // what an earlier Havi Hub that stopped half way left (worldstage.js)
  async tidy(id) {
    const saves = await this.savesDir(id);
    await stages.tidy(path.dirname(saves), saves);
  }

  // Worlds made apart (worldstage.js) and then put in saves/, all or none half
  // made. make(folder) makes one, or gives back several: [{ dir, name }]
  async addWorlds(id, make) {
    const saves = await this.savesDir(id);
    const game = path.dirname(saves);
    const stage = await stages.makeStage(game, saves, () => this.isRunning(id));
    try {
      const out = [];
      for (const w of await make(stage, saves)) out.push(await stages.place(w.dir, game, saves, w.name));
      return out;
    } finally {
      await stages.dropStage(stage);
    }
  }

  async duplicate(id, folder) {
    worldFolder(folder);
    const [dest] = await this.addWorlds(id, async (stage, saves) => {
      const dir = path.join(stage, '0');
      // (read as the game can: a mod of an open game could change a folder of the
      // world for a link, and get a copy of what it leads to)
      const from = await stages.readFrom(path.dirname(saves), saves);
      await gamefs.copyTree(from.root, path.join(from.saves, folder), dir, { skip: (p) => p.endsWith('session.lock'), check: throwIfCancelled });
      return [{ dir, name: `${folder} - copia` }];
    });
    return dest;
  }

  // A zip in the profile's backups folder, whole or not at all: under another
  // name while it is written, and one at a time. name(stamp) → its name
  async backupZip(id, items, name) {
    const backups = await backupsDir(gameDirOf(await this.instances.locate(id)));
    return inTurn(`backups|${backups}`, async () => {
      // (what a sudden stop left: with a big world, a lot of space)
      for (const n of await fsp.readdir(backups)) if (HALF_BACKUP.test(n)) await fsp.rm(path.join(backups, n), { force: true }).catch(() => {});
      let dest;
      for (let at = Date.now(); !dest || (await exists(dest)); at += 1000) dest = path.join(backups, name(new Date(at).toISOString().replace(/[:T]/g, '-').slice(0, 19)));
      try {
        await zip.writeZip(`${dest}.part`, items);
        await gamefs.renameOver(`${dest}.part`, dest);
      } catch (e) {
        await fsp.rm(`${dest}.part`, { force: true }).catch(() => {});
        throw e;
      }
      return dest;
    });
  }

  async backup(id, folder) {
    const saves = await this.savesDir(id);
    const game = path.dirname(saves);
    worldFolder(folder);
    const from = await stages.readFrom(game, saves);
    const items = await zip.collectFiles(path.join(from.saves, folder), `${folder}/`, (rel) => rel === 'session.lock', from.root, { strict: true });
    if (!items.length) throw new UserError('Ese mundo no existe');
    return this.backupZip(id, items, (stamp) => `${safeName(folder)}_${stamp}.zip`);
  }

  // Before updating mods or a modpack: all of saves/ in one zip, keeping the
  // last `keep` of these per profile. A copy that would lack something is an error.
  async backupAll(id, { keep = 3 } = {}) {
    const saves = await this.savesDir(id);
    const game = path.dirname(saves);
    if (await fsp.lstat(saves).then(() => false, isMissing)) return null; // (no worlds yet)
    const from = await stages.readFrom(game, saves).catch((e) => e);
    if (from instanceof Error) {
      if ((await this.list(id)).length) throw from;
      return null;
    }
    const items = await zip.collectFiles(from.saves, 'saves/', (rel) => rel === 'session.lock' || rel.endsWith('/session.lock') || rel.startsWith(stages.STAGE_NAME), from.root, { strict: true });
    if (!items.length) return null;
    const dest = await this.backupZip(id, items, (stamp) => `havihub-saves_${stamp}.zip`);
    const backups = path.dirname(dest);
    const old = (await fsp.readdir(backups)).filter((n) => /^havihub-saves_.*\.zip$/.test(n) && n !== path.basename(dest)).sort().reverse();
    for (const n of old.slice(Math.max(0, keep - 1))) await fsp.rm(path.join(backups, n), { force: true });
    return dest;
  }

  // Every world in the zip; gives back the folder of the first one. name: what
  // to call one that has no folder of its own there (default: the zip's name)
  async importZip(id, zipPath, name = '') {
    const folders = new Set((await zip.listEntries(zipPath)).filter((n) => /(^|\/)level\.dat$/.test(n)).map((n) => n.slice(0, n.length - 'level.dat'.length)));
    // (a level.dat inside another world is something of that world)
    const within = (p) => {
      for (let i = p.length - 1; i > 0; ) {
        i = p.lastIndexOf('/', i - 1);
        if (folders.has(p.slice(0, i + 1))) return true;
      }
      return false;
    };
    const worlds = [...folders].filter((p) => !p || !within(p));
    if (worlds.length > MAX_WORLDS) throw new UserError('Ese archivo trae demasiados mundos ({n}). Descomprímelo e importa los que quieras.', { n: worlds.length });
    if (!worlds.length) throw new UserError('Ese .zip no trae un mundo (falta level.dat)');
    const made = await this.addWorlds(id, async (stage) => {
      const out = [];
      for (const prefix of worlds) {
        const dir = path.join(stage, String(out.length));
        const base = prefix ? prefix.replace(/\/$/, '').split('/').pop() : name || path.basename(zipPath, '.zip');
        await zip.extractPrefix(zipPath, prefix, dir);
        out.push({ dir, name: safeName(base, 'world') });
      }
      return out;
    });
    return made[0];
  }

  // ---- servers.dat ----
  async serversFile(id) {
    return path.join(gameDirOf(await this.instances.locate(id)), 'servers.dat');
  }

  async readServersTyped(id) {
    const file = await this.serversFile(id);
    if (await fsp.lstat(file).then(() => false, isMissing)) return { name: '', value: { servers: nbt.tag.list(nbt.T.Compound, []) } };
    // (one that is there and can't be read is an error, never an empty list:
    // adding a server would write a list with only that one)
    const buf = await gamefs.readFile(path.dirname(file), file, { max: 16 * 1024 * 1024 });
    if (!buf) throw new UserError('No se pudo leer {name}', { name: 'servers.dat' });
    // (with no bytes, as a full disk leaves it, the game starts a new one too)
    if (!buf.length) return { name: '', value: { servers: nbt.tag.list(nbt.T.Compound, []) } };
    let parsed;
    try {
      parsed = nbt.parse(buf);
    } catch {
      throw new UserError('No se pudo leer {name}', { name: 'servers.dat' });
    }
    if (!parsed.value.servers) parsed.value.servers = nbt.tag.list(nbt.T.Compound, []);
    return parsed;
  }

  // read, changed and written as one step: two at once are both kept
  async changeServers(id, change) {
    return inTurn(`servers|${await this.serversFile(id)}`, async () => {
      const typed = await this.readServersTyped(id);
      change(typed.value.servers.v);
      await this.writeServers(id, typed);
    });
  }

  async listServers(id) {
    let typed;
    try {
      typed = await this.readServersTyped(id);
    } catch {
      return [];
    }
    const items = typed.value.servers.v.items || [];
    return items.map((c, index) => {
      const s = nbt.simplify(c);
      return {
        index,
        ...shownServer(s),
        icon: typeof s.icon === 'string' && /^[A-Za-z0-9+/=\s]+$/.test(s.icon) ? `data:image/png;base64,${s.icon}` : null,
        hidden: Boolean(s.hidden),
        acceptTextures: s.acceptTextures,
      };
    });
  }

  async writeServers(id, typed) {
    const file = await this.serversFile(id);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    // a new file renamed over it: never written through a link the game left there
    await gamefs.writeFile(path.dirname(file), file, nbt.serialize(typed));
  }

  async addServer(id, server) {
    const { name, ip } = serverText({ name: (server && server.name) || '', ip: (server && server.ip) || '' });
    await this.changeServers(id, (list) => {
      list.et = nbt.T.Compound;
      list.items.push({ name: nbt.tag.string(name || ip), ip: nbt.tag.string(ip) });
    });
  }

  // `was`: the server the person sees in that place ({ name, ip }, as
  // listServers gave them). The game and the shared settings write this file
  // too: with another one there now, nothing is touched.
  async editServer(id, index, server, was) {
    const { name, ip } = serverText(server || {});
    await this.changeServers(id, ({ items }) => {
      const item = items[index];
      if (!item) throw new UserError('Ese servidor ya no está en la lista');
      sameServer(item, was);
      if (name !== undefined) item.name = nbt.tag.string(name);
      if (ip !== undefined) item.ip = nbt.tag.string(ip);
    });
  }

  async removeServer(id, index, was) {
    await this.changeServers(id, ({ items }) => {
      // (one that isn't there: -1 would take out the last one)
      if (!items[index]) throw new UserError('Ese servidor ya no está en la lista');
      sameServer(items[index], was);
      items.splice(index, 1);
    });
  }
}

module.exports = { Worlds, readLevel };
