// Before a game starts: are its mods still what was installed?
// A mod is known when its own bytes are a file of Modrinth or CurseForge, or
// one Havi Hub downloaded from them (knownfiles.js). Its metadata (.pw.toml)
// doesn't count: a mod or a pack can write it. Of the ones that aren't known:
//   - changed: this profile's file of that name was known the last time. It is
//     how fractureiser spread, writing itself into every jar it found.
//   - mismatch: its metadata says Modrinth or CurseForge, but is of another file.
//   - changed since the last game: a mod without metadata that isn't the file
//     the last game had (history.js). The person may have replaced it.
//   - suspicious: its code has strong signs of malware (jarinfo.js).
//   - session: its code takes the Minecraft session and uses the network. Only
//     when the platforms could be asked: many well-known mods do it.
// "Jugar igual": not asked again for that very file in that profile.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { hashFile, curseFingerprint } = require('./util/hash');
const { KnownFiles } = require('./knownfiles');
const { FileSums } = require('./filesums');
const gamefs = require('./util/gamefs');

// what a loader takes for a mod (turned off: .jar.disabled)
const MOD_FILE = /\.(jar|zip|litemod)$/i;
const HASHES = new Set(['sha1', 'sha256', 'sha512', 'md5']);
const WARNINGS = ['changed', 'mismatch', 'since', 'suspicious', 'session'];

// what the platforms can say something new about
const toAsk = (list) => list.filter((x) => !x.known || (!x.it.meta && !x.it.apart));

class Security {
  // content: prism/content.js; history: history.js; adopt(id, items) → the
  // files found on the platforms now, with or without metadata: file name →
  // { sha1 }, with `answered` when they could be asked (platforms/adopt.js);
  // dir: where what was let through is kept; cache: a jarinfo.JarInfoCache;
  // known: knownfiles.js; sums: filesums.js
  constructor({ content, history, adopt, dir, cache, known, sums }) {
    this.content = content;
    this.history = history;
    this.adopt = adopt || (async () => new Map());
    this.dir = dir;
    this.cache = cache;
    this.known = known || new KnownFiles();
    this.sums = sums || new FileSums();
    this.turns = new Map(); // profile → which look at its mods is the last one
    this.asking = Promise.resolve(); // what was asked without waiting (the tests do)
  }

