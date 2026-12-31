// What a mod exports (Flashback's and Replay Mod's videos, pictures,
// schematics…), out of the sandbox. The game writes in its own profile only,
// and that stays so: a mod that saves "in Videos" can't. So Havi Hub, from
// outside, copies what it finished to <Videos>/Havi Hub/<profile>, and says it.
//
// Flashback keeps in replay_export_temp the video it could not move to where
// the person said, and deletes that folder the next time the game opens.
//
// Nothing of this goes by what the game says: only plain files (never a link)
// of kinds that no program runs, from these folders of the profile, to a
// folder that is always the same.
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { settingsOf } = require('../sandbox');
const { gameDirOf } = require('../prism/instances');
const state = require('./state');

const MEDIA = /\.(mp4|mkv|webm|mov|avi|gif|png|apng|webp|jpe?g|exr|ogg|opus|mp3|wav|flac|aac)$/i;
const FILES = /\.(mp4|mkv|webm|mov|avi|gif|png|apng|webp|jpe?g|exr|ogg|opus|mp3|wav|flac|aac|schem|schematic|litematic|bp|nbt|obj|mtl|stl|glb|gltf|csv|txt|json|mcpr|zip)$/i;
// (exports: where the "save as" of the sandbox answers, ../sandbox.js SAVE_SHIM)
const FOLDERS = [
  ['', MEDIA],
  ['exports', FILES],
  ['replay_export_temp', MEDIA],
  ['replay_videos', MEDIA],
];
const EVERY = 5000; // ms between looks
const STILL = 12000; // a file that hasn't changed for this long is finished
const MAX = 200; // files looked at in each folder

// a folder's or a file's name that every system takes
const nameFor = (s, or) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
    .trim()
    .replace(/^\.+|[. ]+$/g, '') || or;

// The finished files of a profile's game since `since`: [{ file, name, key }]
async function finished(game, { since, now = Date.now(), still = STILL }) {
  const out = [];
  for (const [dir, kinds] of FOLDERS) {
    const at = path.join(game, dir);
    const own = await fsp.lstat(at).catch(() => null);
    if (!own || !own.isDirectory()) continue; // (nor a link to another folder)
    const names = (await fsp.readdir(at).catch(() => [])).filter((n) => kinds.test(n)).slice(0, MAX);
    for (const n of names) {
      const file = path.join(at, n);
      const st = await fsp.lstat(file).catch(() => null);
      if (!st || !st.isFile() || !st.size || st.nlink > 1 || st.mtimeMs < since || (still && now - st.mtimeMs < still)) continue;
      out.push({ file, name: n, size: st.size, key: `${file}|${st.size}|${st.mtimeMs}` });
    }
  }
  return out;
}

// The file itself, never what a link put in its place leads to
async function copyOut(from, to) {
  const src = await fsp.open(from, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  const part = `${to}.part`;
  try {
    if (!(await src.stat()).isFile()) throw new Error('not a file');
    await fsp.rm(part, { force: true });
    await fsp.writeFile(part, src.createReadStream({ autoClose: false }), { flag: 'wx' });
    await fsp.rename(part, to);
  } catch (e) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw e;
  } finally {
    await src.close().catch(() => {});
  }
}

async function free(dir, name) {
  const ext = path.extname(name);
  const base = nameFor(name.slice(0, name.length - ext.length), 'export');
  for (let i = 1; ; i++) {
    const to = path.join(dir, `${base}${i > 1 ? ` (${i})` : ''}${ext}`);
    if (!(await fsp.lstat(to).catch(() => null))) return to;
  }
}

// One game's exports, from when it opens until it ends
class Exports {
  constructor({ game, folder, since = Date.now(), onSaved = () => {}, every = EVERY, still = STILL }) {
    Object.assign(this, { game, folder, since, onSaved, still });
    this.done = new Set();
    this.busy = null;
    this.timer = setInterval(() => this.look().catch((e) => console.error('exports', e.message)), every);
    if (this.timer.unref) this.timer.unref();
  }

  look(still = this.still) {
    // (one look at a time: a long video takes a while to copy)
    this.busy = (this.busy || Promise.resolve()).catch(() => {}).then(() => this.take(still));
    return this.busy;
  }

  async take(still) {
    const saved = [];
    for (const f of await finished(this.game, { since: this.since, still })) {
      if (this.done.has(f.key)) continue;
      this.done.add(f.key);
      await fsp.mkdir(this.folder, { recursive: true });
      const to = await free(this.folder, f.name);
      await copyOut(f.file, to);
      saved.push(to);
    }
    if (saved.length) this.onSaved(saved);
    return saved;
  }

  // the game ended: nobody writes any more, so whatever is there is finished
  end() {
    clearInterval(this.timer);
    return this.look(0);
  }
}

const open = new Map(); // profile id → Exports

const baseFolder = () => path.join(app.getPath('videos'), 'Havi Hub');
const folderFor = (name) => path.join(baseFolder(), nameFor(name, 'Minecraft'));

const failed = (e) => console.error('exports', e.message);

// → what is still being copied when a game ends, or null
function onRunning(payload, emit) {
  const { id, running, preparing } = payload || {};
  if (!id || preparing) return null;
  if (running) {
    start(payload, emit).catch(failed);
    return null;
  }
  const x = open.get(id);
  open.delete(id);
  return x ? x.end().catch(failed) : null;
}

async function start({ id, startedAt }, emit) {
  const s = settingsOf(state.config && state.config.get());
  // (a game outside the sandbox already saves where it is told)
  if (open.has(id) || !s.enabled || s.off.includes(id) || s.exports === false || !state.services) return;
  const root = await state.services.instances.locate(id);
  const inst = await state.services.instances.get(id).catch(() => null);
  if (open.has(id)) return;
  const folder = folderFor((inst && inst.name) || id);
  open.set(
    id,
    new Exports({
      game: gameDirOf(root),
      folder,
      since: (startedAt || Date.now()) - 2000,
      onSaved: async (files) => {
        // (noted first: the gallery looks again when it is told)
        if (state.services.videos) await state.services.videos.add(id, files).catch(failed);
        emit('exports:saved', { id, folder, files: files.map((f) => path.basename(f)) });
      },
    }),
  );
}

module.exports = { baseFolder, onRunning, Exports, finished, folderFor, nameFor };
