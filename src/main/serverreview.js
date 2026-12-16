// The notes about servers the person wrote (Proponer un aviso, in the
// server lists), kept on this computer whether they were copied, proposed
// on GitHub or only saved: shown next to the server like Havi Hub's own,
// and exported for Havi Hub's list (shared/server-notes.json). The same as
// modreview.js does for the notes about mods. Nothing is sent by itself.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { cleanText } = require('../shared/limits');
const { cleanServerNotes, hostOf } = require('../shared/servernotes');

const VERSION = 1;
const MAX_SERVERS = 500;
const MAX_NOTES = 50;

class ServerReview {
  // file: <userData>/server-review.json
  constructor({ file, now = () => Date.now() }) {
    this.file = file;
    this.now = now;
    this.data = null;
    this.queue = Promise.resolve();
  }

  async load() {
    if (!this.data) {
      try {
        const d = JSON.parse(await fsp.readFile(this.file, 'utf8'));
        this.data = d && d.version === VERSION && d.servers && typeof d.servers === 'object' ? d : null;
      } catch {
        this.data = null;
      }
      if (!this.data) this.data = { version: VERSION, servers: {} };
    }
    return this.data;
  }

  async save() {
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.data));
    await fsp.rename(tmp, this.file);
  }

  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  // A note about a server ({ name, address, slug }: its address, or its
  // project in Modrinth's directory), checked as Havi Hub's list would.
  // Gives { key, id }, or null when it can't be one
  add(server, note) {
    return this.serial(async () => {
      const data = await this.load();
      const host = hostOf(server && server.address);
      const slug = cleanText(server && server.slug, 128).toLowerCase();
      const match = {};
      if (host) match.address = [host];
      if (slug) match.modrinth = [slug];
      const clean = cleanServerNotes({ servers: [{ name: server && server.name, match, notes: [note] }] });
      const s = clean && clean.servers[0];
      if (!s) return null;
      const key = s.match.address ? `address:${s.match.address[0]}` : `modrinth:${s.match.modrinth[0]}`;
      let entry = data.servers[key];
      if (!entry) {
        if (Object.keys(data.servers).length >= MAX_SERVERS) return null;
        entry = data.servers[key] = { key, name: s.name || host || slug, match: {}, notes: {} };
      }
      for (const k of Object.keys(s.match)) entry.match[k] = [...new Set([...(entry.match[k] || []), ...s.match[k]])].slice(0, 10);
      if (Object.keys(entry.notes).length >= MAX_NOTES) return null;
      const at = this.now();
      let id = `own:${at.toString(36)}`;
      for (let i = 2; entry.notes[id]; i++) id = `own:${at.toString(36)}-${i}`;
      entry.notes[id] = { id, ...s.notes[0], status: 'pending', first: at };
      await this.save();
      return { key, id };
    });
  }

  // copied (or proposed), or back to not sent
  setStatus(key, id, status) {
    return this.serial(async () => {
      const data = await this.load();
      const n = data.servers[key] && data.servers[key].notes[id];
      if (!n || !['pending', 'copied'].includes(status)) return false;
      n.status = status;
      await this.save();
      return true;
    });
  }

  remove(key, id) {
    return this.serial(async () => {
      const data = await this.load();
      const s = data.servers[key];
      if (!s || !s.notes[id]) return false;
      delete s.notes[id];
      if (!Object.keys(s.notes).length) delete data.servers[key];
      await this.save();
      return true;
    });
  }

  // the servers with notes, by name
  async list() {
    const data = await this.load();
    return Object.values(data.servers)
      .map((s) => ({ ...s, notes: Object.values(s.notes) }))
      .filter((s) => s.notes.length)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // a server's entry for Havi Hub's list
  async entry(key) {
    const data = await this.load();
    const s = data.servers[key];
    if (!s) return null;
    return { name: s.name, match: s.match, notes: Object.values(s.notes).map((n) => ({ kind: n.kind, severity: n.severity, text: n.text, ...(n.evidence ? { evidence: n.evidence } : {}) })) };
  }

  // every note, as Havi Hub's list (shared/server-notes.json)
  async exportList() {
    const data = await this.load();
    const servers = [];
    for (const s of Object.values(data.servers)) {
      const e = await this.entry(s.key);
      if (e && e.notes.length) servers.push(e);
    }
    return { version: 1, about: 'Havi Hub: avisos sobre servidores anotados en este equipo (sin enviar).', servers };
  }
}

module.exports = { ServerReview };
