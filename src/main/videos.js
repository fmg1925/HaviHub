// The videos the mods exported (Flashback, Replay Mod…), to see them next to
// the screenshots: those Havi Hub took out of a profile (app/exports.js), noted
// with the profile they are of, and whatever else is in <Videos>/Havi Hub.
// The page gets each by a number of its own (havihub://video/<key>), never by a
// path: only the files of this list can be asked for.
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { readJson, writeJson, listDir } = require('./util/fsx');

const VIDEO = /\.(mp4|webm|mkv|mov|avi)$/i;
// (what the page can play; the others open with the computer's own player)
const PLAYS = /\.(mp4|webm|mov|mkv)$/i;
const TYPES = { '.mp4': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska' };
const MAX = 2000;

const keyOf = (file) => crypto.createHash('sha1').update(path.resolve(file)).digest('hex').slice(0, 20);

class Videos {
  // folder: <Videos>/Havi Hub, with a folder for each profile
  constructor({ dir, folder }) {
    this.file = path.join(dir, 'videos.json');
    this.folder = folder;
    this.byKey = new Map();
  }

  async noted() {
    const l = await readJson(this.file, []).catch(() => []);
    return Array.isArray(l) ? l.filter((v) => v && typeof v.path === 'string' && path.isAbsolute(v.path)) : [];
  }

  // saved out of a profile's game
  async add(id, files) {
    const list = files.filter((f) => VIDEO.test(f));
    if (!list.length) return;
    const was = (await this.noted()).filter((v) => !list.includes(v.path));
    await writeJson(this.file, [...was, ...list.map((f) => ({ path: f, id }))].slice(-MAX), 0, { durable: true });
  }

  async all() {
    const found = new Map(); // path → profile id, or its folder's name
    const base = this.folder();
    for (const e of await listDir(base)) if (e.isDirectory()) for (const f of await listDir(path.join(base, e.name))) if (f.isFile() && VIDEO.test(f.name)) found.set(path.join(base, e.name, f.name), { folder: e.name });
    for (const v of await this.noted()) found.set(v.path, { id: v.id, folder: path.basename(path.dirname(v.path)) });
    const out = [];
    for (const [file, of] of found) {
      const st = await fsp.lstat(file).catch(() => null);
      if (!st || !st.isFile()) continue;
      const key = keyOf(file);
      this.byKey.set(key, file);
      out.push({ key: `v:${key}`, video: true, plays: PLAYS.test(file), name: path.basename(file), path: file, url: `havihub://video/${key}`, instanceId: of.id || '', folder: of.folder, mtime: st.mtimeMs, size: st.size });
    }
    return out.sort((a, b) => b.mtime - a.mtime).slice(0, MAX);
  }

  // the file of one the page asked for (listed before), or ''
  async fileOf(key) {
    if (!this.byKey.has(key)) await this.all();
    return this.byKey.get(key) || '';
  }

  async remove(key, trash) {
    const file = await this.fileOf(String(key).replace(/^v:/, ''));
    if (!file) return false;
    await trash(file);
    this.byKey.delete(keyOf(file));
    await writeJson(this.file, (await this.noted()).filter((v) => v.path !== file), 0, { durable: true });
    return true;
  }
}

// "bytes=0-1023" of a file of `size` bytes → [from, to], or null (all of it).
// The player asks for the part it is going to show
function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || ''));
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from <= to && from < size ? [from, to] : 'bad';
}

module.exports = { Videos, rangeOf, VIDEO, TYPES };
