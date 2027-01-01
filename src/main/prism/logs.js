// Game logs (logs/*.log, *.log.gz, crash-reports, Java's hs_err_pid reports)
// with live tail of latest.log. The game folder is the game's: everything
// here is read through util/gamefs.js (no link is followed), since what is
// read can be shown, zipped or uploaded to mclo.gs. The game's console
// (rel CONSOLE) lives in Havi Hub's own folder (see gameconsole.js).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { listDir, statSafe, isInside, isCrashDump } = require('../util/fsx');
const { toTrash } = require('../util/trash');
const gamefs = require('../util/gamefs');
const { gameDirOf } = require('./instances');
const zip = require('../util/zip');
const http = require('../util/http');
const { fileUrl } = require('../urls');
const { UserError } = require('../../shared/usertext');

const MAX_BYTES = 6 * 1024 * 1024;
const gunzip = promisify(zlib.gunzip);
const gzip = promisify(zlib.gzip);

const { CONSOLE_FILE, headOf } = require('./gameconsole');
const CONSOLE = `logs/${CONSOLE_FILE}`;

const UPLOAD_MAX = 10 * 1024 * 1024; // mclo.gs takes no more
const ZIP_MAX = 32 * 1024 * 1024; // of each log in logs.zip: its end

// A log as it goes in logs.zip: covered by redact (diagnostics.js), and packed
// again if it was. null: what isn't text, or can't be unpacked, can't be covered
async function coveredLog(game, file, redact) {
  const packed = /\.gz$/i.test(file);
  let buf = await gamefs.readFile(game, file, { max: ZIP_MAX + 1, tail: !packed });
  if (buf && packed) buf = await gunzip(buf, { maxOutputLength: 8 * ZIP_MAX }).catch(() => null);
  if (!buf) return null;
  // (a power cut can leave zeros in a log)
  if (!/\.(log|txt)(\.gz)?$/i.test(file) && buf.subarray(0, 8192).includes(0)) return null;
  let note = '';
  if (buf.length > ZIP_MAX) {
    const size = packed ? buf.length : ((await gamefs.stat(game, file)) || {}).size || buf.length;
    note = `(…only the last ${ZIP_MAX / 1048576} MB of ${Math.round(size / 1048576)} MB)\n`;
    buf = buf.subarray(buf.length - ZIP_MAX);
    // (half a line could have half a token, that nothing would know)
    buf = buf.subarray(buf.indexOf(10) + 1);
  }
  const out = Buffer.from(note + redact(buf.toString('utf8')), 'utf8');
  return packed ? gzip(out) : out;
}

class Logs {
  // consoleFile(id): the game's console of a profile (gameconsole.js)
  constructor(instances, emit, consoleFile = null) {
    this.instances = instances;
    this.emit = emit;
    this.consoleFile = consoleFile;
    this.watchers = new Map(); // id -> { watcher, offset, file }
    this.turns = new Map(); // id -> the watch that counts
  }

  async list(id) {
    const game = gameDirOf(await this.instances.locate(id));
    const out = [];
    for (const [dir, kind] of [
      ['logs', 'log'],
      ['crash-reports', 'crash'],
    ]) {
      for (const ent of await gamefs.readdir(game, path.join(game, dir))) {
        if (!ent.isFile() || !/\.(log|log\.gz|txt)$/i.test(ent.name)) continue;
        if (ent.name === CONSOLE_FILE) continue; // an old console (now in the Console tab)
        const full = path.join(game, dir, ent.name);
        const st = await gamefs.stat(game, full);
        out.push({ name: ent.name, path: full, kind, size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0, rel: `${dir}/${ent.name}` });
      }
    }
    // Java's own report when the game itself crashes (in the game folder)
    for (const ent of await gamefs.readdir(game, game)) {
      if (!ent.isFile() || !/^hs_err_pid\d+\.log$/i.test(ent.name)) continue;
      const full = path.join(game, ent.name);
      const st = await gamefs.stat(game, full);
      out.push({ name: ent.name, path: full, kind: 'crash', size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0, rel: ent.name });
    }
    out.sort((a, b) => {
      if (a.name === 'latest.log') return -1;
      if (b.name === 'latest.log') return 1;
      return b.mtime - a.mtime;
    });
    return out;
  }

