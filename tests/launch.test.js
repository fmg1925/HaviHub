// How a game ended: a crash (with the file that tells why), a game that could
// not start, or the player closing it (normally or by force).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Launcher } = require('../src/main/prism/launch');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-launch-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function game(name, files = {}) {
  const dir = path.join(tmp, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const launcherFor = (dir) => new Launcher(() => null, () => {}, { gameDir: async () => dir });
const started = (preparing = false) => ({ startedAt: Date.now() - 60000, preparing });
const PLAYING = '[12:00:01] [Render thread/INFO]: Loaded 1234 advancements\n[12:05:00] [Server thread/INFO]: Saving chunks for level\n';

test('a crash report written during the game is a crash, and it is the file shown', async () => {
  const dir = game('report', { 'crash-reports/crash-2026-11-18_20.10.00-client.txt': '---- Minecraft Crash Report ----', 'logs/latest.log': PLAYING });
  const end = await launcherFor(dir).howItEnded('x', started(), 255);
  assert.deepEqual(end, { kind: 'crash', file: 'crash-reports/crash-2026-11-18_20.10.00-client.txt' });
});

test('a crash report from an earlier game does not count', async () => {
  const dir = game('old-report', { 'crash-reports/crash-old.txt': 'old', 'logs/latest.log': `${PLAYING}[12:06:00] [Render thread/INFO]: Stopping!\n` });
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(path.join(dir, 'crash-reports', 'crash-old.txt'), old, old);
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 0), { kind: 'closed' });
});

test('an error the game got over, and the player closed it later: not a crash', async () => {
  const stopped = `${PLAYING}[12:06:00] [Render thread/INFO]: Stopping!\n`;
  const at = (dir, secs) => fs.utimesSync(path.join(dir, 'crash-reports', 'crash-1-client.txt'), new Date(Date.now() - secs * 1000), new Date(Date.now() - secs * 1000));
  const files = (log) => ({ 'crash-reports/crash-1-client.txt': '---- Minecraft Crash Report ----', 'logs/latest.log': log });
  const dir = game('went-on', files(stopped));
  at(dir, 50);
  for (const code of [0, null]) assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), code), { kind: 'closed' });
  const crash = { kind: 'crash', file: 'crash-reports/crash-1-client.txt' };
  // it ended with an error, or it says nothing of having been closed, or the report came at the end
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 1), crash);
  const calm = game('went-on-calm', files(PLAYING));
  at(calm, 50);
  assert.deepEqual(await launcherFor(calm).howItEnded('x', started(), 0), crash);
  at(dir, 0);
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 0), crash);
});

test("Java's own crash file (hs_err_pid) is a crash", async () => {
  const dir = game('jvm', { 'hs_err_pid4242.log': '# A fatal error has been detected by the Java Runtime Environment', 'logs/latest.log': PLAYING });
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 1), { kind: 'crash', file: 'hs_err_pid4242.log' });
});

test('Java falling over while shutting down, after the game stopped, is a normal close', async () => {
  const exiting = '# A fatal error has been detected by the Java Runtime Environment\n\n---------------  P R O C E S S  ---------------\n\nVM state: at safepoint (shutting down)\n';
  const stopped = `${PLAYING}[12:06:00] [Render thread/INFO]: Stopping!\n`;
  const dir = game('jvm-exit', { 'hs_err_pid2.log': exiting, 'logs/latest.log': stopped });
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 134), { kind: 'closed' });
  // shutting down but the game never said it stopped: still a crash
  const noStop = game('jvm-exit-nostop', { 'hs_err_pid2.log': exiting, 'logs/latest.log': PLAYING });
  assert.deepEqual(await launcherFor(noStop).howItEnded('x', started(), 134), { kind: 'crash', file: 'hs_err_pid2.log' });
  // a normal stop but Java died while running (not exiting): still a crash
  const running = game('jvm-run', { 'hs_err_pid3.log': '# A fatal error\n\nVM state: not at safepoint (normal execution)\n', 'logs/latest.log': stopped });
  assert.deepEqual(await launcherFor(running).howItEnded('x', started(), 134), { kind: 'crash', file: 'hs_err_pid3.log' });
});

test('a game that never got to write its log could not start', async () => {
  const dir = game('no-start');
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(true), 1), { kind: 'failed' });
});

