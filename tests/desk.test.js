// The owner's socket (src/main/app/desk.js): what a terminal may ask for,
// what it hears, and the window taking the place of a terminal
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const desks = require('../src/main/app/desk');

const { takeOver, METHODS, CHANNELS } = desks;
// (closed at the end whatever happens: a test that fails must not hang the rest)
const left = [];
const kept =
  (make) =>
  async (...args) => {
    const x = await make(...args);
    left.push(x);
    return x;
  };
const serve = kept(desks.serve);
const connect = kept(desks.connect);
const { own } = require('../src/main/app/owner');
const { UserError } = require('../src/shared/usertext');

const skip = process.platform !== 'linux' && 'the terminal is only for Linux';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-desk-'));
test.after(() => left.forEach((x) => x.close()));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));
let n = 0;
const folder = () => {
  const d = path.join(work, String(++n));
  fs.mkdirSync(d);
  return d;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// an owner whose core is made of these functions
async function owner(methods = {}, more = {}) {
  const dir = folder();
  const listeners = new Set();
  const desk = await serve({ dir, call: (m, ...a) => methods[m](...a), subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)), ...more });
  return { dir, desk, listeners, emit: (c, p) => listeners.forEach((fn) => fn(c, p)) };
}

test('an answer, and an error with all the interface needs to say it', { skip }, async () => {
  const { dir, desk } = await owner({
    'instances.list': async () => ({ instances: [{ id: 'á\n' }] }),
    'instances.launch': async (id, opts) => {
      throw new UserError('{name} tiene que iniciar sesión de nuevo.', { name: id }, { code: 'NEEDS_LOGIN', data: opts });
    },
  });
  const c = await connect(dir);
  assert.deepEqual(await c.call('instances.list'), { instances: [{ id: 'á\n' }] });
  await assert.rejects(c.call('instances.launch', 'pvp', { a: 1 }), (e) => {
    assert.equal(e.code, 'NEEDS_LOGIN');
    assert.equal(e.message, 'pvp tiene que iniciar sesión de nuevo.');
    assert.deepEqual(e.data, { a: 1 });
    assert.deepEqual(e.i18n, { text: '{name} tiene que iniciar sesión de nuevo.', vars: { name: 'pvp' } });
    return true;
  });
  c.close();
  desk.close();
});

test('only what the terminal uses can be asked for', { skip }, async () => {
  assert.deepEqual([...METHODS].sort(), [
    'content.cachedUpdates',
    'content.checkUpdates',
    'content.list',
    'content.update',
    'crash.diagnose',
    'firewall.answer',
    'history.beforeUpdate',
    'instances.get',
    'instances.launch',
    'instances.list',
    'instances.running',
    'instances.stop',
    'logs.read',
    'sandbox.ackMods',
    'sandbox.checkMods',
    'sandbox.setPerm',
    'security.accept',
    'security.check',
    'tasks.cancel',
    'tasks.list',
    'terminal.info',
  ]);
  const asked = [];
  const { dir, desk } = await owner({}, { call: async (m) => asked.push(m) });
  const c = await connect(dir);
  for (const m of ['app.state', 'accounts.list', 'instances.remove', 'app.updateConfig', 'toString', '__proto__', 7]) await assert.rejects(c.call(m), { code: 'NOT_ALLOWED' });
  assert.deepEqual(asked, []);
  c.close();
  desk.close();
});

test('giving a permission answers with nothing of the settings', { skip }, async () => {
  const { dir, desk } = await owner({ 'sandbox.setPerm': async () => ({ curseforgeApiKey: 'secret' }) });
  const c = await connect(dir);
  assert.equal(await c.call('sandbox.setPerm', 'pvp', 'mic', true), true);
  c.close();
  desk.close();
});

test("what happens is told, never the settings (they hold the person's keys)", { skip }, async () => {
  assert.ok(!CHANNELS.has('config:changed') && !CHANNELS.has('accounts:changed'));
  const { dir, desk, emit } = await owner({ 'tasks.list': async () => [] });
  const heard = [];
  const c = await connect(dir, { onEvent: (ch, p) => heard.push([ch, p]) });
  await c.call('tasks.list'); // (from here on it is known to the owner)
  emit('config:changed', { curseforgeApiKey: 'secret' });
  emit('tasks:update', [{ id: 1 }]);
  await c.call('tasks.list');
  assert.deepEqual(heard, [['tasks:update', [{ id: 1 }]]]);
  c.close();
  desk.close();
});

