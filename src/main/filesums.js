// The SHA-1 of the files of the profiles, read once: the check before a game
// (security.js), its history (history.js) and what its mods use
// (app/sandbox-perms.js) all want the same ones, and with a big modpack each
// reading takes seconds. Kept in <userData>/security/sums.json, where no game
// reaches, so the first game after opening Havi Hub doesn't read them again:
//   path → [size, mtime, ctime, inode, sha1, day it was last used]
// A file is the same one while all of that is (ctime: a program that changes
// the file can set its mtime back, not so easily its ctime). What came from
// the disk is still read again, once, in the background (recheck): one that
// isn't what it was is forgotten, and the next check finds it changed.
const path = require('node:path');
const fsp = require('node:fs/promises');
const { readJson, writeJson } = require('./util/fsx');
const { hashFile } = require('./util/hash');

const SHA1 = /^[0-9a-f]{40}$/;
const MAX_FILES = 60000;
const KEEP_DAYS = 90;
const AT_ONCE = 4; // files read at the same time
const SAVE_MS = 1500;
const today = () => Math.floor(Date.now() / 86400000);
const same = (e, st) => e[0] === st.size && e[1] === st.mtimeMs && e[2] === st.ctimeMs && e[3] === String(st.ino);

class FileSums {
  constructor(dir = () => null) {
    this.dir = dir;
    this.reset();
  }

  // where it is kept (a function: the folder is known once the app is ready)
  use(dir) {
    this.dir = dir;
    this.reset();
  }

  reset() {
    clearTimeout(this.timer);
    this.data = null;
    this.fromDisk = new Set(); // paths not read by this run yet
    this.reading = new Map(); // path|size|… → the reading under way
    this.active = 0;
    this.queue = [];
    this.timer = null;
  }

  file() {
    const d = this.dir();
    return d ? path.join(d, 'sums.json') : null;
  }

  load() {
    if (!this.data) {
      const file = this.file();
      this.data = Promise.resolve(file ? readJson(file, {}).catch(() => ({})) : {}).then((d) => {
        const old = today() - KEEP_DAYS;
        const files = d && d.version === 1 && d.files && typeof d.files === 'object' ? d.files : {};
        const m = new Map(Object.entries(files).filter(([, e]) => Array.isArray(e) && e.length === 6 && SHA1.test(e[4]) && e[5] >= old));
        for (const p of m.keys()) this.fromDisk.add(p);
        return m;
      });
    }
    return this.data;
  }

  // file's sha1, again only when it changed; null when it can't be read. st:
  // its stat, if it is known; read: another way to read it (gamefs)
  async get(file, { st, read } = {}) {
    const s = st || (await fsp.stat(file).catch(() => null));
    if (!s || !s.isFile()) return null;
    const m = await this.load();
    const e = m.get(file);
    if (e && same(e, s)) {
      if (e[5] !== today()) {
        e[5] = today();
        this.saveSoon();
      }
      return e[4];
    }
    const key = `${file}|${s.size}|${s.mtimeMs}|${s.ctimeMs}|${s.ino}`;
    if (!this.reading.has(key)) {
      const job = this.turn(() => (read ? read() : hashFile(file, 'sha1')))
        .catch(() => null)
        .then(async (sum) => {
          // (one written to meanwhile isn't kept)
          const after = sum ? await fsp.lstat(file).catch(() => null) : null;
          if (after && same([s.size, s.mtimeMs, s.ctimeMs, String(s.ino)], after)) await this.note(file, s, sum);
          return sum;
        })
        .finally(() => this.reading.delete(key));
      this.reading.set(key, job);
    }
    return this.reading.get(key);
  }

  // a sha1 worked out elsewhere, of the file as st says
  async note(file, st, sha1) {
    if (!SHA1.test(String(sha1))) return;
    const m = await this.load();
    m.delete(file);
    m.set(file, [st.size, st.mtimeMs, st.ctimeMs, String(st.ino), sha1, today()]);
    this.fromDisk.delete(file);
    if (m.size > MAX_FILES) m.delete(m.keys().next().value);
    this.saveSoon();
  }

  // a few at a time
  async turn(fn) {
    if (this.active >= AT_ONCE) await new Promise((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  // The files of a folder that only the disk vouches for, read again one by
  // one: the ones that aren't what it said → [paths]. wait(): before each one
  async recheck(folder, { wait = async () => {} } = {}) {
    const m = await this.load();
    const wrong = [];
    for (const file of [...this.fromDisk]) {
      if (!file.startsWith(folder + path.sep)) continue;
      await wait();
      const e = m.get(file);
      const st = await fsp.lstat(file).catch(() => null);
      this.fromDisk.delete(file);
      if (!e || !st || !st.isFile() || !same(e, st)) continue;
      const now = await hashFile(file, 'sha1').catch(() => null);
      if (now === null || now === e[4]) continue;
      m.delete(file);
      wrong.push(file);
      this.saveSoon();
    }
    return wrong;
  }

  saveSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), SAVE_MS);
    if (this.timer.unref) this.timer.unref();
  }

  async save() {
    clearTimeout(this.timer);
    const file = this.file();
    if (!file || !this.data) return;
    const m = await this.data;
    await writeJson(file, { version: 1, files: Object.fromEntries(m) }, 0).catch((e) => console.error('file sums', e.message));
  }
}

// the app's own (services.js says where)
const fileSums = new FileSums();

module.exports = { FileSums, fileSums };
