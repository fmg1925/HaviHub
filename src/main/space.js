// What takes room on the disk, profile by profile, and what of Havi Hub's own
// can go: old logs, and the Javas and Minecraft versions no profile uses any
// more (they are downloaded again if one ever needs them). Ajustes → Descargas.
//
// Only what is listed here is ever deleted, each looked at again right before:
// real files and folders (never a link), with the names Havi Hub, the engine or
// the game give them, in the folder they belong to.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { listDir, isInside } = require('./util/fsx');
const { toTrash } = require('./util/trash');
const { gameDirOf } = require('./prism/instances');

const DAY = 24 * 3600 * 1000;
const OLD_LOGS = 14 * DAY;

// where each thing of a profile's game folder counts
const KIND = { saves: 'worlds', backups: 'worlds', mods: 'content', resourcepacks: 'content', shaderpacks: 'content', logs: 'logs', 'crash-reports': 'logs', screenshots: 'media', exports: 'media', replay_export_temp: 'media', replay_videos: 'media', replay_recordings: 'media', flashback: 'media' };

// Bytes under a folder, never through a link. A file with other names is one
// shared with other profiles (contentStore.js): it takes its room once
async function weigh(dir, onFile, depth = 0) {
  if (depth > 40) return;
  for (const e of await listDir(dir)) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) await weigh(p, onFile, depth + 1);
    else if (e.isFile()) {
      const st = await fsp.lstat(p).catch(() => null);
      if (st) onFile(st.size, st.nlink > 1);
    }
  }
}

// → { total, shared, worlds, content, logs, media, other }
async function profileSpace(root) {
  const out = { total: 0, shared: 0, worlds: 0, content: 0, logs: 0, media: 0, other: 0 };
  const add = (kind) => (size, shared) => {
    if (shared) out.shared += size;
    else {
      out[kind] += size;
      out.total += size;
    }
  };
  const game = gameDirOf(root);
  for (const e of await listDir(root)) {
    const p = path.join(root, e.name);
    if (p === game || e.isSymbolicLink()) continue;
    if (e.isDirectory()) await weigh(p, add('other'));
    else add('other')(((await fsp.lstat(p).catch(() => null)) || { size: 0 }).size, false);
  }
  const st = await fsp.lstat(game).catch(() => null);
  if (!st || !st.isDirectory()) return out; // (synced with another launcher: its files are there)
  for (const e of await listDir(game)) {
    if (e.isSymbolicLink()) continue;
    const p = path.join(game, e.name);
    if (e.isDirectory()) await weigh(p, add(KIND[e.name] || 'other'));
    else add('other')(((await fsp.lstat(p).catch(() => null)) || { size: 0 }).size, false);
  }
  return out;
}

const LOG = /^\d{4}-\d{2}-\d{2}-\d+\.log(\.gz)?$|^debug-\d+\.log(\.gz)?$|\.log\.gz$/;
const CRASH = /^crash-.+\.txt$/;

// profiles: [{ id, root, mcVersion, java: [majors] | null (it couldn't be told) }]
// javaDir: Havi Hub's own Javas; versionsDir: the game's .jar files; keep: the
// versions that stay all the same (the one the textures are read from)
// → { logs, javas, versions }: each { size, items: [{ path, size, name }] }
async function unused({ profiles, javaDir, versionsDir, keep = [], usedJavas = [], now = Date.now() }) {
  const logs = [];
  for (const p of profiles) {
    const game = gameDirOf(p.root);
    for (const [dir, name] of [['logs', LOG], ['crash-reports', CRASH]]) {
      const at = path.join(game, dir);
      const own = await fsp.lstat(at).catch(() => null);
      if (!own || !own.isDirectory()) continue;
      for (const e of await listDir(at)) {
        if (!e.isFile() || !name.test(e.name)) continue;
        const f = path.join(at, e.name);
        const st = await fsp.lstat(f).catch(() => null);
        if (st && st.isFile() && now - st.mtimeMs > OLD_LOGS) logs.push({ path: f, size: st.size, name: e.name });
      }
    }
  }
  const sizeOf = async (dir) => {
    let n = 0;
    await weigh(dir, (s) => (n += s));
    return n;
  };
  const javas = [];
  // (with a profile whose Java can't be told, none is offered)
  if (javaDir && profiles.every((p) => p.mcVersion && Array.isArray(p.java) && p.java.length)) {
    const needed = new Set(profiles.flatMap((p) => p.java));
    for (const e of await listDir(javaDir)) {
      const m = /^temurin-(\d+)$/.exec(e.name);
      const dir = path.join(javaDir, e.name);
      if (!m || !e.isDirectory() || needed.has(Number(m[1])) || usedJavas.some((j) => j && isInside(j, dir))) continue;
      javas.push({ path: dir, size: await sizeOf(dir), name: `Java ${m[1]}` });
    }
  }
  const versions = [];
  // (nor any version, with a profile that doesn't say its own)
  if (versionsDir && profiles.every((p) => p.mcVersion)) {
    const needed = new Set([...profiles.map((p) => p.mcVersion), ...keep].filter(Boolean));
    for (const e of await listDir(versionsDir)) {
      const dir = path.join(versionsDir, e.name);
      if (!e.isDirectory() || needed.has(e.name)) continue;
      // (a folder of a game's version: it has its .jar)
      if (!(await listDir(dir)).some((f) => f.name.startsWith(`minecraft-${e.name}`) && f.name.endsWith('.jar'))) continue;
      versions.push({ path: dir, size: await sizeOf(dir), name: `Minecraft ${e.name}` });
    }
  }
  const sum = (items) => ({ size: items.reduce((n, i) => n + i.size, 0), items });
  return { logs: sum(logs), javas: sum(javas), versions: sum(versions) };
}

// Deletes the kinds asked for, of what is unused right now. → bytes freed
// (logs go to the trash; what is downloaded again by itself is deleted)
async function clean(kinds, opts, trashFn) {
  const now = await unused(opts);
  let freed = 0;
  for (const k of ['logs', 'javas', 'versions']) {
    if (!kinds.includes(k)) continue;
    for (const i of now[k].items) {
      const st = await fsp.lstat(i.path).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;
      try {
        if (k === 'logs') await toTrash(i.path, trashFn);
        else await fsp.rm(i.path, { recursive: true, force: true, maxRetries: 3 });
        freed += i.size;
      } catch (e) {
        if (e.code === 'NO_TRASH') throw e;
        console.error('space', e.message); // (in use: it stays)
      }
    }
  }
  return freed;
}

module.exports = { profileSpace, unused, clean };