test('an error at the end of the log is a crash', async () => {
  const dir = game('log-error', { 'logs/latest.log': `${PLAYING}[12:05:01] [main/FATAL]: Mixin apply failed\njava.lang.RuntimeException: boom\n\tat x.y(Z.java:1)\n` });
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 1), { kind: 'crash', file: 'logs/latest.log' });
});

test('closing the game, normally or by force, is not reported', async () => {
  const quit = game('quit', { 'logs/latest.log': `${PLAYING}[12:06:00] [Render thread/INFO]: Stopping!\n` });
  assert.deepEqual(await launcherFor(quit).howItEnded('x', started(), 0), { kind: 'closed' });
  // some modded games end with an error code after a normal stop
  assert.deepEqual(await launcherFor(quit).howItEnded('x', started(), 1), { kind: 'closed' });
  // ended from the task manager: a calm log, no report
  const killed = game('killed', { 'logs/latest.log': PLAYING });
  assert.deepEqual(await launcherFor(killed).howItEnded('x', started(), 1), { kind: 'closed' });
});

// What Fabric writes when a mod lacks another one: no crash report, and none
// of the words an error usually has
const REFUSED = `[12:00:01] [main/INFO]: Loading Minecraft 1.21.1 with Fabric Loader 0.16.9
[12:00:02] [main/ERROR]: Incompatible mods found!
net.fabricmc.loader.impl.FormattedException: Some of your mods are incompatible with the game or each other!
A potential solution has been determined, this may resolve your problem:
\t - Install fabric-api, any version.
More details:
\t - Mod 'Sodium Extra' (sodium-extra) 0.6.0 requires any version of fabric-api, which is missing!
${'\tat net.fabricmc.loader.impl.FabricLoaderImpl.load(FabricLoaderImpl.java:196) ~[fabric-loader-0.16.9.jar:?]\n'.repeat(30)}`;

test('a game Fabric or Quilt refused to open is a crash its log explains', async () => {
  const dir = game('refused', { 'logs/latest.log': REFUSED });
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 1), { kind: 'crash', file: 'logs/latest.log' });
  // it can end before Havi Hub sees its log for the first time
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(true), 1), { kind: 'crash', file: 'logs/latest.log' });
  // the log of an earlier start says nothing of this one
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(path.join(dir, 'logs', 'latest.log'), old, old);
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(true), 1), { kind: 'failed' });
  // nor does someone who writes it in the chat
  const chat = game('refused-chat', { 'logs/latest.log': `${PLAYING}[12:05:01] [Render thread/INFO]: [CHAT] <ana> Incompatible mods found!\n` });
  assert.deepEqual(await launcherFor(chat).howItEnded('x', started(), 1), { kind: 'closed' });
  // nor a server, in the reason it gives to close the connection
  const kicked = game('refused-kick', { 'logs/latest.log': `${PLAYING}[12:05:01] [Render thread/WARN]: Client disconnected with reason: bye\n[12:05:01] [main/ERROR]: Incompatible mods found!\nnet.fabricmc.loader.impl.FormattedException: x\n` });
  assert.deepEqual(await launcherFor(kicked).howItEnded('x', started(), 0), { kind: 'closed' });
});

test('a game that ran out of memory and went on to its own screen says so once closed', async () => {
  const oom = `${PLAYING}[12:05:01] [Render thread/ERROR]: Out of memory\njava.lang.OutOfMemoryError: Java heap space\n\tat x.y(Z.java:1)\n${PLAYING.repeat(20)}[12:06:00] [Render thread/INFO]: Stopping!\n`;
  const dir = game('oom-screen', { 'logs/latest.log': oom });
  assert.deepEqual(await launcherFor(dir).howItEnded('x', started(), 0), { kind: 'crash', file: 'logs/latest.log' });
  const chat = game('oom-chat', { 'logs/latest.log': `${PLAYING}[12:05:01] [Render thread/INFO]: [CHAT] Out of memory\n[12:06:00] [Render thread/INFO]: Stopping!\n` });
  assert.deepEqual(await launcherFor(chat).howItEnded('x', started(), 0), { kind: 'closed' });
});