test("the socket is only its owner's, and one left by a crash is replaced", { skip }, async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, 'owner.sock'), '');
  const desk = await serve({ dir, call: async () => 1, subscribe: () => () => {} });
  assert.equal(fs.statSync(path.join(dir, 'owner.sock')).mode & 0o777, 0o600);
  desk.close();
  assert.ok(!fs.existsSync(path.join(dir, 'owner.sock')));
});

test('nonsense ends that connection, and only that one', { skip }, async () => {
  const { dir, desk } = await owner({ 'tasks.list': async () => [] });
  const good = await connect(dir);
  for (const bad of ['{not json}\n', 'null\n', `"${'x'.repeat(1100000)}`]) {
    const s = net.connect(path.join(dir, 'owner.sock'));
    s.on('error', () => {});
    s.write(bad);
    s.resume();
    await new Promise((r) => s.on('close', r));
  }
  assert.deepEqual(await good.call('tasks.list'), []);
  good.close();
  desk.close();
});

test('asked before the core is ready: it waits for it', { skip }, async () => {
  let ready;
  const { dir, desk } = await owner({ 'tasks.list': async () => ['x'] }, { ready: new Promise((r) => (ready = r)) });
  const c = await connect(dir);
  const p = c.call('tasks.list');
  assert.equal(await Promise.race([p, sleep(60).then(() => 'waiting')]), 'waiting');
  ready();
  assert.deepEqual(await p, ['x']);
  c.close();
  desk.close();
});

test('the owner goes: what was asked for fails, and says why', { skip }, async () => {
  const { dir, desk } = await owner({ 'content.update': () => new Promise(() => {}) });
  let gone = 0;
  const c = await connect(dir, { onGone: () => gone++ });
  const p = c.call('content.update', 'x');
  await sleep(20);
  desk.close();
  await assert.rejects(p, { code: 'OWNER_GONE' });
  await assert.rejects(c.call('tasks.list'), { code: 'OWNER_GONE' });
  assert.equal(gone, 1);
});

test('the window takes the place of a terminal once it has ended what it was doing', { skip }, async () => {
  const dir = folder();
  const lock = await own(dir, 'terminal');
  let busy = true;
  const order = [];
  let desk;
  desk = await serve({
    dir,
    call: async () => 1,
    subscribe: () => () => {},
    busy: () => busy,
    onYield: async () => {
      order.push('yield');
      lock.release();
      desk.close();
    },
  });
  let waits = 0;
  const taking = takeOver(dir, { onWait: () => waits++, after: 120 }).then((l) => (order.push('window'), l));
  await sleep(300);
  assert.deepEqual(order, []);
  assert.equal(waits, 1); // (said once)
  busy = false;
  const mine = await taking;
  assert.deepEqual(order, ['yield', 'window']);
  mine.release();
});

test('nothing in the way: the window has it at once, and says nothing, however slow the computer', { skip }, async () => {
  let waits = 0;
  const taking = takeOver(folder(), { onWait: () => waits++, after: 20 });
  const until = Date.now() + 100;
  while (Date.now() < until); // (the whole program held up)
  (await taking).release();
  assert.equal(waits, 0);
});

test('a terminal stopped with Ctrl+Z goes on, so the window can open', { skip }, async (t) => {
  const { spawn } = require('node:child_process');
  const dir = folder();
  const src = (f) => JSON.stringify(path.join(__dirname, '../src/main/app', f));
  const code = `const {own}=require(${src('owner')});const {serve}=require(${src('desk')});const dir=${JSON.stringify(dir)};
    own(dir,'terminal').then(async(l)=>{const d=await serve({dir,call:async()=>1,subscribe:()=>()=>{},busy:()=>false,onYield:async()=>{l.release();d.close();process.exit()}});console.log('up')})`;
  const kid = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => kid.kill('SIGKILL'));
  await new Promise((r) => kid.stdout.once('data', r));
  kid.kill('SIGSTOP');
  await sleep(100);
  const lock = await Promise.race([takeOver(dir), sleep(4000)]);
  assert.ok(lock, 'the window went on waiting');
  lock.release();
});

test('making the socket changes nothing for the files others are making', { skip }, async () => {
  const real = process.umask;
  let changed = 0;
  process.umask = (...a) => (a.length && changed++, real.apply(process, a));
  try {
    const { dir } = await owner();
    assert.equal(fs.statSync(path.join(dir, 'owner.sock')).mode & 0o777, 0o600);
  } finally {
    process.umask = real;
  }
  assert.equal(changed, 0);
});
