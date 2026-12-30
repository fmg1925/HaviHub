// Havi Hub's own updates. The version everyone gets is the release marked as
// latest in Havi Hub's repository (release.yml publishes it, with a
// SHA256SUMS.txt); a version that is only merged into main is not offered.
//
// When there is a newer one, a window asks (renderer/dialogs/UpdateDialog.jsx):
// nothing is downloaded nor installed until the person says yes. "Ahora no":
// it is asked again some days later, and it stays in Ajustes → Launcher.
//
// Then the new file is downloaded, checked against its SHA-256 and, once no
// game is open, put in the place of this copy as each kind needs
// (updateways.js). An AppImage is started once before, to see that it works on
// this computer. Whatever fails before that step leaves the version there was.
// While a game is open nothing is looked for, tried or put in place (a download
// already going on ends). A copy that can't replace itself (the .zip, a file
// where this person can't write) is only told about: it is updated by hand.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const { spawn } = require('node:child_process');
const http = require('./util/http');
const { cancelledError } = require('./util/cancel');
const { readJson, writeJson } = require('./util/fsx');
const { hashFile } = require('./util/hash');
const { compareVersions } = require('./engine');
const { UserError } = require('../shared/usertext');
const ways = require('./updateways');

const REPO_URL = 'https://github.com/havihub/HaviHub';
const LATEST_PAGE = `${REPO_URL}/releases/latest`;
const SUMS = 'SHA256SUMS.txt';
// A release's tag, as release.yml writes it: v1.7.132
const RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/;
const RECHECK_MS = 6 * 3600 * 1000;
const TRY_MS = 60 * 1000;
const GAME_POLL_MS = 30 * 1000;
// "Ahora no": how long until that same version is offered again
const LATER_MS = 3 * 24 * 3600 * 1000;
// Given to the new file: it says its version and quits (main.js)
const TRY_ARG = '--havihub-version';
// (where "Instalar para todos" puts it, prism/shortcuts.js)
const SYSTEM_APPIMAGE = '/opt/havihub/HaviHub.AppImage';
const versionLine = (v) => `havihub ${v}`;

const releaseFile = (version, name) => `${REPO_URL}/releases/download/v${version}/${name}`;