// a game left open after quitting would take the next start (prism/hunggames.js)
test('starting a profile first closes the games left open after quitting', async () => {
  const order = [];
  const l = new Launcher(() => ({ dataDir: os.tmpdir() }), () => {}, {
    closeHung: async () => order.push('closeHung'),
    engine: {
      ensure: async () => {
        order.push('engine');
        throw new Error('no engine here');
      },
    },
  });
  await assert.rejects(l.launch('x'), /no engine here/);
  assert.deepEqual(order, ['closeHung', 'engine']);
  // and a failure to look doesn't stop the start
  const l2 = new Launcher(() => ({ dataDir: os.tmpdir() }), () => {}, { closeHung: async () => { throw new Error('ps'); }, engine: { ensure: async () => { throw new Error('engine'); } } });
  await assert.rejects(l2.launch('y'), /engine/);
});

test('a start that fails says why with a text the interface can translate', async () => {
  const { UserError } = require('../src/shared/usertext');
  const sent = [];
  const l = new Launcher(() => ({ dataDir: os.tmpdir() }), (channel, p) => sent.push([channel, p]), {
    engine: { ensure: async () => { throw new UserError('No se pudo descargar el motor: {e}', { e: 'x' }); } },
  });
  await assert.rejects(l.launch('x'), /No se pudo descargar el motor: x/);
  const [channel, last] = sent.pop();
  assert.deepEqual([channel, last.running, last.error], ['instance:running', false, { text: 'No se pudo descargar el motor: {e}', vars: { e: 'x' } }]);
});

test('a game left open by an earlier run: playing until it ends', async () => {
  const { spawn } = require('node:child_process');
  const java = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const said = [];
  const l = new Launcher(() => null, (channel, p) => said.push(p), { gameDir: async () => null });
  assert.strictEqual(await l.adopt('pack', { pid: java.pid, startedAt: Date.now() - 1000 }), true);
  assert.strictEqual(await l.adopt('pack', { pid: java.pid }), false);
  assert.deepStrictEqual(l.runningIds(), ['pack']);
  assert.deepStrictEqual([said[0].running, said[0].preparing], [true, false]);
  java.kill('SIGKILL');
  for (let i = 0; i < 50 && l.isRunning('pack'); i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(l.isRunning('pack'), false);
  assert.deepStrictEqual([said.at(-1).running, said.at(-1).crashed], [false, false]);
});

// (the terminal that started it gave its place to the window by becoming
// another program, src/main/app/light.js: its children end with nobody to
// collect them, and stay listed)
test('a game that ended and nobody collected is over', { skip: process.platform !== 'linux' && 'only Linux keeps them so' }, async (t) => {
  const { spawn } = require('node:child_process');
  const parent = spawn('sh', ['-c', 'sleep 0.2 & echo $!; exec sleep 30'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => parent.kill('SIGKILL'));
  const pid = Number(await new Promise((r) => parent.stdout.once('data', (d) => r(String(d)))));
  const l = new Launcher(() => null, () => {}, { gameDir: async () => null });
  await l.adopt('pack', { pid, startedAt: Date.now() });
  for (let i = 0; i < 40 && l.isRunning('pack'); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), /\) Z /);
  assert.strictEqual(l.isRunning('pack'), false);
});

// ---------------------------------------------------------------- stopping
const engineOf = (exe = path.join(tmp, 'no-such-engine')) => ({ ensure: async () => exe });

// Node says that a program is missing in an event, but throws for one that
// Windows refuses to run (damaged, or blocked by the antivirus or a policy);
// an argument with a zero in it makes it throw on every system
test('an engine the system refuses to run: said, and the profile can be started again', async () => {
  const said = [];
  let idle = 0;
  const l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(p), { engine: engineOf(), engineIdle: () => idle++ });
  for (let i = 1; i < 3; i++) {
    await assert.rejects(l.launch('a\0b'), /no dejó abrir el motor/);
    assert.equal(l.isRunning('a\0b'), false);
    assert.equal(l.anyEngineRunning(), false);
    assert.equal(said.at(-1).running, false);
    assert.match(said.at(-1).error.text, /antivirus/);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(idle, i);
  }
});

test('an engine that is not there: said too', async () => {
  const said = [];
  const l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(p), { engine: engineOf() });
  await l.launch('x');
  for (let i = 0; i < 50 && l.isRunning('x'); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(l.isRunning('x'), false);
  assert.equal(said.at(-1).error.vars.code, 'ENOENT');
});