  async read(id, rel) {
    if (rel === CONSOLE && this.consoleFile) return this.readConsole(id);
    const game = gameDirOf(await this.instances.locate(id));
    const file = path.resolve(game, rel || 'logs/latest.log');
    if (!isInside(file, game) || file === path.resolve(game)) throw new UserError('Ese archivo está fuera del perfil');
    const st = await gamefs.stat(game, file);
    if (!st) return { text: '', truncated: false, size: 0, path: file };
    let buf;
    if (file.endsWith('.gz')) {
      // at most 6 MB packed (a log packs about ten to one)
      const packed = await gamefs.readFile(game, file, { max: MAX_BYTES });
      buf = packed ? zlib.gunzipSync(packed, { maxOutputLength: 8 * MAX_BYTES }) : Buffer.alloc(0);
    } else {
      buf = (await gamefs.readFile(game, file, { max: MAX_BYTES, tail: true })) || Buffer.alloc(0);
    }
    const truncated = buf.length > MAX_BYTES || st.size > MAX_BYTES;
    if (buf.length > MAX_BYTES) buf = buf.subarray(buf.length - MAX_BYTES);
    return { text: buf.toString('utf8'), truncated, size: st.size, path: file };
  }

  // the game's console: Havi Hub's own file
  async readConsole(id) {
    const file = await this.consoleFile(id);
    const st = await statSafe(file);
    if (!st || !st.isFile()) return { text: '', truncated: false, size: 0, path: file };
    const fh = await fsp.open(file, 'r');
    const len = Math.min(st.size, MAX_BYTES);
    const buf = Buffer.alloc(len);
    try {
      await fh.read(buf, 0, len, st.size - len);
    } finally {
      await fh.close();
    }
    return { text: buf.toString('utf8'), truncated: st.size > MAX_BYTES, size: st.size, path: file };
  }

  // Live tail of latest.log (or of the game's console, rel
  // 'logs/havihub-console.log') while the game is running
  async watch(id, rel) {
    this.unwatch(id);
    // (another watch, or unwatch, while this one opens the file: it's not to go on)
    const turn = Symbol(id);
    this.turns.set(id, turn);
    const current = () => this.turns.get(id) === turn;
    const game = gameDirOf(await this.instances.locate(id));
    const own = rel === CONSOLE && this.consoleFile;
    const file = own ? await this.consoleFile(id) : path.join(game, 'logs', 'latest.log');
    rel = own ? CONSOLE : 'logs/latest.log';
    // the game's log, through gamefs; the console is Havi Hub's
    const root = own ? null : game;
    const statOf = (f) => (root ? gamefs.stat(root, f) : statSafe(f));
    const st = await statOf(file);
    const state = { offset: st ? st.size : 0, file, timer: null, head: st ? await headOf(file, root) : '' };
    let busy = false;
    const look = async () => {
      const s = await statOf(file);
      if (!s || !current()) return;
      // a file made anew (a new start of the game) can be longer than the old one: its first bytes tell
      const head = await headOf(file, root);
      const renewed = state.head && head && head.slice(0, state.head.length) !== state.head.slice(0, head.length);
      if (!state.head || state.head.length < 64) state.head = head;
      if (renewed) state.head = head;
      if (s.size < state.offset || renewed) {
        state.offset = 0;
        this.emit('logs:reset', { id, rel });
      }
      if (s.size > state.offset) {
        const len = Math.min(s.size - state.offset, MAX_BYTES);
        let fh;
        if (root) {
          const o = await gamefs.openRead(root, file);
          if (!o) return;
          fh = o.fh;
        } else fh = await fsp.open(file, 'r');
        const buf = Buffer.alloc(len);
        try {
          await fh.read(buf, 0, len, s.size - len);
        } finally {
          await fh.close();
        }
        if (!current()) return;
        state.offset = s.size;
        this.emit('logs:append', { id, rel, text: buf.toString('utf8') });
      }
    };
    const poll = async () => {
      if (busy) return;
      busy = true;
      await look().catch(() => {});
      busy = false;
    };
    if (!current()) return;
    state.timer = setInterval(poll, 1000);
    this.watchers.set(id, state);
  }