// The new file until it takes the AppImage's place. The name says whose it is:
// another copy of Havi Hub may be updating the same file (a shared folder).
const PART = /^\.havihub-update-\d+\.\d+\.\d+-(\d+)-[0-9a-f]+\.(?:AppImage|exe|deb)(\.(\d+\.)?part)?$/;
const partName = (version, ext = 'AppImage') => `.havihub-update-${version}-${process.pid}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
const PART_MAX_AGE = 24 * 3600 * 1000;
const running = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return e.code === 'EPERM'; // (someone else's)
  }
};

// The AppImage this program runs from, '' when it isn't one. A program opened
// from some other AppImage inherits that one's variables, and its file is not
// Havi Hub's to replace: APPDIR (the mount) has to hold this very program.
function ownAppImage({ APPIMAGE = '', APPDIR = '' } = process.env, execPath = process.execPath) {
  if (!APPIMAGE || !APPDIR) return '';
  try {
    APPDIR = fs.realpathSync(APPDIR); // (the temporary folder may be a link)
  } catch {
    /* as it is */
  }
  return execPath.startsWith(APPDIR.replace(/\/*$/, '/')) ? APPIMAGE : '';
}

// The SHA-256 of a file in what `sha256sum` writes, '' when it isn't there
function sumOf(text, name) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line.trim());
    if (m && m[2] === name) return m[1].toLowerCase();
  }
  return '';
}

// Short errors for Ajustes → Launcher, with no addresses in them
function updateError(e) {
  const status = Number(e && (e.status || (/^HTTP_(\d+)$/.exec(e.code || '') || [])[1]));
  if (status === 403 || status === 429) return new UserError('GitHub recibió muchas consultas. Se intentará de nuevo más tarde.');
  if (status) return new UserError('GitHub no respondió bien. Prueba en unos minutos.');
  const code = e && e.code;
  if (['NETWORK', 'CUT', 'STALLED'].includes(code)) return new UserError('No hay conexión con GitHub. Revisa tu conexión a internet.');
  if (code === 'HASH_MISMATCH') return new UserError('La descarga de Havi Hub llegó dañada (su SHA-256 no coincide). Se descartó, y sigues con la versión que tenías.');
  if (code === 'ENOSPC' || code === 'EDQUOT') return new UserError('No hay espacio en el disco para descargar la versión nueva de Havi Hub.');
  if (e instanceof UserError) return e;
  return new UserError('No se pudo actualizar Havi Hub. Sigues con la versión que tenías.');
}

// Starts the new file with TRY_ARG. 'ok' when it says it is that version;
// 'ended' when it was ended from outside (Havi Hub closing, the computer
// shutting down) or there was no room for it, which says nothing of it; 'bad' for anything else.
function tryStart(file, version, { env, args = [], timeout = TRY_MS, signal } = {}) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) return resolve('ended');
    let out = '';
    let child;
    try {
      // (a group of its own: what it starts goes with it)
      child = spawn(file, [TRY_ARG, ...args], { env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return resolve('bad');
    }
    let timer = null;
    let late = null;
    const end = (how) => {
      clearTimeout(timer);
      clearTimeout(late);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (child.stdout) child.stdout.destroy(); // (something it left behind may still hold it)
      resolve(how);
    };
    const kill = (how) => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
      end(how);
    };
    const onAbort = () => kill('ended');
    timer = setTimeout(() => kill('bad'), timeout);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    // (a computer short of memory or files says nothing of the program)
    child.on('error', (e) => end(['EAGAIN', 'ENOMEM', 'EMFILE', 'ENFILE', 'ETXTBSY'].includes(e.code) ? 'ended' : 'bad'));
    if (!child.stdout) return; // (it could not start: 'error' comes)
    child.stdout.on('data', (d) => {
      if (out.length < 64 * 1024) out += d;
    });
    const over = (code, sig) => {
      if (['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGKILL'].includes(sig)) return end('ended');
      end(code === 0 && out.split(/\r?\n/).includes(versionLine(version)) ? 'ok' : 'bad');
    };
    child.on('close', over);
    child.on('exit', (code, sig) => {
      late = setTimeout(() => over(code, sig), 1000);
    });
  });
}

const cannotStart = (v) => new UserError('Havi Hub {v} no pudo abrirse en este equipo, así que no se instaló. Sigues con la versión que tenías.', { v });

class AppUpdater {
  // version: this copy's. channel: how it was installed (app/system.js
  // installChannel; 'unpacked': the .zip). file: the AppImage or the portable
  // .exe ('' when it is neither). dir: a folder for the installers.
  // autoUpdate(): the person's setting, whether it looks on its own.
  // gameOpen(): a game is starting or open. tryEnv(), tryArgs(): what the new
  // file is started with, to try it. way: updateways.js (tests: a stand-in)
  constructor({ version, channel, file = '', dir = '', way = ways, platform = process.platform, stateFile, autoUpdate, gameOpen, emit, tryEnv, tryArgs, arch = process.arch, settle = 3000 }) {
    this.settle = settle; // how long after a game (tests: less)
    this.version = version;
    this.channel = channel;
    this.own = file;
    this.dir = dir;
    this.way = way;
    this.platform = platform;
    this.arch = arch;
    this.stateFile = stateFile;
    this.autoUpdate = autoUpdate || (() => true);
    this.gameOpen = gameOpen || (() => false);
    this.emit = emit || (() => {});
    this.tryEnv = tryEnv || (() => process.env);
    this.tryArgs = tryArgs || (() => []);
    // failed: a version that did not start here (not downloaded again on its
    // own); ended: one that was ended from outside when it was tried, once;
    // locked: the file (fileMark) that could not be replaced; later: the
    // version the person said "Ahora no" to, and until when; setup: the
    // installer (or portable .exe) already downloaded and checked, for when
    // Havi Hub closes
    this.state = { lastCheck: 0, failed: '', ended: '', locked: '', later: null, setup: null };
    this.latest = '';
    this.published = null; // null: not asked yet; false: there is no release at all
    this.ready = ''; // already in its place (or its installer waiting), for the next start
    this.mode = 'none';
    this.working = null;
    this.downloading = '';
    this.progress = 0;
    this.error = null;
    this.waiting = null; // a look that waits for the game to close
    this.holding = ''; // the version downloaded that waits for it
    this.gameClosed = null;
    this.abort = null;
    this.stops = 0;
  }

  async load() {
    this.state = { ...this.state, ...(await readJson(this.stateFile, {})) };
    if (this.channel === 'source' || !this.channel) return this;
    this.mode = 'manual';
    if (this.arch !== 'x64') return this;
    if (this.channel === 'setup' || this.channel === 'deb') {
      if (!this.dir || (this.channel === 'deb' && !(await this.way.canInstallDeb()))) return this;
      this.mode = 'auto';
      await this.waitingSetup();
      await this.cleanup();
      return this;
    }
    if (!['appimage', 'portable'].includes(this.channel) || !this.own) return this;
    // the file itself, not a link to it: the link stays as it is
    this.file = await fsp.realpath(this.own).catch(() => '');
    this.mark = await this.fileMark();
    if (!this.mark || this.mark === this.state.locked || !(await this.writable())) return this;
    this.mode = 'auto';
    await this.waitingSetup();
    await this.cleanup();
    return this;
  }

  // an installer (or a portable .exe) that was left ready the last time, if it is still newer and whole
  async waitingSetup() {
    const w = this.state.setup;
    this.state.setup = null;
    if (!w || typeof w.file !== 'string' || path.dirname(w.file) !== path.resolve(this.folder()) || compareVersions(w.version, this.version) <= 0) return;
    if ((await hashFile(w.file, 'sha256').catch(() => '')) !== w.hash) return;
    this.state.setup = w;
    this.ready = w.version;
  }

  async save() {
    await writeJson(this.stateFile, this.state, 2).catch((e) => console.error('update state', e.message));
  }

  // tells this file from another one put there since (by hand, by a package manager)
  async fileMark() {
    const st = this.file ? await fsp.stat(this.file).catch(() => null) : null;
    return st && st.isFile() ? `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}` : '';
  }

  // not moved, deleted or replaced by hand while this copy was open
  async sameFile() {
    if (!this.file) return;
    if ((await this.fileMark()) !== this.mark) throw new UserError('El archivo de Havi Hub cambió de lugar o de versión mientras estaba abierto. Ciérralo y ábrelo de nuevo para actualizar.');
  }

  // where the new file is downloaded: next to the one it replaces
  folder() {
    return this.file ? path.dirname(this.file) : this.dir;
  }

  // The new file goes into its folder, and then over it. In a folder like /tmp
  // everyone writes, but only the owner of a file (or of the folder) replaces it.
  async writable() {
    const dir = path.dirname(this.file);
    try {
      await fsp.access(dir, fsp.constants.W_OK);
      const [d, f] = await Promise.all([fsp.stat(dir), fsp.stat(this.file)]);
      const me = process.getuid ? process.getuid() : 0;
      return !(d.mode & 0o1000) || me === 0 || f.uid === me || d.uid === me;
    } catch {
      return false;
    }
  }

  // what a copy that ended half way left
  async cleanup() {
    const dir = this.folder();
    const keep = this.state.setup && this.state.setup.file;
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      const m = PART.exec(name);
      const file = path.join(dir, name);
      if (!m || file === keep) continue;
      const st = await fsp.lstat(file).catch(() => null);
      if (st && (Number(m[1]) === process.pid || !running(Number(m[1])) || Date.now() - st.mtimeMs > PART_MAX_AGE)) await fsp.rm(file, { force: true }).catch(() => {});
    }
  }

  newer() {
    return Boolean(this.latest) && compareVersions(this.latest, this.ready || this.version) > 0;
  }

  status() {
    return {
      version: this.version,
      latest: this.latest,
      newer: this.newer(),
      published: this.published,
      ready: this.ready,
      mode: this.mode,
      channel: this.channel,
      // an AppImage or a portable .exe that can't be replaced where it is
      locked: this.mode === 'manual' && Boolean(this.file),
      forEveryone: this.file === SYSTEM_APPIMAGE,
      working: Boolean(this.working),
      downloading: this.downloading,
      holding: this.holding,
      progress: this.progress,
      lastCheck: this.state.lastCheck || 0,
      error: this.error ? this.error.i18n : null,
      gameOpen: Boolean(this.gameOpen()),
      page: LATEST_PAGE,
      news: this.latest ? `${REPO_URL}/releases/tag/v${this.latest}` : LATEST_PAGE,
    };
  }

  emitStatus() {
    this.emit('update:status', this.status());
  }

  // The newest version published, '' when there is none. github.com answers
  // "releases/latest" with an address that ends in its tag, or with the list
  // of releases when it is empty; unlike the API, it has no quota per hour.
  // (After a repository changes its name, first with its new address.)
  async latestVersion(signal) {
    let url = new URL(LATEST_PAGE);
    for (let hop = 0; hop < 4; hop++) {
      const res = await http.request(url.href, { timeout: 20000, retries: 1, redirect: 'manual', signal });
      const to = res.headers.get('location') || '';
      const next = res.status >= 300 && res.status < 400 && to ? new URL(to, url) : null;
      const m = next && next.origin === url.origin ? /^\/[^/]+\/[^/]+\/releases(?:\/(latest)|\/tag\/([^/]+))?\/?$/.exec(next.pathname) : null;
      if (!m) throw new http.HttpError(res.status, LATEST_PAGE);
      if (m[1]) {
        url = next;
        continue;
      }
      this.published = Boolean(m[2]);
      const tag = m[2] ? RELEASE_TAG.exec(m[2]) : null;
      return tag ? tag[1] : '';
    }
    throw new http.HttpError(310, LATEST_PAGE);
  }

  // Looks for a newer version, and tells of it. On its own (asked: false) it
  // does nothing while that is off, and waits for the game to close
  // (afterGame). install: the person said yes, so it is installed too.
  check({ asked = false, install = false } = {}) {
    if (this.mode === 'none') return Promise.resolve(this.status());
    if (!asked && !this.autoUpdate()) return Promise.resolve(this.status());
    if (this.working) {
      // One at a time. Once more after it when it was already being stopped,
      // or when it only looked and this one installs too; not when it is
      // stopped from here on.
      const again = this.abort.signal.aborted || (install && !this.installs);
      const { stops } = this;
      return this.working.then((st) => this.working || (again && this.stops === stops ? this.check({ asked, install }) : st));
    }
    clearTimeout(this.waiting);
    this.waiting = null;
    if (!asked && this.gameOpen()) {
      // (afterGame tells of most; not of the end of a series of measurements)
      this.waiting = setTimeout(() => this.check(), GAME_POLL_MS);
      if (this.waiting.unref) this.waiting.unref();
      return Promise.resolve(this.status());
    }
    this.abort = new AbortController();
    this.installs = install;
    this.working = this.run({ asked, install }).finally(() => {
      this.working = null;
      this.downloading = '';
      this.holding = '';
      this.progress = 0;
      this.emitStatus();
    });
    this.working = this.working.then(() => this.status());
    this.emitStatus();
    return this.working;
  }

  async run({ asked, install }) {
    try {
      this.latest = await this.latestVersion(this.abort.signal);
      this.state.lastCheck = Date.now();
      this.error = null;
      if (this.newer()) {
        if (this.mode === 'auto' && install) {
          await this.install(this.latest);
        } else if (!asked) this.offer(); // (asked: they are looking at it)
      }
    } catch (e) {
      if (!e || e.code !== 'CANCELLED') {
        console.error('update', (e && e.message) || e);
        this.error = updateError(e);
      }
    }
    await this.save();
  }

  // a game closed (events.js)
  afterGame() {
    if (this.gameClosed) this.gameClosed();
    if (this.waiting) this.check();
  }

  // automatic updates turned off, or Havi Hub closing: what was coming stops
  stop() {
    this.stops++;
    clearTimeout(this.waiting);
    this.waiting = null;
    if (this.abort) this.abort.abort();
    if (this.gameClosed) this.gameClosed();
  }

  // Waits while a game is open; throws once it is stopped
  async noGame(version, signal) {
    while (!signal.aborted && this.gameOpen()) {
      this.holding = version;
      this.emitStatus();
      let timer;
      await new Promise((r) => {
        this.gameClosed = r;
        timer = setTimeout(r, GAME_POLL_MS);
      });
      clearTimeout(timer);
      this.gameClosed = null;
      // (a moment more: the next game of a series, or the one just closed still saving)
      if (!signal.aborted && !this.gameOpen()) await new Promise((r) => setTimeout(r, this.settle));
    }
    if (signal.aborted) throw cancelledError();
    if (this.holding) {
      this.holding = '';
      this.emitStatus();
    }
  }

  // The window that asks, unless they said "Ahora no" to that one not long ago
  // (or it didn't work on this computer)
  offer() {
    const { later } = this.state;
    if (this.state.failed === this.latest || (later && later.version === this.latest && Date.now() < later.until && later.until - Date.now() <= LATER_MS)) return;
    this.emit('update:available', { version: this.latest });
  }

  // "Ahora no"
  async later(version = this.latest) {
    this.state.later = { version, until: Date.now() + LATER_MS };
    await this.save();
  }

  tell(version) {
    this.emit('update:ready', { version, gameOpen: Boolean(this.gameOpen()) });
  }

  // Before this copy closes for the new one: what starts it, null when it is
  // started as this one was
  async beforeRestart() {
    await this.sameFile(); // (or this copy would close and none open)
    const w = this.state.setup;
    if (!w) return null;
    if ((await hashFile(w.file, 'sha256').catch(() => '')) !== w.hash) {
      this.state.setup = null;
      this.ready = '';
      await this.save();
      this.emitStatus();
      throw new UserError('La descarga de Havi Hub llegó dañada (su SHA-256 no coincide). Se descartó, y sigues con la versión que tenías.');
    }
    if (this.channel === 'setup') return () => this.way.startSetup(w.file);
    const helper = await this.way.swapHelper(this.dir);
    return () => this.way.startSwap(helper, w.file, this.file);
  }

  async install(version) {
    const { signal } = this.abort;
    const name = ways.NAMES[this.channel](version);
    await this.sameFile(); // (before 120 MB are downloaded for nothing)
    this.downloading = version;
    this.emitStatus();
    const sums = (await http.getBuffer(releaseFile(version, SUMS), { max: 64 * 1024, timeout: 20000, retries: 1, signal })).toString('utf8');
    const hash = sumOf(sums, name);
    if (!hash) throw new UserError('Esa versión no trae cómo comprobar su descarga, así que no se instaló.');
    if (!this.file) await fsp.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = path.join(this.folder(), partName(version, ways.EXT[this.channel]));
    let shown = 0;
    let kept = false;
    try {
      await http.download(releaseFile(version, name), file, {
        hash,
        hashAlgo: 'sha256',
        signal,
        ownSlot: true,
        onProgress: (got, total) => {
          this.progress = total ? got / total : 0;
          if (Date.now() - shown < 250) return;
          shown = Date.now();
          this.emitStatus();
        },
      });
      await this.sameFile();
      await this.settleFile(file);
      await this.noGame(version, signal);
      // what is on the disk, not only what came through the network
      if ((await hashFile(file, 'sha256')) !== hash) throw Object.assign(new Error('changed on the disk'), { code: 'HASH_MISMATCH' });
      if (this.channel === 'setup' || this.channel === 'portable') {
        const before = this.state.setup;
        this.state.setup = { version, file, hash };
        kept = true;
        if (before) await fsp.rm(before.file, { force: true }).catch(() => {});
      } else if (this.channel === 'deb') await this.way.installDeb(file, hash);
      else {
        await this.tryIt(file, version, signal);
        await this.noGame(version, signal);
        await this.sameFile();
        await this.replace(file);
      }
    } finally {
      if (!kept) await fsp.rm(file, { force: true }).catch(() => {});
    }
    this.mark = await this.fileMark();
    this.ready = version;
    this.state.failed = '';
    this.state.ended = '';
    this.state.later = null;
    await this.save();
    this.tell(version);
  }

  // whole on the disk before it takes the old one's place, and for the same people
  async settleFile(file) {
    const was = this.channel === 'appimage' ? await fsp.stat(this.file) : null;
    const fh = await fsp.open(file, 'r+');
    try {
      if (was) {
        await fh.chown(was.uid, was.gid).catch(() => {}); // (who else may run it)
        await fh.chmod((was.mode & 0o777) | 0o100);
      }
      await fh.sync();
    } finally {
      await fh.close();
    }
  }

  async tryIt(file, version, signal) {
    const tried = await tryStart(file, version, { env: this.tryEnv(), args: this.tryArgs(), signal });
    if (signal.aborted) throw cancelledError();
    if (tried === 'bad') {
      this.state.failed = version;
      throw cannotStart(version);
    }
    if (tried === 'ended') {
      // it can happen to a good one; not twice in a row
      if (this.state.ended === version) this.state.failed = version;
      this.state.ended = version;
      throw cannotStart(version);
    }
  }

  async replace(file) {
    await fsp.rename(file, this.file).catch((e) => {
      // not allowed after all: by hand from here on, not another download for nothing
      if (['EPERM', 'EACCES', 'EROFS', 'EBUSY'].includes(e.code)) {
        this.mode = 'manual';
        this.state.locked = this.mark;
      }
      throw e;
    });
  }
}

module.exports = { AppUpdater, ownAppImage, tryStart, sumOf, versionLine, TRY_ARG, LATEST_PAGE, REPO_URL, RECHECK_MS, LATER_MS };
