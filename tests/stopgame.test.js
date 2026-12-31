// "Detener" ends the game even when it hung, or outlived its engine
// (src/main/prism/stopgame.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Launcher } = require('../src/main/prism/launch');
const { family, end } = require('../src/main/prism/stopgame');

const linux = { skip: process.platform !== 'linux', timeout: 30000 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  try {
    return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
};
const until = async (fn, ms = 8000) => {
  for (const t = Date.now() + ms; Date.now() < t; await wait(50)) if (fn()) return true;
  return false;
};

// an engine that opens a game which doesn't listen to being asked to end, in a
// session of its own (as the sandbox does)
function stage(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-stop-'));
  const pidFile = path.join(dir, 'game.pid');
  const game = `process.on('SIGTERM', () => {}); process.on('SIGHUP', () => {}); require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`;
  const exe = path.join(dir, 'engine');
  fs.writeFileSync(exe, `#!${process.execPath}\nrequire('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(game)}], { detached: true, stdio: 'ignore' }); setInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const said = [];
  const l = new Launcher(() => ({ dataDir: dir }), (c, p) => said.push([c, p]), { engine: { ensure: async () => exe }, ...opts });
  const pid = () => (fs.existsSync(pidFile) && Number(fs.readFileSync(pidFile, 'utf8'))) || 0;
  t.after(() => {
    if (pid() && alive(pid())) process.kill(pid(), 'SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { l, pid, said };
}

test('a game that does not answer is ended by force, with its engine', linux, async (t) => {
  const s = stage(t, { stopping: { grace: 600 } });
  const { pid: engine } = await s.l.launch('a');
  assert.ok(await until(() => s.pid() && alive(s.pid())));
  assert.equal(s.l.stop('a'), true);
  assert.ok(await until(() => !alive(engine) && !alive(s.pid())));
  assert.equal(s.l.isRunning('a'), false);
  assert.ok(!s.said.some(([c]) => c === 'toast'));
  // for the person it was stopped, not a crash
  const last = s.said.filter(([c]) => c === 'instance:running').at(-1)[1];
  assert.deepEqual([last.running, last.crashed, last.failed], [false, false, false]);
});

test('one of two games in the same engine: only that one, by force too', linux, async (t) => {
  const s = stage(t);
  await s.l.launch('a');
  assert.ok(await until(() => s.pid() && alive(s.pid())));
  const engine = Object.assign(new EventEmitter(), { pid: 0, exitCode: null });
  const l = new Launcher(() => null, () => {}, { gamePid: async (id) => (id === 'B' ? s.pid() : 0), gameDir: async () => null, stopping: { grace: 400 } });
  for (const id of ['A', 'B']) l.running.set(id, { child: engine, startedAt: Date.now() - 60000 });
  assert.equal(await l.stop('B'), true);
  assert.equal(alive(s.pid()), false);
  assert.deepEqual(l.runningIds(), ['A']);
  s.l.stop('a');
  assert.ok(await until(() => !s.l.isRunning('a')));
});

test('pressed again, it does not wait; and another process with that number is left alone', linux, async () => {
  const child = require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('x'); setInterval(() => {}, 1000)"], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => child.stdout.once('data', r));
  // noted when it was another one
  const [mine] = await family(child.pid);
  assert.equal(await end([{ ...mine, born: '1' }], () => {}, { grace: 200 }), true);
  assert.equal(alive(child.pid), true);
  const t0 = Date.now();
  assert.equal(await end([mine], () => process.kill(child.pid, 'SIGTERM'), { now: () => true, grace: 20000 }), true);
  assert.ok(Date.now() - t0 < 3000);
});

test("stopped while Forge's files are made ready: that is stopped too", async () => {
  let aborted = false;
  const l = new Launcher(() => ({ dataDir: os.tmpdir() }), () => {}, {
    engine: { ensure: async () => 'nothing' },
    beforeStart: (_id, { signal }) => new Promise((resolve) => signal.addEventListener('abort', () => ((aborted = true), resolve({ ok: false })))),
  });
  const started = l.launch('x');
  await wait(100);
  assert.equal(l.stop('x'), true);
  await assert.rejects(started, (e) => e.code === 'CANCELLED');
  assert.equal(aborted, true);
  assert.equal(l.isRunning('x'), false);
});
