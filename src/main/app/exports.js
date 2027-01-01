// What a mod exports (Flashback's and Replay Mod's videos, pictures,
// schematics…), out of the sandbox. The game writes in its own profile only,
// and that stays so: a mod that saves "in Videos" can't. So Havi Hub, from
// outside, copies what it finished to <Videos>/Havi Hub/<profile>, and says it.
//
// When the mod asks where to save, the part of the sandbox that is outside
// shows the computer's own dialog, with all of the person's folders, and notes
// what they chose (<sandbox>/saves: build/helper/havihub-sandbox.c askWhere,
// ../sandbox.js DIALOG_SH). The game is told a name in its "exports" folder, and
// what it writes there is taken to the place the person chose.
//
// Flashback keeps in replay_export_temp the video it could not move to where
// the person said, and deletes that folder the next time the game opens.
//
// Nothing of this goes by what the game says: only plain files (never a link)
// of kinds that no program runs, from these folders of the profile, to a
// folder that is always the same or to the place the person chose themselves.
const { app } = require('electron');
const crypto = require('node:crypto');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { settingsOf } = require('../sandbox');
const gamefs = require('../util/gamefs');
const { gameDirOf } = require('../prism/instances');
const { MEDIA, FILES } = require('../../shared/exportkinds');
const state = require('./state');

// (exports: where the "save as" of the sandbox answers, ../sandbox.js SAVE_SHIM)
const FOLDERS = [
  ['', MEDIA],
  ['exports', FILES],
  ['replay_export_temp', MEDIA],
  ['replay_videos', MEDIA],
];
const EVERY = 5000; // ms between looks
const STILL = 12000; // a file that hasn't changed for this long is finished
const SOON = 3000; // and one the person is waiting for (if it does change later, it is taken again)
const MAX = 200; // files looked at in each folder

