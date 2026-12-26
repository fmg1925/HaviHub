// Before a game starts: are its mods still what was installed?
//   - changed: a mod with metadata (installed from Modrinth or CurseForge, or
//     found there by its hash) whose file no longer has the hash it was
//     installed with. Something changed it after it was installed: the way
//     fractureiser spread, writing itself into every jar it found.
//   - changed since the last game: a mod without metadata whose file is not
//     the one the last game had (the profile's history, history.js), by the
//     same name. The person may have replaced it; it is asked.
//   - suspicious: a mod that neither Modrinth nor CurseForge has (by its
//     hash) whose code has strong signs of malware (jarinfo.js).
// What the person lets through ("Jugar igual") is not asked again for that
// very file in that profile.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { hashFile, curseFingerprint } = require('./util/hash');

const HASHES = new Set(['sha1', 'sha256', 'sha512', 'md5']);

class Security {
  // content: prism/content.js; history: history.js; adopt(id, items) → the
  // files found on the platforms now (platforms/adopt.js); dir: where what
  // was let through is kept; cache: a jarinfo.JarInfoCache
  constructor({ content, history, adopt, dir, cache }) {
    this.content = content;
    this.history = history;
    this.adopt = adopt || (async () => new Map());
    this.dir = dir;
    this.cache = cache;
    this.sums = new Map(); // "path|size|mtime" → sha1
  }

  // a file's sha1, again only when it changed
  async sha1(file) {
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile()) return null;
    // (ctime: a program that changes the file can set its mtime back, not its ctime)
    const key = `${file}|${st.size}|${st.mtimeMs}|${st.ctimeMs}|${st.ino}`;
    if (this.sums.has(key)) return this.sums.get(key);
    const sum = await hashFile(file, 'sha1').catch(() => null);
    if (sum) {
      if (this.sums.size > 20000) this.sums.clear();
      this.sums.set(key, sum);
    }
    return sum;
  }

  file() {
    return path.join(this.dir, 'accepted.json');
  }

  async accepted() {
    try {
      const d = JSON.parse(await fsp.readFile(this.file(), 'utf8'));
      return d && typeof d === 'object' ? d : {};
    } catch {
      return {};
    }
  }

  // the person let these files through ([sha1]) in this profile
  async accept(id, sha1s) {
    const d = await this.accepted();
    const set = new Set(Array.isArray(d[id]) ? d[id] : []);
    for (const s of [].concat(sha1s || [])) if (/^[0-9a-f]{40}$/.test(String(s))) set.add(String(s));
    d[id] = [...set].slice(-2000);
    await fsp.mkdir(this.dir, { recursive: true });
    await fsp.writeFile(`${this.file()}.tmp`, JSON.stringify(d));
    await fsp.rename(`${this.file()}.tmp`, this.file());
  }

  // (a profile that is deleted)
  async forget(id) {
    const d = await this.accepted();
    if (!Object.hasOwn(d, id)) return;
    delete d[id];
    await fsp.writeFile(`${this.file()}.tmp`, JSON.stringify(d));
    await fsp.rename(`${this.file()}.tmp`, this.file());
  }

  async hashIn(file, format) {
    const f = String(format || '').toLowerCase();
    if (f === 'murmur2') return String(await curseFingerprint(file));
    if (HASHES.has(f)) return hashFile(file, f);
    return null;
  }

  // What the profile's mods are now: { changed, since, suspicious, scanned }
  // (each: { file, name, sha1, signs?, risk? })
  async check(id, { lookup = true } = {}) {
    const { items } = await this.content.list(id, 'mods');
    const jars = items.filter((i) => !i.isDir && /\.jar$/i.test(i.baseName));
    const ok = new Set((await this.accepted())[id] || []);
    const last = await this.lastPoint(id);
    const out = { changed: [], since: [], suspicious: [], unknown: 0, checked: 0 };
    const loose = []; // without metadata: { it, since, suspicious }
    for (const it of jars) {
      if (!it.enabled) continue;
      const sha1 = await this.sha1(it.path);
      if (!sha1) continue;
      out.checked++;
      const entry = { file: it.fileName, name: it.name || it.baseName, sha1 };
      if (it.meta && it.meta.hash) {
        const fmt = String(it.meta.hashFormat || 'sha1').toLowerCase();
        const now = fmt === 'sha1' ? sha1 : await this.hashIn(it.path, fmt).catch(() => null);
        if (now !== null && now !== undefined && String(now).toLowerCase() !== String(it.meta.hash).toLowerCase()) {
          if (!ok.has(sha1)) out.changed.push({ ...entry, source: it.meta.provider || '' });
        }
        continue;
      }
      const mine = { it };
      loose.push(mine);
      // the same name as in the last game, another file
      const before = last && last.files[`mods/${it.fileName}`];
      if (before && before[0] !== sha1 && !ok.has(sha1)) mine.since = entry;
      if (this.cache) {
        const info = await this.cache.get(it.path, sha1).catch(() => null);
        if (info && info.risk === 'high' && !ok.has(sha1)) mine.suspicious = { ...entry, risk: info.risk, signs: info.signs };
      }
    }
    // Those are looked up on the platforms by their hash: the ones found get
    // metadata, and count as installed from there. It can only take a warning
    // away: with none to give, the game doesn't wait for an answer
    let found = new Map();
    if (lookup && loose.length) {
      const asked = this.adopt(id, items).catch(() => new Map());
      if (loose.some((m) => m.since || m.suspicious)) found = await asked;
    }
    for (const m of loose) {
      if (found.has(m.it.baseName)) continue;
      out.unknown++;
      if (m.since) out.since.push(m.since);
      if (m.suspicious) out.suspicious.push(m.suspicious);
    }
    return out;
  }

  async lastPoint(id) {
    if (!this.history) return null;
    const list = await this.history.points(id).catch(() => []);
    return list[list.length - 1] || null;
  }

  // Every mod a profile has that no platform knows, with what its code shows
  // (the "Seguridad" tab): [{ file, name, sha1, risk, signs }]; one that
  // couldn't be read has unread: true, it isn't left out as if all were well
  async unknownFiles(id) {
    const { items } = await this.content.list(id, 'mods');
    const found = await this.adopt(id, items).catch(() => new Map());
    const out = [];
    for (const it of items) {
      if (it.isDir || it.meta || found.has(it.baseName) || !/\.jar$/i.test(it.baseName)) continue;
      const sha1 = await this.sha1(it.path);
      if (!sha1) {
        out.push({ file: it.fileName, name: it.name || it.baseName, sha1: '', enabled: it.enabled, risk: 'none', signs: [], unread: true });
        continue;
      }
      const info = this.cache ? await this.cache.get(it.path, sha1).catch(() => null) : null;
      out.push({ file: it.fileName, name: it.name || it.baseName, sha1, enabled: it.enabled, risk: info ? info.risk : 'none', signs: info ? info.signs : [] });
    }
    return out;
  }
}

module.exports = { Security };