// ---------------------------------------------------------------- stopping

test('stopped while it is being prepared: no engine starts, and it is no error', async () => {
  for (const at of ['closeHung', 'ensureJava', 'beforeStart', 'beforeEngine']) {
    const said = [];
    let l;
    let idle = 0;
    let engines = 0;
    const step = async (name) => {
      if (name === at) assert.equal(l.stop('x'), true);
      return null;
    };
    l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(p), {
      engine: engineOf(),
      closeHung: () => step('closeHung'),
      ensureJava: () => step('ensureJava'),
      beforeStart: () => step('beforeStart'),
      beforeEngine: () => step('beforeEngine'),
      engineIdle: () => idle++,
      onEngineStart: () => engines++,
    });
    await assert.rejects(l.launch('x'), (e) => e.code === 'CANCELLED', at);
    assert.equal(engines, 0, at);
    assert.equal(l.isRunning('x'), false, at);
    assert.equal(l.engineInUse(), false, at);
    assert.deepEqual([said.at(-1).running, said.at(-1).error], [false, undefined], at);
    // the accounts taken out for the engine are put away again
    assert.equal(idle, at === 'beforeEngine' ? 1 : 0, at);
  }
});

test('stopped while Java or the engine downloads: over at once, not when the download ends', async () => {
  const never = () => new Promise(() => {});
  for (const at of ['engine', 'java']) {
    const said = [];
    let prepared = false;
    let wanted;
    const l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(p), {
      engine: at === 'engine' ? { ensure: never } : engineOf(),
      // (it changes the profile: that is let finish)
      prepare: () => new Promise((r) => setTimeout(r, 150)).then(() => (prepared = true)),
      ensureJava: (id, o) => ((wanted = o.wanted), never()),
    });
    const start = l.launch('x');
    await new Promise((r) => setTimeout(r, 30));
    if (at === 'java') assert.equal(wanted(), true);
    l.stop('x');
    await assert.rejects(Promise.race([start, new Promise((r) => setTimeout(r, 5000))]), { code: 'CANCELLED' }, at);
    assert.equal(l.isRunning('x'), false);
    assert.deepEqual([said.at(-1).running, said.at(-1).error], [false, undefined]);
    if (at === 'java') assert.deepEqual([prepared, wanted()], [true, false]);
  }
});

test('its Java download cancelled in Descargas: no error', async () => {
  const said = [];
  const l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(p), { engine: engineOf(), ensureJava: async () => Promise.reject(Object.assign(new Error('Cancelado'), { code: 'CANCELLED' })) });
  await assert.rejects(l.launch('x'), { code: 'CANCELLED' });
  assert.deepEqual([said.at(-1).running, said.at(-1).error], [false, undefined]);
});

test('with the disk full, it is said in plain words', async () => {
  const said = [];
  const l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(p), { engine: engineOf(), prepare: async () => Promise.reject(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })) });
  await assert.rejects(l.launch('x'), /No queda espacio en el disco/);
  assert.match(said.at(-1).error.text, /No queda espacio en el disco/);
});

test('two games in one engine: stopping one leaves the other open', async () => {
  const { spawn } = require('node:child_process');
  const { EventEmitter } = require('node:events');
  const java = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  let engineEnded = 0;
  // (the engine of both: ending it would end this test's own process group)
  const child = Object.assign(new EventEmitter(), { pid: 0, exitCode: null });
  child.on('exit', () => engineEnded++);
  const said = [];
  const l = new Launcher(() => null, (channel, p) => said.push(p), { gameDir: async () => null, gamePid: async (id) => (id === 'B' ? java.pid : 0) });
  for (const id of ['A', 'B']) {
    const entry = { child, startedAt: Date.now() - 60000, stopped: false, preparing: false, adopted: false };
    l.running.set(id, entry);
    l.follow(id, entry);
  }
  assert.equal(await l.stop('B'), true);
  assert.deepEqual(l.runningIds(), ['A']);
  assert.equal(engineEnded, 0);
  assert.deepEqual([said.at(-1).id, said.at(-1).running], ['B', false]);
  // B open again, in an engine of its own: the old one ending is not its end
  l.running.set('B', { child: Object.assign(new EventEmitter(), { pid: 0, exitCode: null }), startedAt: Date.now() });
  child.exitCode = 0;
  child.emit('exit', 0);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(l.runningIds(), ['B']);
});

