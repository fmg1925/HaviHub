// Starting games through Havi Hub's private engine (an official Prism
// Launcher build, see engine.js):
//   engine --dir <data> --launch <id> [--server addr | --world folder] [--profile name] [--offline name]
// The engine shows no window of its own except a short progress dialog while
// it prepares the game files (styled with Havi Hub's colors).
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { killTree } = require('../engine');
const { quitIn } = require('../gamestate');
const { UserError, textOf } = require('../../shared/usertext');

class Launcher {
  constructor(ctxProvider, emit, { engine, prepare, gameDir, onEngineStart, ensureJava, beforeStart, lastCheck, whyFailed, closeHung, beforeEngine, engineIdle, gamePid, restoring, console: gameConsole } = {}) {
    // the process (Java) of a profile's open game, or 0 (hunggames.js)
    this.gamePid = gamePid || (async () => 0);
    // the accounts the engine reads, out of their encryption before it
    // starts, and back in once no engine is open (accountvault.js)
    this.beforeEngine = beforeEngine || (async () => {});
    this.engineIdle = engineIdle || (() => {});
    // the game's console (gameconsole.js): what the engine and the game say, for the Console tab
    this.console = gameConsole || null;
    this.ensureJava = ensureJava || (async () => null);
    // why a start that ended before the game ran failed, when Havi Hub can
    // tell (the engine says it only in its own console window, kept closed)
    this.whyFailed = whyFailed || (async () => null);
    // after prepare and ensureJava: Forge's install step, for a sandboxed game
    // (app/sandbox.js forgeBeforeLaunch)
    this.beforeStart = beforeStart || (async () => null);
    // right before the engine starts: throws when the profile can't start as it
    // is now (app/sandbox.js checkStart)
    this.lastCheck = lastCheck || (async () => {});
    this.gameDir = gameDir || (async () => null);
    this.onEngineStart = onEngineStart || (() => {});
    this.ctxProvider = ctxProvider;
    this.emit = emit;
    this.engine = engine;
    this.prepare = prepare || (async () => {});
    // a world of the profile is being replaced (prism/worldpoints.js)
    this.restoring = restoring || (() => false);
    this.closeHung = closeHung || (async () => []);
    this.running = new Map(); // instanceId -> { child, startedAt, stopped }
    this.starting = new Set();
    this.using = new Set(); // being started, with the engine already chosen
    this.unwanted = new Set(); // being started, and stopped meanwhile
  }

  // an engine is open, or about to be opened: its files can't be changed. (A
  // start that hasn't got its engine yet doesn't count: a new version that
  // was waiting for the games to close goes in right then.)
  engineInUse() {
    return this.engineOpen() || this.using.size > 0;
  }

  engineOpen() {
    return [...this.running.values()].some((r) => r.child && r.child.exitCode === null);
  }

  anyEngineRunning() {
    return this.engineOpen() || this.starting.size > 0;
  }