// a folder's or a file's name that every system takes
const nameFor = (s, or) =>
  String(s || '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
    .trim()
    .replace(/^\.+|[. ]+$/g, '') || or;

// What the person chose for this profile's files: [{ note, name, to, own, at }].
// name: the one the game was given (without its ending, when the dialog didn't
// say it); own: the one the mod had thought of; at: when
async function chosen(savesDir, id) {
  const out = [];
  if (!savesDir) return out;
  for (const n of await fsp.readdir(savesDir).catch(() => [])) {
    if (!/^[0-9a-f]{16}\.txt$/.test(n)) continue;
    const note = path.join(savesDir, n);
    const [profile, name, to, own = ''] = (await fsp.readFile(note, 'utf8').catch(() => '')).split(/\r?\n/);
    if (profile !== id) continue;
    const named = (n) => n && path.basename(n) === n;
    if ((named(name) || (!name && named(own))) && to && path.isAbsolute(to)) out.push({ note, name, to, own, at: ((await fsp.stat(note).catch(() => null)) || {}).mtimeMs || 0 });
    else await fsp.rm(note, { force: true });
  }
  return out;
}
const without = (name) => name.replace(FILES, '');
const choiceOf = (choices, name, by = 'name') => choices.find((c) => c[by] && c[by] === name) || choices.find((c) => c[by] && !FILES.test(c[by]) && c[by] === without(name));

// The finished files of a profile's game since `since`: [{ file, name, key, choice }]
async function finished(game, { since, now = Date.now(), still = STILL, choices = [] }) {
  const out = [];
  // the ones the mod saves with its own name, wherever in its folder
  const loose = choices.filter((c) => !c.name);
  const own = loose.length ? (await fsp.readdir(game, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => [e.name, FILES, loose]) : [];
  if (loose.length) own.unshift(['', FILES, loose]);
  for (const [dir, kinds, only] of [...own, ...FOLDERS]) {
    const at = path.join(game, dir);
    const real = await fsp.lstat(at).catch(() => null);
    if (!real || !real.isDirectory()) continue; // (nor a link to another folder)
    const names = (await fsp.readdir(at).catch(() => [])).filter((n) => kinds.test(n)).slice(0, MAX);
    for (const n of names) {
      const file = path.join(at, n);
      const st = await fsp.lstat(file).catch(() => null);
      // (in "exports", by the name given; in the game folder itself, one written
      // after the dialog with the name the mod had)
      const choice = !only && dir === 'exports' ? choiceOf(choices, n) : (only || dir === '') && st ? choiceOf((only || choices).filter((c) => st.mtimeMs >= c.at - 2000), n, 'own') : undefined;
      if (only && !choice) continue;
      const quiet = choice ? Math.min(still, SOON) : still;
      if (!st || !st.isFile() || !st.size || st.nlink > 1 || (!choice && st.mtimeMs < since) || (quiet && now - st.mtimeMs < quiet)) continue;
      out.push({ file, name: n, size: st.size, key: `${file}|${st.size}|${st.mtimeMs}`, choice });
    }
  }
  return out;
}

// The file itself, in the game folder, never what a link put in its place (or
// in its folder's) leads to
async function copyOut(game, from, to) {
  const src = await gamefs.openRead(game, from);
  if (!src) throw new Error(`not a file of the game: ${from}`);
  // (a name of its own: the person may have a "….part" of theirs there)
  const part = `${to}.${crypto.randomBytes(4).toString('hex')}.part`;
  try {
    await fsp.writeFile(part, src.fh.createReadStream({ autoClose: false }), { flag: 'wx' });
    await fsp.rename(part, to);
  } catch (e) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw e;
  } finally {
    await src.fh.close().catch(() => {});
  }
}

async function sameFile(a, b) {
  const [x, y] = await Promise.all([a, b].map((p) => fsp.stat(p, { bigint: true }).catch(() => null)));
  return Boolean(x && y && x.ino === y.ino && x.dev === y.dev);
}

// A name that isn't taken in a folder (gamefs.holdChosen)
async function free(dir, name) {
  const ext = path.extname(name);
  const base = nameFor(name.slice(0, name.length - ext.length), 'export');
  for (let i = 1; ; i++) {
    const as = `${base}${i > 1 ? ` (${i})` : ''}${ext}`;
    if (!(await fsp.lstat(dir.at(as)).catch(() => null))) return as;
  }
}

// The name there of a file the person chose a place for. One of that name is
// written over: the dialog asked them; not when its ending had to be put after
// what they wrote
async function nameIn(dir, choice, name) {
  const ext = path.extname(name);
  const as = path.basename(choice.to);
  if (path.extname(as).toLowerCase() !== ext.toLowerCase()) return free(dir, `${as}${ext}`);
  const there = await fsp.lstat(dir.at(as)).catch(() => null);
  return there && !there.isFile() ? free(dir, as) : as;
}

// A file of the game's put in a folder, with the name that name(dir) says →
// { to: where it is, same: it was there already }, or null when the folder isn't
// there any more, or is now a link of the game's to somewhere else
async function putIn(game, file, folder, name) {
  const dir = await gamefs.holdChosen(game, folder);
  if (!dir) return null;
  try {
    const as = await name(dir);
    // (they may have chosen the very folder it is in)
    const same = await sameFile(dir.at(as), file);
    if (!same) await copyOut(game, file, dir.at(as));
    return { to: path.join(folder, as), same };
  } finally {
    await dir.close();
  }
}

// One game's exports, from when it opens until it ends
class Exports {
  constructor({ game, folder, id = '', savesDir = '', since = Date.now(), onSaved = () => {}, every = EVERY, still = STILL }) {
    Object.assign(this, { game, folder, id, savesDir, since, onSaved, still });
    this.done = new Set();
    this.placed = new Map(); // what went where the person said: name → { key, to }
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
    const choices = await chosen(this.savesDir, this.id);
    for (const f of await finished(this.game, { since: this.since, still, choices })) {
      if (this.done.has(f.key)) continue;
      this.done.add(f.key);
      const at = path.relative(this.game, f.file);
      const before = this.placed.get(at);
      let put = null;
      if (before || f.choice) {
        const chose = before ? before.to : f.choice.to;
        // (a place that can't be written to: in Videos, as the others)
        put = await putIn(this.game, f.file, path.dirname(chose), (dir) => (before ? path.basename(chose) : nameIn(dir, f.choice, f.name))).catch((e) => (console.error('exports', e.message), null));
      }
      if (put) {
        if (!put.same) this.placed.set(at, { key: f.key, to: put.to });
        if (!before) saved.push(put.to);
        continue;
      }
      await fsp.mkdir(this.folder, { recursive: true });
      put = await putIn(this.game, f.file, this.folder, (dir) => free(dir, f.name));
      if (put) saved.push(put.to);
    }
    if (saved.length) await this.onSaved(saved);
    return saved;
  }

  // the game ended: nobody writes any more, so whatever is there is finished
  async end() {
    clearInterval(this.timer);
    const saved = await this.look(0);
    // what is where the person chose is not kept twice (one the mod saved in a
    // folder of its own stays there too)
    for (const [at, { key, to }] of this.placed) {
      if (path.dirname(at) !== 'exports') continue;
      const file = path.join(this.game, at);
      const dir = await gamefs.holdDir(this.game, path.dirname(file), { follow: false });
      if (!dir) continue;
      const inDir = dir.at(path.basename(file));
      try {
        const st = await fsp.lstat(inDir).catch(() => null);
        const there = await fsp.stat(to).catch(() => null);
        if (st && st.isFile() && key === `${file}|${st.size}|${st.mtimeMs}` && there && there.size === st.size) await fsp.rm(inDir, { force: true }).catch(() => {});
      } finally {
        await dir.close();
      }
    }
    for (const c of await chosen(this.savesDir, this.id)) await fsp.rm(c.note, { force: true }).catch(() => {});
    return saved;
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
      id,
      savesDir: path.join(app.getPath('userData'), 'sandbox', 'saves'),
      since: (startedAt || Date.now()) - 2000,
      onSaved: async (files) => {
        // (noted first: the gallery looks again when it is told)
        if (state.services.videos) await state.services.videos.add(id, files).catch(failed);
        // (each folder with its own: the person may have chosen another one)
        for (const dir of new Set(files.map((f) => path.dirname(f)))) emit('exports:saved', { id, folder: dir, files: files.filter((f) => path.dirname(f) === dir).map((f) => path.basename(f)) });
      },
    }),
  );
}

module.exports = { baseFolder, onRunning, Exports, finished, folderFor, nameFor };