test('a start that a slow computer takes long to hand over goes on in the open engine', async () => {
  const { EventEmitter } = require('node:events');
  const child = () => Object.assign(new EventEmitter(), { pid: 0, exitCode: null });
  const l = new Launcher(() => null, () => {}, { gameDir: async () => null });
  const engine = child();
  const own = child();
  l.running.set('A', { child: engine, startedAt: Date.now() - 60000, preparing: false });
  const b = { child: own, startedAt: Date.now() - 9000, stopped: false, preparing: true, adopted: false };
  l.running.set('B', b);
  l.follow('B', b);
  own.exitCode = 0;
  own.emit('exit', 0);
  assert.equal(l.isRunning('B'), true);
  engine.exitCode = 0;
  engine.emit('exit', 0);
  assert.equal(l.isRunning('B'), false);
});

test('two games in one engine and no way to tell which is which: nothing is closed', async () => {
  const child = { pid: 0, exitCode: null };
  const l = new Launcher(() => null, () => {}, {});
  for (const id of ['A', 'B']) l.running.set(id, { child, startedAt: Date.now() });
  await assert.rejects(l.stop('A'), /más de un juego abierto/);
  assert.deepEqual(l.runningIds(), ['A', 'B']);
});

test('an engine version that waited for the games to close goes in at the next start, not under another', async () => {
  const { EngineManager, exeRelPath } = require('../src/main/engine');
  const dir = path.join(tmp, 'engine');
  for (const v of ['1.0', '2.0']) {
    fs.mkdirSync(path.dirname(path.join(dir, 'versions', v, exeRelPath())), { recursive: true });
    fs.writeFileSync(path.join(dir, 'versions', v, exeRelPath()), '');
  }
  fs.writeFileSync(path.join(dir, 'engine.json'), JSON.stringify({ version: '1.0', pending: '2.0' }));
  let l;
  const engine = await new EngineManager({ dir, isRunning: () => l.engineInUse() }).load();
  engine.brand = async () => {};
  const seen = [];
  l = new Launcher(() => ({ dataDir: tmp }), () => {}, {
    engine,
    prepare: async (exe) => {
      seen.push(engine.state.version);
      throw new Error('enough');
    },
  });
  // another profile is past choosing its engine
  l.starting.add('other');
  l.using.add('other');
  await assert.rejects(l.launch('x'), /enough/);
  l.starting.delete('other');
  l.using.delete('other');
  await assert.rejects(l.launch('x'), /enough/);
  assert.deepEqual(seen, ['1.0', '2.0']);
});

test('a game does not start while one of its worlds goes back to a point', async () => {
  let restoring = true;
  const l = new Launcher(() => ({}), () => {}, { engine: { ensure: async () => Promise.reject(new Error('reached')) }, restoring: () => restoring });
  await assert.rejects(l.launch('A'), /El mundo está volviendo a un punto anterior/);
  assert.equal(l.isRunning('A'), false);
  restoring = false;
  await assert.rejects(l.launch('A'), /reached/);
});

// ---------------------------------------------- playing one that hasn't closed
// (its engine would take the start and open nothing, without a word)
const sleeper = (t) => {
  const { spawn } = require('node:child_process');
  const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => p.kill('SIGKILL'));
  return p;
};
const after = (ms) => new Promise((r) => setTimeout(r, ms));
function closingStage(opts = {}) {
  const said = [];
  const l = new Launcher(() => ({ dataDir: tmp }), (channel, p) => said.push(channel === 'instance:step' ? p.step : p.running), { gameDir: async () => null, closing: { every: 20, limit: 3000 }, ...opts });
  return { l, said };
}

test('open, and not known yet: it is taken as open, not started again', async (t) => {
  const java = sleeper(t);
  const { l, said } = closingStage({ openGame: async () => ({ pid: java.pid, started: Date.now() - 5000, quit: false }) });
  assert.equal(await l.ready('x'), false);
  assert.deepEqual(l.runningIds(), ['x']);
  assert.deepEqual(said, [true]);
});