  unwatch(id) {
    this.turns.delete(id);
    const w = this.watchers.get(id);
    if (w) clearInterval(w.timer);
    this.watchers.delete(id);
  }

  // redact: what covers their text (diagnostics.js redactorFor): the ZIP is
  // made to be sent to someone
  async createZip(id, redact) {
    const root = await this.instances.locate(id);
    const game = gameDirOf(root);
    const items = [];
    for (const dir of ['logs', 'crash-reports']) {
      for (const it of await zip.collectFiles(path.join(game, dir), `${dir}/`, () => false, game)) {
        if (isCrashDump(path.basename(it.abs))) continue;
        const buffer = await coveredLog(game, it.abs, redact);
        if (buffer) items.push({ name: it.name, buffer });
      }
    }
    const dest = path.join(root, 'logs.zip');
    await zip.writeZip(dest, items);
    return dest;
  }

  // Upload to mclo.gs (the default paste service in Prism Launcher)
  async upload(text) {
    const body = new URLSearchParams({ content: text.slice(-UPLOAD_MAX) });
    const res = await http.request('https://api.mclo.gs/1/log', {
      method: 'POST',
      body: body.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    const j = await res.json();
    if (!j.success) throw j.error ? new Error(j.error) : new UserError('No se pudo subir el log');
    return j.url;
  }
}

const { pngSize, thumbUrl } = require('../thumbs');

class Screenshots {
  constructor(instances) {
    this.instances = instances;
  }

  async dir(id) {
    return path.join(gameDirOf(await this.instances.locate(id)), 'screenshots');
  }

  async list(id) {
    const dir = await this.dir(id);
    const out = [];
    for (const ent of await listDir(dir)) {
      if (!ent.isFile() || !/\.(png|jpe?g)$/i.test(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const st = await statSafe(full);
      const dim = /\.png$/i.test(ent.name) ? await pngSize(full) : null;
      out.push({ name: ent.name, path: full, url: fileUrl(full, st ? st.mtimeMs : 0), thumb: thumbUrl(full, st ? st.mtimeMs : 0), mtime: st ? st.mtimeMs : 0, size: st ? st.size : 0, width: dim ? dim.w : 0, height: dim ? dim.h : 0 });
    }
    out.sort((a, b) => b.mtime - a.mtime);
    return out;
  }

  // Every screenshot of every instance, newest first
  async listAll() {
    const { instances: insts } = await this.instances.list();
    const out = [];
    await Promise.all(
      insts.map(async (inst) => {
        if (inst.broken || !inst.root) return;
        const dir = path.join(inst.gameDir || gameDirOf(inst.root), 'screenshots');
        for (const ent of await listDir(dir)) {
          if (!ent.isFile() || !/\.(png|jpe?g)$/i.test(ent.name)) continue;
          const full = path.join(dir, ent.name);
          const st = await statSafe(full);
          if (!st) continue;
          const dim = /\.png$/i.test(ent.name) ? await pngSize(full) : null;
          out.push({
            key: `${inst.id}/${ent.name}`,
            instanceId: inst.id,
            name: ent.name,
            path: full,
            url: fileUrl(full, st.mtimeMs),
            thumb: thumbUrl(full, st.mtimeMs),
            mtime: st.mtimeMs,
            size: st.size,
            width: dim ? dim.w : 0,
            height: dim ? dim.h : 0,
          });
        }
      }),
    );
    out.sort((a, b) => b.mtime - a.mtime || (a.key < b.key ? -1 : 1));
    return out;
  }

  // forever: without the trash (util/trash.js). path: where the one the person
  // sees is (as list gave it): never another profile's with the same name
  async remove(id, name, trashFn, { path: seen, ...opts } = {}) {
    const dir = await this.dir(id);
    const real = path.join(dir, path.basename(name));
    if (seen && seen !== real) throw new UserError('La lista de capturas cambió. Prueba otra vez.');
    // (never through a folder that a mod changed for a link to the person's own pictures)
    await gamefs.holding(path.dirname(dir), dir, {}, (h) => toTrash(path.join(h.path, path.basename(name)), trashFn, { ...opts, real }));
  }
}

module.exports = { Logs, Screenshots, UPLOAD_MAX, fs };
