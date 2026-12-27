// Starting games through Havi Hub's private engine (an official Prism
// Launcher build, see engine.js):
//   engine --dir <data> --launch <id> [--server addr | --world folder] [--profile name] [--offline name]
// The engine shows no window of its own except a short progress dialog while
// it prepares the game files (styled with Havi Hub's colors).
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { killTree } = require('../engine');
const { quitIn } = require('../gamestate');
const enginewatch = require('./enginewatch');
const { UserError, textOf } = require('../../shared/usertext');

class Launcher {
  constructor(ctxProvider, emit, { engine, prepare, gameDir, onEngineStart, ensureJava, beforeStart, lastCheck, whyFailed, closeHung, beforeEngine, engineIdle, gamePid, openGame, hasQuit, closing, restoring, hideEngine, onDownload, watching, console: gameConsole } = {}) {
    // whether the engine opens this profile without showing its own windows
    // (services.js), and what is told of the files it downloads meanwhile
    this.hideEngine = hideEngine || (async () => false);
    this.onDownload = onDownload || (() => {});
    // (sample: enginewatch.js; the times, shorter in the tests)
    this.watching = { sample: enginewatch.sample, every: 1000, waiting: 8000, forwarded: 20000, over: 20000, ...watching };
    // the process (Java) of a profile's open game, or 0 (hunggames.js)
    this.gamePid = gamePid || (async () => 0);
    // a profile's game among the computer's processes, started by whoever it
    // was: { pid, started, quit }, null (none) or undefined (can't tell)
    this.openGame = openGame || (async () => undefined);
    // the player quit the profile's game started at that moment (its log says so)
    this.hasQuit = hasQuit || (async () => false);
    // (how often a game that is closing is looked at, and for how long)
    this.closing = { every: 250, limit: 90000, ...closing };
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
    this.waiting = new Set(); // to be started, once their last game has closed
    this.ending = new Set(); // ended, and how is being looked at (it is told after that)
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

  // The games the player quit that haven't ended yet: they are closing, or got
  // stuck. For a terminal that is leaving (src/cli/core.js)
  async quitting() {
    const out = [];
    for (const [id, entry] of [...this.running]) {
      if (!(await this.hasQuit(id, entry.startedAt).catch(() => false))) continue;
      // in an engine that goes on with another game, only its Java tells
      const shared = [...this.running.values()].some((o) => o !== entry && o.child === entry.child);
      if (shared && (await this.openGame(id).catch(() => undefined)) === null) continue;
      if (this.running.get(id) === entry) out.push(id);
    }
    return [...new Set([...out, ...this.ending])];
  }

  // Before a start: whether the profile has no game open. One Havi Hub didn't
  // know of is followed from here on; one the player quit, that hasn't closed
  // yet, is waited for. (Its engine would take the new start and open nothing.)
  async ready(id) {
    if (this.starting.has(id) || this.waiting.has(id)) return false;
    this.waiting.add(id);
    // ("Detener" meanwhile)
    const wanted = () => {
      if (!this.waiting.has(id)) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    };
    try {
      const entry = this.running.get(id);
      let there;
      if (entry) {
        if (!entry.stopped && !(await this.hasQuit(id, entry.startedAt).catch(() => false))) return false;
        there = async () => {
          if (this.running.get(id) !== entry) return false;
          // in an engine that goes on with another game, only its Java tells
          if (![...this.running.values()].some((o) => o !== entry && o.child === entry.child)) return true;
          if ((await this.openGame(id).catch(() => undefined)) !== null) return true;
          if (this.running.get(id) !== entry) return false;
          this.running.delete(id);
          this.emit('instance:running', { id, running: false, code: 0, startedAt: entry.startedAt, endedAt: Date.now() });
          this.closeConsole(id, { kind: 'closed', code: 0 });
          return false;
        };
      } else {
        const g = await this.openGame(id).catch(() => undefined);
        wanted();
        if (!g) return true;
        if (!g.quit) {
          await this.adopt(id, { pid: g.pid, startedAt: g.started });
          return false;
        }
        there = async () => alive(g.pid);
      }
      const { every, limit } = this.closing;
      const since = Date.now();
      let looked = since;
      this.step(id, 'closing');
      while (await there()) {
        wanted();
        if (Date.now() - since > limit) throw new UserError('La partida anterior todavía se está cerrando. Espera un momento y vuelve a intentarlo.');
        // (one that got stuck is closed)
        if (Date.now() - looked > 5000) {
          await this.closeHung().catch(() => {});
          looked = Date.now();
        }
        await new Promise((r) => setTimeout(r, every));
      }
      wanted();
      return !this.isRunning(id);
    } finally {
      this.waiting.delete(id);
    }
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
    const hidden = await Promise.resolve().then(() => this.hideEngine(exe, id)).catch(() => false);
    if (hidden && !this.engineOpen()) for (const pid of await enginewatch.leftWaiting(ctx.dataDir).catch(() => [])) killTree(pid);
    // the engine that would take this start, if one is open (follow)
    const host = [...this.running.values()].find((o) => o.hidden && o.child.exitCode === null);
    const hostBefore = host ? await this.watching.sample(host.child.pid).catch(() => null) : null;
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
    const startedAt = Date.now();
    const entry = { child: null, startedAt, stopped: false, preparing: true, adopted: false, hidden, hostBefore };
    // detached: the game keeps running if Havi Hub is closed (on Windows a
    // non-detached child is killed together with its parent)
    entry.open = () => {
      const child = spawn(exe, entry.hidden ? [...args, ...enginewatch.HIDDEN_ARGS] : args, {
        cwd: ctx.dataDir,
        ...(extraEnv ? { env: { ...process.env, ...extraEnv } } : {}),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      entry.child = child;
      try {
        this.onEngineStart(exe);
      } catch {
        /* only cosmetic */
      }
    };
    entry.open();
    over();
    this.running.set(id, entry);
    // "Starting…" until the game itself writes its log
    this.emit('instance:running', { id, running: true, preparing: true, startedAt });
    this.step(id, 'engine');
    this.watchGameStart(id, entry);
    this.follow(id, entry);
    if (hidden) this.watchHidden(id, entry);
    entry.child.unref();
    return { pid: entry.child.pid, hidden };
  }

  // The hidden engine, second by second: the files it downloads are told, and
  // when it waits for an answer nobody can give it is opened with its windows
  watchHidden(id, entry) {
    const { child } = entry;
    const w = this.watching;
    const mine = () => this.running.get(id) === entry && entry.child === child;
    let prev = null;
    let since = Date.now(); // doing nothing since
    let first = null;
    let java = 0; // its game's Java there since
    const look = async () => {
      if (!mine() || child.exitCode !== null) return;
      const now = await w.sample(child.pid).catch(() => null);
      const at = Date.now();
      if (!mine()) return;
      if (now) {
        first = first || now;
        if (!prev || now.children.length || !enginewatch.idle(prev, now, (at - prev.at) / 1000)) since = at;
        prev = { ...now, at };
        java = now.children.some((c) => c.comm === 'java') ? java || at : 0;
        if (entry.preparing) {
          this.onDownload(id, now.written - first.written);
          // (a very old Minecraft writes no log to tell by)
          if (java === at) this.step(id, 'java');
          if (java && at - java > 20000) this.heard(id);
          if (at - since >= w.waiting) {
            await this.showEngine(id, entry);
            return;
          }
        } else if (at - since >= w.over) killTree(child.pid); // the game ended, and the engine has something to say about it
      }
      // (with the game open there is little to look at)
      setTimeout(look, entry.preparing ? w.every : w.every * 5).unref();
    };
    setTimeout(look, w.every).unref();
  }

  // Closes the hidden engine and opens it again for the same game, seen
  async showEngine(id, entry) {
    const old = entry.child;
    // (other games in it would end with it: theirs goes on, and this one is over)
    if ([...this.running.values()].some((o) => o !== entry && o.child === old)) return this.giveUp(id, entry);
    entry.retired = old;
    if (old.exitCode === null && old.signalCode === null) {
      killTree(old.pid);
      for (let i = 0; i < 50 && old.exitCode === null && old.signalCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    }
    if (this.running.get(id) !== entry) return undefined;
    if (entry.stopped) {
      this.running.delete(id);
      if (!this.anyEngineRunning()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
      this.emit('instance:running', { id, running: false, code: 0 });
      this.closeConsole(id, { kind: 'stopped' });
      return undefined;
    }
    entry.hidden = false;
    entry.startedAt = Date.now();
    entry.open();
    this.follow(id, entry);
    entry.child.unref();
    return undefined;
  }

  // A start that went to an engine open with another game, and waits there for
  // an answer: it can't be shown without ending that game
  giveUp(id, entry) {
    if (this.running.get(id) !== entry) return;
    const err = new UserError('El motor de juego necesita preguntarte algo y no puede con otro juego abierto. Cierra el otro juego y vuelve a intentarlo.');
    this.running.delete(id);
    this.emit('instance:running', { id, running: false, error: textOf(err) });
    this.closeConsole(id, { kind: 'failed', error: err.message });
  }

  // its game's Java never comes, and the engine does nothing for it
  watchForwarded(id, entry, before) {
    const { child } = entry;
    const w = this.watching;
    const known = new Set((before ? before.children : []).map((c) => c.pid));
    let prev = null;
    let since = Date.now();
    const look = async () => {
      if (this.running.get(id) !== entry || entry.child !== child || !entry.preparing) return;
      const now = await w.sample(child.pid).catch(() => null);
      const at = Date.now();
      if (now) {
        // (the other game's messages go through the engine too)
        if (!prev || now.children.some((c) => !known.has(c.pid)) || !enginewatch.idle(prev, now, (at - prev.at) / 1000, 16384)) since = at;
        prev = { ...now, at };
        if (at - since >= w.forwarded) return this.giveUp(id, entry);
      }
      setTimeout(look, w.every).unref();
      return undefined;
    };
    setTimeout(look, w.every).unref();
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

  // the game shows its window (its log says so)
  shown(id) {
    const entry = this.running.get(id);
    if (!entry || entry.shown) return;
    entry.shown = true;
    this.step(id, 'window');
  }

  // how far a start has got: 'closing' (the last game hasn't closed yet),
  // 'engine' (it signs in and brings what is missing), 'java', 'window'. For
  // who shows it (src/cli/play.js)
  step(id, step) {
    this.emit('instance:step', { id, step });
  }

  // how a game goes on, until it ends
  follow(id, entry) {
    const { child, startedAt } = entry;
    const idle = () => {
      if (!this.anyEngineRunning()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
    };
    child.on('error', (err) => {
      if (entry.retired === child) return; // (closed to be opened again, showEngine)
      if (this.running.get(id) !== entry) return idle();
      this.running.delete(id);
      idle();
      this.emit('instance:running', { id, running: false, error: textOf(err) });
      this.closeConsole(id, { kind: 'failed', error: String(err.message || err) });
    });
    child.on('exit', (code, signal) => {
      if (entry.retired === child) return;
      // (stopped by itself before its engine ended, stopOnly)
      if (this.running.get(id) !== entry) return idle();
      // (an engine that can't work without a screen says so by falling over)
      if (entry.hidden && entry.preparing && !entry.stopped && (signal === 'SIGABRT' || code === 134)) {
        this.showEngine(id, entry).catch((e) => console.error('engine', e.message));
        return;
      }
      const quick = !entry.adopted && Date.now() - startedAt < 5000;
      // A quick exit with code 0: the request went to an engine that was
      // already running another game; follow that process instead.
      if (quick && code === 0) {
        const other = [...this.running.entries()].find(([oid, r]) => oid !== id && r.child && r.child.exitCode === null);
        if (other) {
          entry.child = other[1].child;
          if (other[1].hidden) this.watchForwarded(id, entry, entry.hostBefore);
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
      this.ending.add(id);
      idle();
      const done = (end) => {
        this.ending.delete(id);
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
    if (this.waiting.delete(id)) return true; // (it closes by itself: only the start is given up)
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

// Linux: it is over, and only waits for who started it to collect it
function ended(pid) {
  if (process.platform !== 'linux') return false;
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return s[s.lastIndexOf(')') + 2] === 'Z'; // (its name, before, may have anything in it)
  } catch {
    return false;
  }
}

// a process still there (one of another user, or isolated, can't be signalled but is)
function alive(pid) {
  try {
    process.kill(pid, 0);
    return !ended(pid);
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