test('closing, from an earlier run: waited for, then it can start', async (t) => {
  const java = sleeper(t);
  const { l, said } = closingStage({ openGame: async () => ({ pid: java.pid, started: Date.now() - 5000, quit: true }) });
  let ready = null;
  const p = l.ready('x').then((r) => (ready = r));
  await after(150);
  assert.equal(ready, null);
  assert.deepEqual(said, ['closing']);
  assert.equal(await l.ready('x'), false, 'asked twice, it starts once');
  java.kill('SIGKILL');
  await p;
  assert.equal(ready, true);
  assert.deepEqual(l.runningIds(), []);
});

test('closing, started here: waited for; one being played is just open', async () => {
  const { EventEmitter } = require('node:events');
  let quit = false;
  const { l, said } = closingStage({ hasQuit: async () => quit });
  const child = Object.assign(new EventEmitter(), { pid: 0, exitCode: null });
  const entry = { child, startedAt: Date.now() - 60000, stopped: false, preparing: false };
  l.running.set('x', entry);
  l.follow('x', entry);
  assert.equal(await l.ready('x'), false);
  assert.deepEqual(said, []);
  quit = true;
  const p = l.ready('x');
  await after(100);
  child.exitCode = 0;
  child.emit('exit', 0);
  assert.equal(await p, true);
  assert.deepEqual(said, ['closing', false]);
});

test('closed, in an engine that goes on with another game: over, without waiting for that one', async () => {
  const { l, said } = closingStage({ hasQuit: async (id) => id === 'x', openGame: async () => null });
  const child = { pid: 0, exitCode: null };
  for (const id of ['x', 'y']) l.running.set(id, { child, startedAt: Date.now() - 60000, stopped: false, preparing: false });
  assert.equal(await l.ready('x'), true);
  assert.deepEqual(l.runningIds(), ['y']);
  assert.equal(said.at(-1), false);
});

test('given up while it closes, or it never closes: nothing starts, and it is said', async (t) => {
  const java = sleeper(t);
  const openGame = async () => ({ pid: java.pid, started: Date.now() - 5000, quit: true });
  const { l } = closingStage({ openGame });
  const p = l.ready('x');
  await after(60);
  assert.equal(l.stop('x'), true);
  await assert.rejects(p, (e) => e.code === 'CANCELLED');
  // (or before it is known whether there was one)
  const early = closingStage({ openGame: async () => (early.l.stop('x'), null) });
  await assert.rejects(early.l.ready('x'), (e) => e.code === 'CANCELLED');
  const slow = closingStage({ openGame, closing: { every: 20, limit: 100 } });
  await assert.rejects(slow.l.ready('x'), /todavía se está cerrando/);
  assert.equal(slow.l.stop('x'), false);
});

// ---------------------------------------------- quit, and not ended yet
// (what a terminal that is leaving waits for: src/cli/core.js)
test('the games the player quit that have not ended: until what is told of their end is told', async () => {
  const { EventEmitter } = require('node:events');
  const quit = new Set();
  const java = new Set(['a', 'b']);
  let tell;
  const { l, said } = closingStage({
    hasQuit: async (id) => quit.has(id),
    openGame: async (id) => (java.has(id) ? { pid: 1, quit: quit.has(id) } : null),
    gameDir: () => new Promise((r) => (tell = () => r(null))),
  });
  const child = Object.assign(new EventEmitter(), { pid: 0, exitCode: null });
  const entry = () => ({ child, startedAt: Date.now() - 60000, stopped: false, preparing: false });
  l.running.set('a', entry());
  l.follow('a', l.running.get('a'));
  assert.deepEqual(await l.quitting(), [], 'being played');
  quit.add('a');
  assert.deepEqual(await l.quitting(), ['a']);
  // in an engine that goes on with another game, only its Java tells
  l.running.set('b', entry());
  assert.deepEqual(await l.quitting(), ['a']);
  java.delete('a');
  assert.deepEqual(await l.quitting(), []);
  l.running.delete('b');
  // its engine ended, and how it ended is being looked at
  child.exitCode = 0;
  child.emit('exit', 0);
  assert.deepEqual(l.runningIds(), []);
  assert.deepEqual(await l.quitting(), ['a']);
  tell();
  await after(20);
  assert.deepEqual(said, [false]);
  assert.deepEqual(await l.quitting(), []);
});