  // extraEnv: variables for this start's engine and game (a benchmark's agent,
  // app/bench.js); only Havi Hub's own code passes them, never the page
  async launch(id, { server, world, profile, offline, offlineName, extraEnv } = {}) {
    const ctx = this.ctxProvider();
    if (!ctx) throw Object.assign(new UserError('La carpeta de datos no está disponible.'), { code: 'NO_DATA' });
    if (this.running.has(id) || this.starting.has(id)) return { already: true };
    if (this.restoring(id)) throw new UserError('Espera a que el mundo vuelva a su punto');
    this.starting.add(id);
    this.emit('instance:running', { id, running: true, preparing: true });
    let exe;
    let java = null;
    this.unwanted.delete(id);
    // "Detener" while it is being prepared: it ends at the next step
    const wanted = () => {
      if (this.unwanted.has(id)) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    };
    const over = () => {
      this.starting.delete(id);
      this.using.delete(id);
      this.unwanted.delete(id);
    };
    const stopped = (e) => {
      over();
      this.emit('instance:running', { id, running: false });
      this.note(id, { server, world, offline, offlineName }, { kind: 'stopped' });
      throw e;
    };
    try {
      // (a game left open after quitting would take this start and not open it)
      await this.closeHung().catch(() => {});
      wanted();
      exe = await this.engine.ensure();
      this.using.add(id);
      wanted();
      // the engine's settings and the Java its Minecraft needs (8, 17, 21…,
      // downloaded if missing) at the same time
      [, java] = await Promise.all([this.prepare(exe, id), this.ensureJava(id)]);
      wanted();
    } catch (e) {
      if (e.code === 'CANCELLED' && this.unwanted.has(id)) return stopped(e);
      over();
      this.emit('instance:running', { id, running: false, error: textOf(e) });
      this.note(id, { server, world, offline, offlineName }, { kind: 'failed', error: String(e.message || e) });
      throw e;
    }
    // (a step that went wrong is said in the console; the game may start all the same)
    const forge = await this.beforeStart(id).catch((e) => ({ ok: false, output: String(e.message || e) }));
    // a Java the person chose that had to give way is said in the console
    await this.openConsole(id, { server, world, offline, offlineName, javaReplaced: java && java.replaced ? { ...java.replaced, now: java.major } : null, javaKept: java && java.kept ? java.kept : null, forge });
    const late = () => {
      this.closeConsole(id, { kind: 'stopped' });
      over();
      this.emit('instance:running', { id, running: false });
      throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    };
    if (this.unwanted.has(id)) late();
    try {
      await this.beforeEngine();
    } catch (e) {
      console.error('accounts for the engine', e.message);
      // Encrypted, and this computer can't open them now: the engine would ask to
      // sign in on its own and leave a new list. Havi Hub asks instead.
      if (e.code === 'SEALED' && !offline) {
        const err = Object.assign(new UserError('Inicia sesión con tu cuenta de Microsoft para jugar.'), { code: 'NO_ACCOUNT' });
        over();
        this.emit('instance:running', { id, running: false }); // (no error: the page asks to sign in, and starts it again)
        this.closeConsole(id, { kind: 'failed', error: err.message });
        throw err;
      }
    }
    try {
      await this.lastCheck(id);
    } catch (e) {
      over();
      this.emit('instance:running', { id, running: false, error: String(e.message || e) });
      this.closeConsole(id, { kind: 'failed', error: String(e.message || e) });
      // (the accounts go back in, unless another game needs them)
      if (!this.anyEngineRunning()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
      throw e;
    }
    // (the last moment to stop: from here on there is an engine. What was
    // opened for it is put away again.)
    if (this.unwanted.has(id)) {
      if (this.starting.size === 1 && !this.engineOpen()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
      late();
    }
    const args = ['--dir', ctx.dataDir, '--launch', id];
    if (server) args.push('--server', server);
    else if (world) args.push('--world', world);
    if (offline) args.push('--offline', offlineName || 'Player');
    else if (profile) args.push('--profile', profile);
    // detached: the game keeps running if Havi Hub is closed (on Windows a
    // non-detached child is killed together with its parent)
    const child = spawn(exe, args, {
      cwd: ctx.dataDir,
      ...(extraEnv ? { env: { ...process.env, ...extraEnv } } : {}),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    try {
      this.onEngineStart(exe);
    } catch {
      /* only cosmetic */
    }
    const startedAt = Date.now();
    const entry = { child, startedAt, stopped: false, preparing: true, adopted: false };
    over();
    this.running.set(id, entry);
    // "Starting…" until the game itself writes its log
    this.emit('instance:running', { id, running: true, preparing: true, startedAt });
    this.watchGameStart(id, entry);
    this.follow(id, entry);
    child.unref();
    return { pid: child.pid };
  }

  // A game left open by an earlier run of Havi Hub (it goes on when Havi Hub
  // closes): its own again, until it ends. pid: its Java
  async adopt(id, { pid, startedAt }) {
    if (this.running.has(id) || this.starting.has(id)) return false;
    const child = Object.assign(new EventEmitter(), { pid, exitCode: null });
    const entry = { child, startedAt: startedAt || Date.now(), stopped: false, preparing: false, adopted: true };
    this.running.set(id, entry);
    this.follow(id, entry);
    const timer = setInterval(() => {
      if (alive(pid)) return;
      clearInterval(timer);
      child.exitCode = 0;
      child.emit('exit', null);
    }, 1500);
    timer.unref();
    this.emit('instance:running', { id, running: true, preparing: false, startedAt: entry.startedAt });
    if (this.console) await this.console.resume(id, entry.startedAt).catch((e) => console.error('console', e.message));
    return true;
  }

  // the game wrote to its log: it is running, whatever its file's date says
  // (Windows can be late with the date of a file that stays open)
  heard(id) {
    const entry = this.running.get(id);
    if (!entry || !entry.preparing) return;
    entry.preparing = false;
    this.emit('instance:running', { id, running: true, preparing: false, startedAt: entry.startedAt });
  }

  // how a game goes on, until it ends
  follow(id, entry) {
    const { child, startedAt } = entry;
    const idle = () => {
      if (!this.anyEngineRunning()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
    };
    child.on('error', (err) => {
      if (this.running.get(id) !== entry) return idle();
      this.running.delete(id);
      idle();
      this.emit('instance:running', { id, running: false, error: textOf(err) });
      this.closeConsole(id, { kind: 'failed', error: String(err.message || err) });
    });
    child.on('exit', (code) => {
      // (stopped by itself before its engine ended, stopOnly)
      if (this.running.get(id) !== entry) return idle();
      const quick = !entry.adopted && Date.now() - startedAt < 5000;
      // A quick exit with code 0: the request went to an engine that was
      // already running another game; follow that process instead.
      if (quick && code === 0) {
        const other = [...this.running.entries()].find(([oid, r]) => oid !== id && r.child && r.child.exitCode === null);
        if (other) {
          entry.child = other[1].child;
          other[1].child.once('exit', () => {
            if (this.running.get(id) !== entry) return idle();
            this.running.delete(id);
            idle();
            this.emit('instance:running', { id, running: false, code: 0 });
            this.closeConsole(id, { kind: 'closed', code: 0 });
          });
          return;
        }
      }
      this.running.delete(id);
      idle();
      const done = (end) => {
        this.closeConsole(id, { ...end, code });
        const why = end.why ? { kind: end.why.kind, have: end.why.have || 0, accepted: end.why.accepted || [], option: end.why.option || '', own: Boolean(end.why.own), removed: end.why.removed || [] } : null;
        this.emit('instance:running', { id, running: false, code, forwarded: quick && code === 0, crashed: end.kind === 'crash' || end.kind === 'failed', crash: end.kind === 'crash' ? { file: end.file } : null, failed: end.kind === 'failed', why, startedAt, endedAt: Date.now() });
      };
      if (entry.stopped) done({ kind: 'stopped' });
      else
        this.howItEnded(id, entry, code)
          .then(async (end) => (end.kind === 'failed' ? { ...end, why: await this.whyFailed(id).catch(() => null) } : end))
          .then(done, () => done({ kind: 'closed' }));
    });
  }

  // How a game ended: 'crash' (with the file that tells why), 'failed' (it
  // never got to start), or 'closed' when the player closed it, normally or by
  // force. A crash leaves a crash report (Minecraft) or an hs_err_pid file
  // (Java itself); a game that dies with an error at the end of its log
  // counts too. A non-zero exit with a calm log is the player ending it.
  async howItEnded(id, entry, code) {
    const dir = await this.gameDir(id).catch(() => null);
    const since = entry.startedAt - 1000;
    if (dir) {
      const report = await newestFile(path.join(dir, 'crash-reports'), /\.txt$/i, since);
      if (report) return { kind: 'crash', file: `crash-reports/${report}` };
      const jvm = await newestFile(dir, /^hs_err_pid\d+\.log$/i, since);
      // Java can fall over while it is switching off, after the game said
      // "Stopping!" (a native thread of some library running on): the player
      // closed the game, so it is not a crash. The file stays for diagnosis.
      if (jvm && !(await closedThenJvmFell(dir, jvm))) return { kind: 'crash', file: jvm };
    }
    if (code === 0 || code === null) return { kind: 'closed' };
    if (entry.preparing) return { kind: 'failed' };
    const lines = dir ? (await tailOf(path.join(dir, 'logs', 'latest.log'), 64 * 1024)).split(/\r?\n/).filter(Boolean) : [];
    if (quitIn(lines.join('\n'))) return { kind: 'closed' };
    if (lines.slice(-25).some((l) => CRASH_LINE.test(l))) return { kind: 'crash', file: 'logs/latest.log' };
    return { kind: 'closed' };
  }

  watchGameStart(id, entry) {
    let timer = null;
    const started = () => {
      clearInterval(timer);
      if (this.running.get(id) === entry) this.heard(id);
    };
    const check = async () => {
      if (this.running.get(id) !== entry || !entry.preparing) return clearInterval(timer);
      if (Date.now() - entry.startedAt > 4 * 60 * 1000) return started(); // very old versions have no latest.log
      const dir = await this.gameDir(id).catch(() => null);
      if (!dir) return undefined;
      const st = await fsp.stat(path.join(dir, 'logs', 'latest.log')).catch(() => null);
      if (st && st.mtimeMs > entry.startedAt - 500) started();
      return undefined;
    };
    timer = setInterval(check, 1500);
  }

  // the console never stands in the way of a game
  async openConsole(id, opts) {
    if (!this.console) return;
    await this.console.start(id, opts).catch((e) => console.error('console', e.message));
  }

  closeConsole(id, end) {
    if (this.console) this.console.end(id, end).catch(() => {});
  }

  // a start that ended before the engine ran: its console says why
  note(id, opts, end) {
    if (!this.console) return;
    this.console
      .start(id, opts)
      .then(() => this.console.end(id, end))
      .catch(() => {});
  }

  isRunning(id) {
    return this.running.has(id) || this.starting.has(id);
  }

  runningIds() {
    return [...new Set([...this.running.keys(), ...this.starting])];
  }

  stop(id) {
    if (this.starting.has(id)) {
      this.unwanted.add(id);
      return true;
    }
    const r = this.running.get(id);
    if (!r || !r.child) return false;
    // the engine is one for all the games open: ending it would end them all
    if ([...this.running.values()].some((o) => o !== r && o.child === r.child)) return this.stopOnly(id, r);
    r.stopped = true;
    killTree(r.child.pid);
    return true;
  }

  // One game of several in the same engine: only its own Java ends
  async stopOnly(id, entry) {
    const pid = await this.gamePid(id).catch(() => 0);
    if (!pid) throw new UserError('Hay más de un juego abierto y no pude saber cuál es este. Ciérralo desde su ventana.');
    entry.stopped = true;
    killTree(pid);
    for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 250));
    if (alive(pid) || this.running.get(id) !== entry) return true;
    this.running.delete(id);
    this.emit('instance:running', { id, running: false, code: 0, startedAt: entry.startedAt, endedAt: Date.now() });
    this.closeConsole(id, { kind: 'stopped' });
    return true;
  }
}

// a process still there (one of another user, or isolated, can't be signalled but is)
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// a line that tells the game stopped because of an error
const CRASH_LINE = /\/FATAL\]|Exception in thread|has crashed|Crash report|Caused by:|\bjava\.lang\.\w*(Error|Exception)\b/;

// what an hs_err file says when the crash came while Java was exiting
const SHUTTING_DOWN = /^VM state:\s*at safepoint \(shutting down\)/m;

// the newest file in a folder that matches, changed after a moment
async function newestFile(dir, re, since) {
  let best = null;
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return null;
  }
  for (const name of names) {
    if (!re.test(name)) continue;
    const st = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (st && st.isFile() && st.mtimeMs >= since && (!best || st.mtimeMs > best.t)) best = { name, t: st.mtimeMs };
  }
  return best ? best.name : null;
}

// an hs_err file written while Java was shutting down, in a game whose log
// ends with the game's own normal stop
async function closedThenJvmFell(dir, errFile) {
  const head = await headOf(path.join(dir, errFile), 64 * 1024);
  if (!SHUTTING_DOWN.test(head)) return false;
  const tail = await tailOf(path.join(dir, 'logs', 'latest.log'), 64 * 1024);
  return quitIn(tail);
}

// the first bytes of a text file
async function headOf(file, bytes) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.toString('utf8', 0, bytesRead);
  } catch {
    return '';
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

// the last bytes of a text file
async function tailOf(file, bytes) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const { size } = await fh.stat();
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    return buf.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

module.exports = { Launcher, howItEndedForTests: { newestFile, tailOf, CRASH_LINE } };
