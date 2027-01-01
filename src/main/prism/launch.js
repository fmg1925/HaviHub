// Starting games through Havi Hub's private engine (an official Prism
// Launcher build, see engine.js):
//   engine --dir <data> --launch <id> [--server addr | --world folder] [--profile name] [--offline name]
// The engine is opened without a screen (enginewatch.js, offscreen.js): it shows
// no window at all. When it stops to ask something, Havi Hub finds out what
// (whyWaits) and answers or says it itself; only what it can't tell is shown in
// the engine's own window.
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { killTree } = require('../engine');
const { quitIn, outOfMemoryIn, refusedIn } = require('../gamestate');
const enginewatch = require('./enginewatch');
const stopgame = require('./stopgame');
const { UserError, textOf, tr } = require('../../shared/usertext');

class Launcher {
  constructor(ctxProvider, emit, { engine, prepare, gameDir, onEngineStart, ensureJava, beforeStart, lastCheck, whyFailed, closeHung, beforeEngine, engineIdle, gamePid, openGame, hasQuit, closing, restoring, busy, hideEngine, onDownload, watching, onTimes, whyWaits, engineDir, stopping, cover, console: gameConsole } = {}) {
    this.onTimes = onTimes || (() => {});
    // why a hidden engine waits for an answer (services.js): { offline: name } to
    // open the game without internet, { error, signIn } to say it, or null
    this.whyWaits = whyWaits || (async () => null);
    this.engineDir = engineDir || (() => '');
    // whether the engine opens this profile without showing its own windows
    // (services.js): true, 'cover' (it has them, and cover() hides them) or false; and what is told of the files it downloads meanwhile
    this.hideEngine = hideEngine || (async () => false);
    this.cover = cover || (async () => null);
    this.onDownload = onDownload || (() => {});
    // (sample: enginewatch.js; the times, shorter in the tests)
    this.watching = { sample: enginewatch.sample, every: 1000, waiting: 8000, forwarded: 20000, over: 20000, noLog: 4 * 60 * 1000, again: 60 * 1000, find: process.platform === 'win32' ? 15000 : 3000, poll: 1500, ...watching };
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
    // the error that says why it can't be played now (it is changing of version…), or null
    this.busy = busy || (() => null);
    this.closeHung = closeHung || (async () => []);
    this.stopping = stopping || {}; // (stopgame.js: the times, shorter in the tests)
    this.running = new Map(); // instanceId -> { child, startedAt, stopped }
    this.starting = new Set();
    this.using = new Set(); // being started, with the engine already chosen
    this.unwanted = new Set(); // being started, and stopped meanwhile
    this.letGo = new Map(); // instanceId -> ends the wait for its downloads (stop)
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
    if (this.restoring(id)) throw new UserError('El mundo está volviendo a un punto anterior. Espera a que termine.');
    const busy = this.busy(id);
    if (busy) throw busy;
    this.starting.add(id);
    this.emit('instance:running', { id, running: true, preparing: true });
    // how long each step took, for Havi Hub's log: a slow start can be told by it
    const times = [];
    let last = Date.now();
    const mark = (step) => {
      const now = Date.now();
      times.push([step, now - last]);
      last = now;
    };
    let exe;
    let java = null;
    let hung = null;
    this.unwanted.delete(id);
    // "Detener" while it is being prepared: it ends at the next step
    const wanted = () => {
      if (this.unwanted.has(id)) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    };
    // what is only waited for (downloads, which go on for the next time) isn't, once stopped
    const halt = new AbortController();
    const stop = new Promise((resolve, reject) => {
      this.letGo.set(id, () => {
        halt.abort();
        reject(Object.assign(new Error('cancelled'), { code: 'CANCELLED' }));
      });
    });
    stop.catch(() => {});
    const over = () => {
      this.starting.delete(id);
      this.letGo.delete(id);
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
      // (a game left open after quitting would take this start and not open it:
      // closed before the engine opens, and looked for while the rest is made
      // ready, as on Windows looking takes seconds)
      hung = this.closeHung().catch(() => {});
      exe = await Promise.race([this.engine.ensure(), stop]);
      this.using.add(id);
      wanted();
      mark('engine');
      // the engine's settings and the Java its Minecraft needs (8, 17, 21…,
      // downloaded if missing) at the same time
      const prepared = Promise.resolve(this.prepare(exe, id));
      // (what changes the profile is let finish, or it would go on in a closed one)
      const found = Promise.race([this.ensureJava(id, { wanted: () => this.starting.has(id) && !this.unwanted.has(id) }), stop]);
      [, java] = await Promise.all([prepared, found]).catch((e) => prepared.catch(() => {}).then(() => Promise.reject(e)));
      wanted();
      mark('profile and Java');
    } catch (err) {
      // (stopped here, or its download in Descargas)
      if (err.code === 'CANCELLED') return stopped(err);
      const e = ['ENOSPC', 'EDQUOT'].includes(err.code) ? new UserError('No queda espacio en el disco. Libera un poco y vuelve a intentarlo.', undefined, { code: err.code }) : err;
      over();
      this.emit('instance:running', { id, running: false, error: textOf(e) });
      this.note(id, { server, world, offline, offlineName }, { kind: 'failed', error: String(e.message || e) });
      throw e;
    }
    // (a step that went wrong is said in the console; the game may start all the same)
    const [forge] = await Promise.all([this.beforeStart(id, { signal: halt.signal }).catch((e) => ({ ok: false, output: String(e.message || e) })), hung]);
    mark('forge');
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
      this.idle();
      throw e;
    }
    const how = await Promise.resolve().then(() => this.hideEngine(exe, id)).catch(() => false);
    const uncover = how === 'cover' ? await this.cover().catch(() => null) : null;
    const hidden = how === true || Boolean(uncover);
    if (hidden && !this.engineOpen()) for (const pid of await enginewatch.leftWaiting(ctx.dataDir, { engineDir: this.engineDir() }).catch(() => [])) killTree(pid);
    // the engine that would take this start, if one is open (follow)
    const host = [...this.running.values()].find((o) => o.hidden && o.child.exitCode === null);
    const hostBefore = host ? await this.watching.sample(host.child.pid).catch(() => null) : null;
    // (the last moment to stop: from here on there is an engine. What was
    // opened for it is put away again.)
    if (this.unwanted.has(id)) {
      if (uncover) uncover();
      if (this.starting.size === 1 && !this.engineOpen()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
      late();
    }
    const args = ['--dir', ctx.dataDir, '--launch', id];
    if (server) args.push('--server', server);
    else if (world) args.push('--world', world);
    if (offline) args.push('--offline', offlineName || 'Player');
    else if (profile) args.push('--profile', profile);
    const startedAt = Date.now();
    const entry = { child: null, startedAt, stopped: false, preparing: true, adopted: false, hidden, hostBefore, offline: Boolean(offline), profile: profile || '', uncover };
    // detached: the game keeps running if Havi Hub is closed (on Windows a
    // non-detached child is killed together with its parent)
    entry.open = () => {
      const child = spawn(exe, [...args, ...(entry.more || []), ...(entry.hidden && !entry.uncover ? enginewatch.HIDDEN_ARGS : [])], {
        cwd: ctx.dataDir,
        ...(extraEnv ? { env: { ...process.env, ...extraEnv } } : {}),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      entry.child = child;
      if (entry.hidden) return; // (no windows to look after)
      try {
        this.onEngineStart(exe);
      } catch {
        /* only cosmetic */
      }
    };
    mark('last checks');
    this.onTimes(id, times);
    try {
      entry.open();
    } catch (e) {
      // (Node throws at once for a program Windows refuses to run)
      if (uncover) uncover();
      const err = notOpened(e);
      over();
      this.emit('instance:running', { id, running: false, error: textOf(err) });
      this.closeConsole(id, { kind: 'failed', error: err.message });
      this.idle();
      throw err;
    }
    over();
    this.running.set(id, entry);
    // "Starting…" until the game itself writes its log
    this.emit('instance:running', { id, running: true, preparing: true, startedAt });
    this.step(id, 'engine');
    this.watchGameStart(id, entry);
    this.follow(id, entry);
    if (hidden) this.watchHidden(id, entry);
    if (uncover) this.keepCovered(id, entry);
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
            await this.answer(id, entry);
            return;
          }
        } else if (at - since >= w.over) killTree(child.pid); // the game ended, and the engine has something to say about it
      }
      // (with the game open there is little to look at)
      setTimeout(look, entry.preparing ? w.every : w.every * 5).unref();
    };
    setTimeout(look, w.every).unref();
  }

  // the engine is about to show something that has to be seen (a Microsoft sign-in)
  uncoverAll() {
    for (const r of this.running.values()) {
      if (r.uncover) r.uncover();
      r.uncover = null;
    }
  }

  // The cover goes once the game is there (its windows are not the engine's),
  // the start ended, or its window has to be seen
  keepCovered(id, entry) {
    const look = setInterval(() => {
      if (this.running.get(id) === entry && entry.preparing && entry.uncover) return;
      clearInterval(look);
      if (entry.uncover) entry.uncover();
      entry.uncover = null;
    }, 500);
    look.unref();
  }

  // The hidden engine waits for an answer: Havi Hub's, when it knows what is
  // asked. (Once for each start: the second time its window says it.)
  async answer(id, entry) {
    const { child } = entry;
    if (entry.answered || this.shared(entry)) return this.showEngine(id, entry);
    entry.answered = true;
    const why = await Promise.resolve()
      .then(() => this.whyWaits(id, { offline: entry.offline, profile: entry.profile }))
      .catch(() => null);
    if (this.running.get(id) !== entry || entry.child !== child || child.exitCode !== null) return undefined;
    if (why && why.error) {
      this.running.delete(id);
      killTree(child.pid);
      this.idle();
      this.emit('instance:running', { id, running: false, error: why.signIn ? undefined : textOf(why.error), signIn: why.signIn });
      this.closeConsole(id, { kind: 'failed', error: why.error.message });
      return undefined;
    }
    if (why && why.offline) {
      entry.offline = true;
      entry.more = ['--offline', why.offline];
      return this.showEngine(id, entry, { hidden: true });
    }
    return this.showEngine(id, entry);
  }

  // Closes the hidden engine and opens it again for the same game: seen, or
  // hidden again (with other arguments, answer)
  async showEngine(id, entry, { hidden = false } = {}) {
    const old = entry.child;
    // (other games in it would end with it: theirs goes on, and this one is over)
    if (this.shared(entry)) return this.giveUp(id, entry);
    entry.retired = old;
    if (old.exitCode === null && old.signalCode === null) {
      killTree(old.pid);
      for (let i = 0; i < 50 && old.exitCode === null && old.signalCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    }
    if (this.running.get(id) !== entry) return undefined;
    if (entry.stopped) {
      this.running.delete(id);
      this.idle();
      this.emit('instance:running', { id, running: false, code: 0 });
      this.closeConsole(id, { kind: 'stopped' });
      return undefined;
    }
    entry.hidden = hidden;
    if (!hidden && entry.uncover) {
      entry.uncover();
      entry.uncover = null;
    }
    entry.inHidden = false;
    entry.startedAt = Date.now();
    try {
      entry.open();
    } catch (e) {
      const err = notOpened(e);
      this.running.delete(id);
      this.emit('instance:running', { id, running: false, error: textOf(err) });
      this.closeConsole(id, { kind: 'failed', error: err.message });
      this.idle();
      return undefined;
    }
    this.follow(id, entry);
    if (hidden) this.watchHidden(id, entry);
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
        // (seen with its windows, if that other game closed meanwhile)
        if (at - since >= w.forwarded) return this.showEngine(id, entry);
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
    const entry = { child: javaChild(pid, this.watching.poll), startedAt: startedAt || Date.now(), stopped: false, preparing: false, adopted: true };
    this.running.set(id, entry);
    this.follow(id, entry);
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

  // the last engine closed: what waited for that
  idle() {
    if (!this.anyEngineRunning()) Promise.resolve().then(() => this.engineIdle()).catch(() => {});
  }

  // another game open in the same engine
  shared(entry) {
    return [...this.running.values()].some((o) => o !== entry && o.child === entry.child);
  }

  // A game that shares its engine with others is over when its own Java is: the
  // engine goes on until the last of them closes. (With no other left, the
  // engine's end is the game's again, and says how it went.)
  followGame(id, entry) {
    if (entry.byGame) return;
    entry.byGame = true;
    const w = this.watching;
    let pid = 0;
    let gone = 0;
    const look = async () => {
      if (this.running.get(id) !== entry) return;
      if (!pid) {
        pid = await this.gamePid(id).catch(() => 0);
        if (this.running.get(id) !== entry || entry.byGame === 'java') return;
        // that engine is one left open by an earlier Havi Hub, known only by its game's Java
        if (pid && entry.child.java && entry.child.pid !== pid) return void this.followJava(id, entry, pid);
      }
      if (pid && !alive(pid)) {
        gone = gone || Date.now();
        if (this.shared(entry)) return void this.over(id, entry, null);
        // a hidden engine that stays has something to say, which nobody would see
        if (entry.inHidden && Date.now() - gone >= w.over) killTree(entry.child.pid);
      }
      setTimeout(look, pid ? w.poll : w.find).unref();
    };
    look().catch((e) => console.error('game', e.message));
  }

  // from here on, only its Java tells how the game goes on (as in adopt)
  followJava(id, entry, pid) {
    entry.byGame = 'java';
    entry.adopted = true;
    entry.hidden = false;
    entry.child = javaChild(pid, this.watching.poll);
    this.follow(id, entry);
  }

  // A game that ended by itself, or was stopped: how, said once
  over(id, entry, code, { forwarded = false } = {}) {
    this.running.delete(id);
    this.ending.add(id);
    this.idle();
    const { startedAt } = entry;
    const done = (end) => {
      this.ending.delete(id);
      this.closeConsole(id, { ...end, code });
      const why = end.why ? { kind: end.why.kind, have: end.why.have || 0, accepted: end.why.accepted || [], option: end.why.option || '', own: Boolean(end.why.own), removed: end.why.removed || [], again: Boolean(end.why.again) } : null;
      this.emit('instance:running', { id, running: false, code, forwarded, crashed: end.kind === 'crash' || end.kind === 'failed', crash: end.kind === 'crash' ? { file: end.file } : null, failed: end.kind === 'failed', why, startedAt, endedAt: Date.now() });
    };
    if (entry.stopped) done({ kind: 'stopped' });
    else
      this.howItEnded(id, entry, code)
        .then(async (end) => (end.kind === 'failed' ? { ...end, why: await this.whyFailed(id).catch(() => null) } : end))
        .then(done, () => done({ kind: 'closed' }));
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
    const idle = () => this.idle();
    child.on('error', (e) => {
      const err = notOpened(e);
      if (entry.retired === child) return; // (closed to be opened again, showEngine)
      if (this.running.get(id) !== entry) return idle();
      this.running.delete(id);
      idle();
      this.emit('instance:running', { id, running: false, error: textOf(err) });
      this.closeConsole(id, { kind: 'failed', error: err.message });
    });
    child.on('exit', (code, signal) => {
      if (entry.retired === child) return;
      // (stopped by itself before its engine ended, stopOnly)
      if (this.running.get(id) !== entry) return idle();
      // (an engine that can't work without a screen says so by falling over)
      if (entry.hidden && entry.preparing && !entry.stopped && !entry.uncover && (signal === 'SIGABRT' || NO_SCREEN.has(code))) {
        this.showEngine(id, entry).catch((e) => console.error('engine', e.message));
        return;
      }
      const quick = !entry.adopted && Date.now() - startedAt < 5000;
      // A quick exit with code 0: the request went to an engine that was
      // already running another game; follow that one instead. (A slow computer
      // can take longer to hand it over: nothing was heard of the game then.)
      if (code === 0 && !entry.adopted && (quick || entry.preparing)) {
        const other = [...this.running.entries()].find(([oid, r]) => oid !== id && r.child && r.child.exitCode === null);
        if (other) {
          const [hostId, host] = other;
          entry.child = host.child;
          entry.inHidden = Boolean(host.inHidden ?? host.hidden);
          if (host.hidden) this.watchForwarded(id, entry, entry.hostBefore);
          host.child.once('exit', async () => {
            if (entry.retired === host.child || entry.byGame === 'java') return undefined;
            if (this.running.get(id) !== entry) return idle();
            // (what closed may be only the other game's Java, and not the engine)
            const pid = host.child.java && !entry.stopped ? await this.gamePid(id).catch(() => 0) : 0;
            if (this.running.get(id) !== entry || entry.byGame === 'java') return undefined;
            if (pid && alive(pid)) this.followJava(id, entry, pid);
            else this.over(id, entry, null);
            return undefined;
          });
          this.followGame(id, entry);
          if (!host.child.java) this.followGame(hostId, host);
          return;
        }
      }
      this.over(id, entry, code, { forwarded: quick && code === 0 });
    });
  }

  // How a game ended: 'crash' (with the file that tells why), 'failed' (it
  // never got to start), or 'closed' when the player closed it, normally or by
  // force. A crash leaves a crash report (Minecraft) or an hs_err_pid file
  // (Java itself); a game that dies with an error at the end of its log
  // counts too. So does one the mod loader refused to open, or one that ran out
  // of memory and stayed open to say so: neither leaves a report, and the
  // second one ends when the player closes it, as any other game. A non-zero
  // exit with a calm log is the player ending it.
  async howItEnded(id, entry, code) {
    const dir = await this.gameDir(id).catch(() => null);
    const since = entry.startedAt - 1000;
    if (dir) {
      const report = await newestFile(path.join(dir, 'crash-reports'), /\.txt$/i, since);
      if (report && !(await wentOn(dir, report, code))) return { kind: 'crash', file: `crash-reports/${report}` };
      const jvm = await newestFile(dir, /^hs_err_pid\d+\.log$/i, since);
      // Java can fall over while it is switching off, after the game said
      // "Stopping!" (a native thread of some library running on): the player
      // closed the game, so it is not a crash. The file stays for diagnosis.
      if (jvm && !(await closedThenJvmFell(dir, jvm))) return { kind: 'crash', file: jvm };
    }
    const log = dir ? path.join(dir, 'logs', 'latest.log') : '';
    const text = log ? await tailOf(log, 64 * 1024) : '';
    if (outOfMemoryIn(text) || refusedIn(text)) {
      // (the log of this game, not one from before)
      const st = await fsp.stat(log).catch(() => null);
      if (st && st.mtimeMs >= since) return { kind: 'crash', file: 'logs/latest.log' };
    }
    if (code === 0 || code === null) return { kind: 'closed' };
    if (entry.preparing) return { kind: 'failed' };
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (quitIn(lines.join('\n'))) return { kind: 'closed' };
    if (lines.slice(-25).some((l) => CRASH_LINE.test(l))) return { kind: 'crash', file: 'logs/latest.log' };
    return { kind: 'closed' };
  }

  watchGameStart(id, entry) {
    let timer = null;
    let asked = 0;
    const started = () => {
      clearInterval(timer);
      if (this.running.get(id) === entry) this.heard(id);
    };
    const check = async () => {
      if (this.running.get(id) !== entry || !entry.preparing) return clearInterval(timer);
      // Very old versions write no latest.log: after a while, its Java being
      // there is enough. (Without it the engine is still downloading, which
      // takes as long as the internet does.)
      if (Date.now() - entry.startedAt > this.watching.noLog && Date.now() - asked > this.watching.again) {
        asked = Date.now();
        if (await this.gamePid(id).catch(() => 0)) return started();
      }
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
      if (this.letGo.has(id)) this.letGo.get(id)();
      return true;
    }
    const r = this.running.get(id);
    if (!r || !r.child) return false;
    // the engine is one for all the games open: ending it would end them all
    if (this.shared(r)) return this.stopOnly(id, r);
    // (pressed again: with no more waiting)
    if (r.stopping) r.insist = true;
    else this.endAll(id, r).catch((e) => console.error('stop', e.message));
    r.stopped = true;
    return true;
  }

  // The engine, the game and all that is under them, by force if they don't
  // end by themselves (stopgame.js). With the engine gone the game may still be there.
  async endAll(id, entry) {
    entry.stopping = true;
    const { child } = entry;
    // (what is under it, asked before it ends; the engine is told right away if that takes long)
    const list = await Promise.race([stopgame.family(child.pid), new Promise((r) => setTimeout(() => r([]), 1500))]);
    const gone = await stopgame.end(list, () => killTree(child.pid), { now: () => Boolean(entry.insist), ...this.stopping });
    if (!gone) this.emit('toast', { message: tr('El sistema no dejó cerrar el juego. Ciérralo desde el administrador de tareas.').text, vars: {}, type: 'error' });
  }

  // One game of several in the same engine: only its own Java ends
  async stopOnly(id, entry) {
    const pid = await this.gamePid(id).catch(() => 0);
    if (!pid) throw new UserError('Hay más de un juego abierto y no pude saber cuál es este. Ciérralo desde su ventana.');
    entry.stopped = true;
    await stopgame.end(await stopgame.family(pid), () => killTree(pid), this.stopping);
    if (alive(pid) || this.running.get(id) !== entry) return true;
    this.running.delete(id);
    this.emit('instance:running', { id, running: false, code: 0, startedAt: entry.startedAt, endedAt: Date.now() });
    this.closeConsole(id, { kind: 'stopped' });
    return true;
  }
}

// how an engine that can't work without a screen ends: abort(), here and on Windows
const NO_SCREEN = new Set([134, ...(process.platform === 'win32' ? [3, 0xc0000409] : [])]);

// The engine's program didn't open: gone, damaged, or blocked by the system
function notOpened(e) {
  return new UserError('El sistema no dejó abrir el motor de juego ({code}). Revisa que el antivirus no lo esté bloqueando.', { code: (e && e.code) || String((e && e.message) || e) }, { code: e && e.code });
}

// An engine Havi Hub didn't start is known by its game's Java: this stands
// for it, and ends when that Java does
function javaChild(pid, every) {
  const child = Object.assign(new EventEmitter(), { pid, exitCode: null, java: true });
  const timer = setInterval(() => {
    if (alive(pid)) return;
    clearInterval(timer);
    child.exitCode = 0;
    child.emit('exit', null);
  }, every);
  timer.unref();
  return child;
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

// A crash report of an error the game got over (some mods catch them and go
// back to the menu): the person played on, and closed the game normally
async function wentOn(dir, report, code) {
  if (code !== 0 && code !== null) return false;
  const log = path.join(dir, 'logs', 'latest.log');
  const [r, l] = await Promise.all([path.join(dir, 'crash-reports', report), log].map((f) => fsp.stat(f).catch(() => null)));
  return Boolean(r && l && l.mtimeMs - r.mtimeMs > 10000) && quitIn(await tailOf(log, 64 * 1024));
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
