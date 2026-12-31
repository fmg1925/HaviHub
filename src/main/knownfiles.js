// The files Havi Hub knows for what they are, by their own bytes (SHA-1):
// the ones Modrinth or CurseForge recognized, and the ones it downloaded from
// them itself, checked. Kept in <userData>/security/known.json, where no game
// reaches: what the game folder says of a file (its .pw.toml) can be written
// by a mod or come inside a pack, so it only says where to ask.
//   files     sha1 → [source, projectId]
//   profiles  profile id → { file name: the sha1 it had when it was known }
//   asked     sha1 → when both platforms said they don't know it
const path = require('node:path');
const { readJson, writeJson } = require('./util/fsx');

const SHA1 = /^[0-9a-f]{40}$/;
const MAX_FILES = 50000;
const MAX_ASKED = 20000;

class KnownFiles {
  constructor(dir = () => null) {
    this.dir = dir;
    this.data = null;
    this.dirty = false;
  }

  // where it is kept (a function: the folder is known once the app is ready)
  use(dir) {
    this.dir = dir;
    this.data = null;
  }

  file() {
    const d = this.dir();
    return d ? path.join(d, 'known.json') : null;
  }

  load() {
    if (!this.data) {
      const file = this.file();
      this.data = Promise.resolve(file ? readJson(file, {}) : {}).then((d) => ({
        files: new Map(Object.entries((d && d.files) || {}).filter(([h, v]) => SHA1.test(h) && Array.isArray(v))),
        profiles: new Map(Object.entries((d && d.profiles) || {}).filter(([, v]) => v && typeof v === 'object')),
        asked: new Map(Object.entries((d && d.asked) || {}).filter(([h, v]) => SHA1.test(h) && Number.isFinite(v))),
      }));
    }
    return this.data;
  }

  // { source, projectId } of the file with this sha1, or null
  async get(sha1) {
    const v = (await this.load()).files.get(String(sha1 || '').toLowerCase());
    return v ? { source: String(v[0]), projectId: String(v[1]) } : null;
  }

  async add(sha1, { source, projectId }) {
    const h = String(sha1 || '').toLowerCase();
    if (!SHA1.test(h) || !source) return;
    const { files } = await this.load();
    if (files.has(h)) return;
    if (files.size >= MAX_FILES) files.delete(files.keys().next().value);
    files.set(h, [source, String(projectId || '')]);
    this.dirty = true;
  }

  // when both platforms last said that they don't know this file (0: never)
  async askedAt(sha1) {
    return (await this.load()).asked.get(String(sha1 || '').toLowerCase()) || 0;
  }

  async noteAsked(sha1, at = Date.now()) {
    const h = String(sha1 || '').toLowerCase();
    if (!SHA1.test(h)) return;
    const { asked } = await this.load();
    asked.delete(h);
    if (asked.size >= MAX_ASKED) asked.delete(asked.keys().next().value);
    asked.set(h, at);
    this.dirty = true;
  }

  // the sha1 a profile's file had the last time it was known ('' if never)
  async had(id, name) {
    const p = (await this.load()).profiles.get(id);
    return p && Object.hasOwn(p, name) ? String(p[name]) : '';
  }

  // what a profile's files are now: { file name: sha1 }, the known ones
  async setProfile(id, names) {
    const { profiles } = await this.load();
    const now = Object.fromEntries(Object.entries(names).sort());
    if (JSON.stringify(profiles.get(id) || {}) === JSON.stringify(now)) return;
    profiles.set(id, now);
    this.dirty = true;
  }

  // (a profile that is deleted)
  async forgetProfile(id) {
    if ((await this.load()).profiles.delete(id)) this.dirty = true;
    await this.save();
  }

  async save() {
    const file = this.file();
    if (!this.dirty || !file) return;
    const { files, profiles, asked } = await this.load();
    this.dirty = false;
    await writeJson(file, { files: Object.fromEntries(files), profiles: Object.fromEntries(profiles), asked: Object.fromEntries(asked) }, 0).catch((e) => {
      this.dirty = true; // (a full disk: the next time)
      console.error('known files', e.message);
    });
  }
}

// the app's own (services.js says where)
const knownFiles = new KnownFiles();

module.exports = { KnownFiles, knownFiles };
