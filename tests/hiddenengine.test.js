// On Linux the engine opens a game without its own windows: what happens when
// it has something to ask, which nobody would see (prism/enginewatch.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Launcher } = require('../src/main/prism/launch');
const { sample, statOf, idle, leftWaiting } = require('../src/main/prism/enginewatch');

const linux = { skip: process.platform !== 'linux' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-hidden-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (fn()) return true;
  return false;
};

// a stand-in engine: `hidden` is what it does without windows, `seen` with them
let n = 0;
function stage(hidden, seen = '', opts = {}) {
  const dir = path.join(tmp, `s${n++}`);
  fs.mkdirSync(dir);
  const exe = path.join(dir, 'engine');
  const log = path.join(dir, 'args.log');
  fs.writeFileSync(
    exe,
    `#!${process.execPath}\nconst fs = require('node:fs'), dir = ${JSON.stringify(dir)};\nfs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');\nconst stay = () => setInterval(() => {}, 1e6);\nif (process.argv.includes('offscreen')) { ${hidden} } else { ${seen} }\n`,
    { mode: 0o755 },
  );
  const said = [];
  const bytes = [];
  const steps = [];
  const l = new Launcher(() => ({ dataDir: dir }), (c, p) => (c === 'instance:step' ? steps.push(`${p.id} ${p.step}`) : said.push(p)), {
    engine: { ensure: async () => exe },
    hideEngine: async () => true,
    onDownload: (_id, b) => bytes.push(b),
    watching: { every: 100, waiting: 700, forwarded: 700, over: 700 },
    ...opts,
  });
  return { l, dir, said, bytes, steps, starts: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
}
const ended = (s, id) => until(() => !s.l.isRunning(id));

test('it asks something: closed, and opened again with its windows for the same game', linux, async () => {
  const s = stage('stay()', 'setTimeout(() => process.exit(3), 300)');
  const r = await s.l.launch('a', { offline: true, offlineName: 'Ana' });
  assert.equal(r.hidden, true);
  assert.ok(await ended(s, 'a'));
  await wait(50);
  assert.deepEqual(s.starts().map((x) => x.replace(s.dir, 'D')), ['--dir D --launch a --offline Ana -platform offscreen', '--dir D --launch a --offline Ana']);
  // for the person it was one start
  assert.deepEqual(s.said.map((x) => x.running), [true, true, false]);
});

test('it downloads: it is left alone, and what it brings is told', linux, async () => {
  const s = stage("let i = 0; setInterval(() => { fs.writeFileSync(dir + '/f' + i, Buffer.alloc(200000)); if (++i > 30) process.exit(0); }, 50)", 'process.exit(9)');
  await s.l.launch('a');
  assert.ok(await ended(s, 'a'));
  assert.equal(s.starts().length, 1);
  assert.ok(Math.max(...s.bytes) > 2e6, String(s.bytes));
});

test('how far a start has got is told, once each: the engine, Java, and the game with its window', linux, async () => {
  const s = stage("require('node:child_process').spawn('sleep', ['30'], { argv0: 'java' }); stay()", '', {
    watching: { every: 50, waiting: 5000, over: 60000, sample: async (pid) => ({ ...(await sample(pid)), children: [{ pid: 1, comm: 'java' }] }) },
  });
  await s.l.launch('a');
  assert.deepEqual(s.steps, ['a engine']);
  assert.ok(await until(() => s.steps.length > 1));
  await wait(200);
  assert.deepEqual(s.steps, ['a engine', 'a java']);
  s.l.heard('a');
  s.l.shown('a');
  s.l.shown('a');
  s.l.shown('b');
  assert.deepEqual(s.steps, ['a engine', 'a java', 'a window']);
  s.l.stop('a');
  assert.ok(await ended(s, 'a'));
});

test('stopped while it asks: over, and nothing opens', linux, async () => {
  const s = stage('stay()', 'stay()');
  await s.l.launch('a');
  await wait(200);
  assert.equal(s.l.stop('a'), true);
  assert.ok(await ended(s, 'a'));
  await wait(900);
  assert.equal(s.starts().length, 1);
});

test('an engine that needs a screen: opened again with its windows', linux, async () => {
  const s = stage('process.abort()', 'setTimeout(() => process.exit(3), 100)');
  await s.l.launch('a');
  assert.ok(await ended(s, 'a'));
  assert.equal(s.starts().length, 2);
});

test('the game ended and the engine stays: closed, so the profile can be played again', linux, async () => {
  const s = stage("require('node:child_process').spawn('sleep', ['1.2']); stay()", 'process.exit(9)');
  await s.l.launch('a');
  s.l.heard('a');
  await wait(900);
  assert.equal(s.l.isRunning('a'), true, 'not while its game is open');
  assert.ok(await ended(s, 'a'));
  await wait(50);
  assert.equal(s.starts().length, 1);
  assert.equal(s.said.at(-1).crashed, false);
});

test('a second game waits for an answer in the engine of the first: said, and the first goes on', linux, async () => {
  const s = stage("if (process.argv.includes('b')) process.exit(0); require('node:child_process').spawn('sleep', ['30']); stay()", 'process.exit(9)');
  await s.l.launch('a');
  s.l.heard('a');
  await wait(300);
  await s.l.launch('b');
  assert.ok(await ended(s, 'b'));
  assert.match(s.said.at(-1).error.text, /otro juego abierto/);
  assert.equal(s.l.isRunning('a'), true);
  s.l.stop('a');
  assert.ok(await ended(s, 'a'));
});

test('a hidden engine left waiting by an earlier Havi Hub is closed before a new start', linux, async () => {
  const s = stage('stay()');
  const child = require('node:child_process').spawn(path.join(s.dir, 'engine'), ['--dir', s.dir, '--launch', 'x', '-platform', 'offscreen'], { stdio: 'ignore' });
  assert.ok(await until(() => s.starts().length === 1));
  await wait(300);
  assert.deepEqual(await leftWaiting(s.dir, { ms: 300 }), [child.pid]);
  assert.deepEqual(await leftWaiting(path.join(s.dir, 'other'), { ms: 300 }), []);
  child.kill('SIGKILL');
});

test('what the system counts for a process is read whatever its name', linux, async () => {
  assert.deepEqual(statOf('12 (a (b) c) S 7 1 1 0 -1 0 0 0 0 0 30 12 0 0 20 0 1 0 5'), { comm: 'a (b) c', state: 'S', ppid: 7, cpu: 42 });
  assert.equal(statOf(''), null);
  assert.ok((await sample(process.pid)).io > 0);
  assert.equal(await sample(2 ** 30), null);
  assert.equal(idle({ io: 0, cpu: 0 }, { io: 32, cpu: 1 }, 1), true, 'a blinking cursor');
  assert.equal(idle({ io: 0, cpu: 0 }, { io: 9000, cpu: 1 }, 1), false);
  assert.equal(idle({ io: 0, cpu: 0 }, { io: 0, cpu: 40 }, 1), false);
});
