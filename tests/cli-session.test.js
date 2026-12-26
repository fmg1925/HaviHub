// A terminal's session (src/cli/session.js): the owner of the data, or asking
// the one that is, and what happens when that one goes
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { openSession } = require('../src/cli/session');
const { serve, takeOver } = require('../src/main/app/desk');
const { own, ownerOf } = require('../src/main/app/owner');

const skip = process.platform !== 'linux' && 'the terminal is only for Linux';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-ses-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));
let n = 0;
const folder = () => path.join(work, String(++n)); // (made by the session)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn) {
  for (let i = 0; i < 400; i++) {
    if (await fn()) return;
    await sleep(10);
  }
  assert.fail(`never: ${fn}`);
}

// a core that says who it is
function fakeCore(name, log = []) {
  const listeners = new Set();
  const core = {
    log,
    isBusy: false,
    notice: '',
    emit: (c, p) => listeners.forEach((fn) => fn(c, p)),
    start: async () => (log.push(`start ${name}`), core),
    call: async (method, ...args) => (log.push([method, ...args]), name),
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    busy: () => core.isBusy,
    stop: async () => void log.push(`stop ${name}`),
  };
  return core;
}

test('alone: it is the owner, with a core of its own', { skip }, async () => {
  const dir = folder();
  const core = fakeCore('a');
  core.notice = 'recovered';
  const s = await openSession({ dir, start: core.start });
  assert.equal(s.notice(), 'recovered');
  assert.equal(s.role(), 'owner');
  assert.equal(await s.call('instances.list'), 'a');
  const heard = [];
  const off = s.on('toast', (p) => heard.push(p));
  core.emit('toast', 1);
  off();
  core.emit('toast', 2);
  assert.deepEqual(heard, [1]);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  await s.close();
  assert.deepEqual(core.log, ['start a', ['instances.list'], 'stop a']);
  assert.equal(await ownerOf(dir), null);
});

test('with another one open: it asks that one and starts nothing', { skip }, async () => {
  const dir = folder();
  const a = fakeCore('a');
  const b = fakeCore('b');
  const first = await openSession({ dir, start: a.start });
  const second = await openSession({ dir, start: b.start });
  assert.equal(second.role(), 'client');
  assert.equal(await second.call('tasks.list'), 'a');
  const heard = [];
  second.on('toast', (p) => heard.push(p));
  a.emit('toast', 'hi');
  await until(() => heard.length);
  assert.deepEqual(b.log, []);
  // the first one goes: the second takes its place, and goes on hearing
  await first.close();
  await until(() => second.role() === 'owner');
  assert.equal(await second.call('tasks.list'), 'b');
  b.emit('toast', 'there');
  assert.deepEqual(heard, ['hi', 'there']);
  await second.close();
});

test('the owner is killed: one of two takes its place, and the other asks it', { skip }, async () => {
  const dir = folder();
  fs.mkdirSync(dir);
  const code = `const {own}=require(${JSON.stringify(path.join(__dirname, '../src/main/app/owner'))});const {serve}=require(${JSON.stringify(path.join(__dirname, '../src/main/app/desk'))});
    own(${JSON.stringify(dir)},'window').then(()=>serve({dir:${JSON.stringify(dir)},call:async()=>'window',subscribe:()=>()=>{}})).then(()=>console.log('up'))`;
  const kid = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => kid.stdout.once('data', r));
  const cores = [fakeCore('a'), fakeCore('b')];
  const two = await Promise.all(cores.map((c) => openSession({ dir, start: c.start })));
  assert.deepEqual(
    two.map((s) => s.role()),
    ['client', 'client'],
  );
  assert.equal(await two[0].call('tasks.list'), 'window');
  kid.kill('SIGKILL');
  // (asked for meanwhile: it waits for whoever comes next)
  await until(() => two.some((s) => s.role() === 'owner'));
  const said = await Promise.all(two.map((s) => s.call('tasks.list')));
  assert.equal(said[0], said[1]);
  assert.equal(cores.filter((c) => c.log.includes(`start ${said[0]}`)).length, 1);
  assert.equal(cores.flatMap((c) => c.log).filter((l) => String(l).startsWith('start')).length, 1);
  for (const s of two) await s.close();
});

test('the window opens: the terminal ends what it is doing, stops its core and gives way', { skip }, async () => {
  const dir = folder();
  const core = fakeCore('a');
  let gaveWay = 0;
  const s = await openSession({ dir, start: core.start, onYield: () => gaveWay++ });
  const release = s.hold(); // (a command of several steps: between two of them nothing is running)
  const taking = takeOver(dir);
  await sleep(250);
  assert.equal(gaveWay, 0);
  core.isBusy = true;
  release();
  release(); // (twice is once)
  await sleep(250);
  assert.equal(gaveWay, 0);
  core.isBusy = false;
  const lock = await taking;
  assert.equal(gaveWay, 1);
  assert.equal(core.log.at(-1), 'stop a');
  assert.equal((await ownerOf(dir)).kind, 'window');
  // started again after giving way, it lets the window go first
  lock.release();
  const again = openSession({ dir, start: fakeCore('late').start, after: 'yield' });
  await sleep(300);
  const window = await own(dir, 'window');
  assert.equal(window.owned, true);
  const desk = await serve({ dir, call: async () => 'window', subscribe: () => () => {} });
  const back = await again;
  assert.equal(await back.call('tasks.list'), 'window');
  await back.close();
  desk.close();
  window.release();
});

test('an older window is open: nothing is touched', { skip }, async () => {
  const dir = folder();
  fs.mkdirSync(dir);
  const at = path.join(dir, 's');
  const server = net.createServer(() => {}).listen(at);
  await new Promise((r) => server.once('listening', r));
  fs.symlinkSync(at, path.join(dir, 'SingletonSocket'));
  const core = fakeCore('a');
  await assert.rejects(openSession({ dir, start: core.start, patience: 400 }), { code: 'OLD_WINDOW' });
  assert.deepEqual(core.log, []);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['SingletonSocket', 's']);
  server.close();
});

test('folders with an old name: the window moves them, not the terminal', { skip }, async () => {
  const config = folder();
  fs.mkdirSync(path.join(config, 'havi-hub'), { recursive: true });
  const core = fakeCore('a');
  await assert.rejects(openSession({ dir: path.join(config, 'havihub'), start: core.start }), { code: 'OPEN_WINDOW_FIRST' });
  assert.deepEqual(fs.readdirSync(config), ['havi-hub']);
});

test('the core can not start: said, and the place left free', { skip }, async () => {
  const dir = folder();
  const start = async () => {
    throw Object.assign(new Error('broken settings'), { code: 'SETTINGS' });
  };
  await assert.rejects(openSession({ dir, start }), { code: 'SETTINGS' });
  assert.equal(await ownerOf(dir), null);
});

test('an owner that does not answer: said, instead of waiting for ever', { skip }, async () => {
  const dir = folder();
  fs.mkdirSync(dir);
  const lock = await own(dir, 'window');
  await assert.rejects(openSession({ dir, start: fakeCore('a').start, patience: 300 }), { code: 'NO_ANSWER' });
  lock.release();
});
