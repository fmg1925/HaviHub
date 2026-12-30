// Havi Hub's notes about mods (../shared/mod-notes.json) and about servers
// (../shared/server-notes.json): the copy inside the app, or a newer one from
// Havi Hub's GitHub, fetched at most once a day and kept in the cache. What comes from the internet is checked like the rest
// (shared/modnotes.js: only known kinds, plain text, https links) and only
// shows text: it never changes what a game may do.
const fsp = require('fs/promises');
const path = require('path');
const http = require('./util/http');
const { cleanNotes } = require('../shared/modnotes');
const { cleanServerNotes } = require('../shared/servernotes');
const bundled = require('../shared/mod-notes.json');
const bundledServers = require('../shared/server-notes.json');

const RAW = 'https://raw.githubusercontent.com/havihub/HaviHub/main/src/shared';
const REMOTE = `${RAW}/mod-notes.json`;
const SERVERS_REMOTE = `${RAW}/server-notes.json`;
const DAY = 24 * 3600 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;

class NotesList {
  // cacheDir: where the downloaded copy is kept (as name); fetchRemote: false
  // to use only the app's own; clean: the list's check (null: not a list)
  // onChange: a newer list came, after get() gave the one before
  constructor({ cacheDir, name, url, own, clean, fetchRemote = true, now = () => Date.now(), onChange = () => {} }) {
    this.onChange = onChange;
    this.file = cacheDir ? path.join(cacheDir, name) : '';
    this.url = url;
    this.clean = clean;
    this.fetchRemote = fetchRemote;
    this.now = now;
    this.list = own;
    this.loaded = null;
    this.refreshing = null;
  }

  // the newer of two lists (the app's own wins a tie: it is the one checked)
  pick(other) {
    if (other && other.version > this.list.version) this.list = other;
  }

  async load() {
    if (!this.loaded) {
      this.loaded = (async () => {
        if (!this.file) return null;
        const raw = await fsp.readFile(this.file, 'utf8').catch(() => '');
        let saved = null;
        try {
          saved = raw ? JSON.parse(raw) : null;
        } catch {
          saved = null;
        }
        if (saved) this.pick(this.clean(saved.data));
        return saved;
      })();
    }
    return this.loaded;
  }

  // the list to show now; a newer one is fetched in the background, at most once a day
  async get() {
    const saved = await this.load();
    const at = saved && Number(saved.at);
    if (this.fetchRemote && !(at && this.now() - at < DAY)) this.refresh(saved).catch(() => {});
    return this.list;
  }

  async refresh(saved) {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const before = this.list;
      try {
        const headers = saved && saved.etag ? { 'If-None-Match': saved.etag } : {};
        const res = await http.request(this.url, { headers, timeout: 15000, retries: 1 });
        let data = saved ? saved.data : null;
        let etag = saved ? saved.etag : '';
        if (res.status === 200) {
          const len = Number(res.headers.get('content-length')) || 0;
          if (len > MAX_BYTES) throw new Error('too big');
          const buf = await http.readBody(res, { max: MAX_BYTES, idle: 15000, url: this.url });
          const parsed = JSON.parse(buf.toString('utf8'));
          const list = this.clean(parsed);
          if (!list) throw new Error('not a list of notes');
          data = parsed;
          etag = res.headers.get('etag') || '';
          this.pick(list);
        } else if (res.status !== 304) {
          // (not there yet, or GitHub down: tried again tomorrow)
          await res.body?.cancel?.().catch?.(() => {});
        }
        if (this.file) {
          await fsp.mkdir(path.dirname(this.file), { recursive: true });
          const tmp = `${this.file}.${process.pid}.tmp`;
          await fsp.writeFile(tmp, JSON.stringify({ at: this.now(), etag, data }));
          await fsp.rename(tmp, this.file);
        }
        this.loaded = Promise.resolve({ at: this.now(), etag, data });
      } finally {
        this.refreshing = null;
        if (this.list !== before) this.onChange();
      }
    })();
    return this.refreshing;
  }
}

class ModNotes extends NotesList {
  constructor({ cacheDir, url = REMOTE, fetchRemote, now, onChange } = {}) {
    super({ cacheDir, name: 'mod-notes.json', url, fetchRemote, now, onChange, clean: cleanNotes, own: cleanNotes(bundled) || { version: 0, updated: '', mods: [] } });
  }
}

class ServerNotes extends NotesList {
  constructor({ cacheDir, url = SERVERS_REMOTE, fetchRemote, now, onChange } = {}) {
    super({ cacheDir, name: 'server-notes.json', url, fetchRemote, now, onChange, clean: cleanServerNotes, own: cleanServerNotes(bundledServers) || { version: 0, updated: '', servers: [] } });
  }
}

module.exports = { ModNotes, ServerNotes, REMOTE, SERVERS_REMOTE };