  // a file's sha1, again only when it changed
  sha1(file) {
    return this.sums.get(file);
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
    this.newTurn(id);
    await this.known.forgetProfile(id);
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

  // Mods the list of the profile doesn't show and some loader still loads:
  // names starting with a dot, and one folder down (old Forge's mods/1.12.2)
  async apart(folder) {
    if (!folder) return [];
    const root = path.dirname(folder);
    const out = [];
    const add = (dir, name) => out.push({ fileName: name, baseName: name, name, path: path.join(dir, path.basename(name)), isDir: false, enabled: true, meta: null, apart: true });
    for (const e of await gamefs.readdir(root, folder)) {
      if (!e.isDirectory()) {
        if (e.name.startsWith('.') && MOD_FILE.test(e.name)) add(folder, e.name);
      } else if (!e.name.startsWith('.')) {
        const dir = path.join(folder, e.name);
        for (const x of await gamefs.readdir(root, dir)) if (!x.isDirectory() && MOD_FILE.test(x.name)) add(dir, `${e.name}/${x.name}`);
      }
    }
    return out;
  }

  // The profile's mods, each with its sha1 and whether it is known, by what
  // is kept here
  async local(id) {
    const { items, folder } = await this.content.list(id, 'mods');
    const jars = [...items.filter((i) => !i.isDir && MOD_FILE.test(i.baseName)), ...(await this.apart(folder))];
    return Promise.all(
      jars.map(async (it) => {
        const sha1 = await this.sha1(it.path);
        return { it, sha1, known: Boolean(sha1 && (await this.known.get(sha1))) };
      }),
    );
  }

  // The ones that aren't known are asked to the platforms, by their hash (and
  // the known ones without metadata, to give them theirs). Whether they could
  // all be asked
  async ask(id, list) {
    const ask = toAsk(list).map((x) => ({ ...x.it, sha1: x.sha1 }));
    if (!ask.length) return true;
    const found = await this.adopt(id, ask).catch(() => new Map());
    for (const x of list) {
      const f = found.get(x.it.baseName);
      if (!x.known && x.sha1) x.known = Boolean((f && f.sha1 === x.sha1) || (await this.known.get(x.sha1)));
    }
    return found.answered === true;
  }

  // whether its metadata is of this very file (null: it has none to compare)
  async metaFits(it, sha1) {
    if (!it.meta || !it.meta.hash) return null;
    const fmt = String(it.meta.hashFormat || 'sha1').toLowerCase();
    const now = fmt === 'sha1' ? sha1 : await this.hashIn(it.path, fmt).catch(() => null);
    return now === null || now === undefined ? null : String(now).toLowerCase() === String(it.meta.hash).toLowerCase();
  }

  // What the profile's mods are now: { changed, mismatch, since, suspicious,
  // session, unknown, checked, answered } (each: { file, name, sha1, signs?, risk? };
  // answered: Modrinth and CurseForge could be asked about the unknown ones).
  // Their answer can only take a warning away (and "session" needs it): with
  // none to give, the game doesn't wait for it
  async check(id, { lookup = true } = {}) {
    const turn = this.newTurn(id);
    const list = await this.local(id);
    let out = await this.judge(id, list);
    out.answered = lookup && !toAsk(list).length;
    if (lookup && !out.answered) {
      if (WARNINGS.some((k) => out[k].length)) {
        const answered = await this.ask(id, list);
        out = await this.judge(id, list);
        out.answered = answered;
      } else this.askLater(id, list, turn);
    }
    if (!out.answered) out.session = [];
    await this.keep(id, list);
    return out;
  }

  // Asked while the game starts: what is found is known from now on. Not noted
  // in the profile if it was looked at again, or deleted, meanwhile
  askLater(id, list, turn) {
    const asked = list.map((x) => ({ ...x }));
    this.asking = this.ask(id, asked)
      .then(() => this.turns.get(id) === turn && this.keep(id, asked))
      .catch((e) => console.error('mods looked up', e.message));
  }

  newTurn(id) {
    const turn = (this.turns.get(id) || 0) + 1;
    this.turns.set(id, turn);
    return turn;
  }

  // what this profile's files are, for the next time
  async keep(id, list) {
    const now = {};
    for (const { it, sha1, known } of list) {
      const had = await this.known.had(id, it.baseName);
      if (known || had) now[it.baseName] = known ? sha1 : had;
    }
    await this.known.setProfile(id, now);
    await this.known.save();
  }

  // what there is to warn about, by what is known of each
  async judge(id, list) {
    const ok = new Set((await this.accepted())[id] || []);
    const last = await this.lastPoint(id);
    const out = { changed: [], mismatch: [], since: [], suspicious: [], session: [], unknown: 0, checked: 0 };
    for (const { it, sha1, known } of list) {
      const had = await this.known.had(id, it.baseName);
      if (!it.enabled) continue;
      if (!sha1) {
        // (one the game can't load either isn't said here: the list does)
        if (!it.problem && !it.apart) out.suspicious.push({ file: it.fileName, name: it.name || it.baseName, sha1: '', risk: 'high', signs: ['unreadable'] });
        continue;
      }
      out.checked++;
      if (known || (had && had === sha1)) continue;
      out.unknown++;
      const entry = { file: it.fileName, name: it.name || it.baseName, sha1 };
      if (!ok.has(sha1)) {
        // the same name as in the last game, another file
        const before = last && last.files[`mods/${it.fileName}`];
        // (one without metadata: the person replaced it, prism/content.js forgetOther)
        if (it.meta && had) out.changed.push({ ...entry, source: it.meta.provider || '' });
        else if ((await this.metaFits(it, sha1)) === false) out.mismatch.push({ ...entry, source: it.meta.provider || '' });
        else if (had || (before && before[0] !== sha1)) out.since.push(entry);
      }
      if (this.cache) {
        const info = await this.cache.get(it.path, sha1).catch(() => null);
        if (info && info.risk === 'high' && !ok.has(sha1)) out.suspicious.push({ ...entry, risk: info.risk, signs: info.signs });
        else if (info && (info.signs || []).includes('session') && !ok.has(sha1)) out.session.push(entry);
      }
    }
    return out;
  }

  async lastPoint(id) {
    if (!this.history) return null;
    const list = await this.history.points(id).catch(() => []);
    return list[list.length - 1] || null;
  }

  // Every mod a profile has that no platform knows, with what its code shows
  // (the "Seguridad" tab): [{ file, name, sha1, risk, signs, claims }]; one
  // that couldn't be read has unread: true, it isn't left out as if all were
  // well; claims: the platform its metadata says it is from
  async unknownFiles(id) {
    const out = [];
    const list = await this.local(id);
    await this.ask(id, list);
    for (const { it, sha1, known } of list) {
      if (known) continue;
      const claims = (it.meta && it.meta.provider) || '';
      if (!sha1) {
        out.push({ file: it.fileName, name: it.name || it.baseName, sha1: '', claims, enabled: it.enabled, risk: 'none', signs: [], unread: true });
        continue;
      }
      const info = this.cache ? await this.cache.get(it.path, sha1).catch(() => null) : null;
      out.push({ file: it.fileName, name: it.name || it.baseName, sha1, claims, enabled: it.enabled, risk: info ? info.risk : 'none', signs: info ? info.signs : [] });
    }
    return out;
  }
}

module.exports = { Security };
