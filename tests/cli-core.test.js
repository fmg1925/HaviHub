// The core without a window (src/cli/core.js), on made-up profiles and the
// stand-in for the internet
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const skip = process.platform !== 'linux' && 'the terminal is only for Linux';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-core-'));
const data = path.join(work, 'PrismLauncher');
const userData = path.join(work, 'userdata');
execFileSync(process.execPath, [path.join(root, 'scripts/make-fixtures.mjs'), data]);
fs.mkdirSync(userData);
const config = path.join(userData, 'config.json');
Object.assign(process.env, {
  HOME: work,
  HAVIHUB_USER_DATA: userData,
  HAVIHUB_PRISM_DIR: data,
  HAVIHUB_PRISM_EXE: path.join(data, 'prismlauncher'),
  HAVIHUB_ENGINE_DIR: path.join(work, 'engine'),
  HAVIHUB_MOCK_NET: path.join(root, 'scripts/mock-net.cjs'),
  HAVIHUB_TEST_CF_KEY: 'test-key',
  HAVIHUB_IMPORT_DIRS: '',
});

// as in dist/cli.js (scripts/build.mjs)
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? require('../src/cli/electron') : load.call(this, req, ...rest);
};
const { startCore } = require('../src/cli/core');
const state = require('../src/main/app/state');
const events = require('../src/main/app/events');
const { keyOf } = require('../src/main/prism/worldpoints');

let core;
const printed = [];
const real = { log: console.log, info: console.info, warn: console.warn, error: console.error };
test.before(async () => {
  if (skip) return;
  // settings that can't be read: said, and nothing written
  fs.mkdirSync(config);
  await assert.rejects(startCore(), (e) => e.code === 'SETTINGS' && e.message.includes(config));
  assert.deepEqual(fs.readdirSync(config), []);
  fs.rmdirSync(config);
  fs.writeFileSync(config, JSON.stringify({ closeOnLaunch: true, language: 'es' }));
  core = await startCore();
});
test.after(async () => {
  if (core) await core.stop();
  Object.assign(console, real);
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  setTimeout(() => process.exit(), 500).unref();
});

test('it answers what the window asks for', { skip }, async () => {
  const { instances } = await core.call('instances.list');
  assert.equal(instances.length, 5);
  assert.ok((await core.call('content.list', '26.2 Vanilla', 'mods')).items.length > 0);
  await assert.rejects(core.call('no.existe'), { code: 'NO_METHOD' });
  const info = await core.call('terminal.info');
  assert.deepEqual(Object.keys(info), ['version', 'language', 'account', 'sandbox', 'preparing', 'closing']);
  assert.equal(info.language, 'es');
  assert.ok(info.account);
  assert.equal(info.sandbox.on, true);
  await assert.rejects(core.call('toString'), { code: 'NO_METHOD' });
});

test('its messages go to the log, never to the terminal', { skip }, () => {
  const out = [process.stdout.write, process.stderr.write];
  process.stdout.write = process.stderr.write = (s) => (printed.push(String(s)), true);
  try {
    console.error('something odd happened');
    console.log('and this');
  } finally {
    [process.stdout.write, process.stderr.write] = out;
  }
  assert.deepEqual(
    printed.filter((s) => /odd|and this/.test(s)),
    [],
  );
  const log = fs.readFileSync(path.join(userData, 'logs', 'havihub.log'), 'utf8');
  assert.match(log, /something odd happened/);
});

test('who listens hears what happens, until it stops listening', { skip }, () => {
  const heard = [];
  const off = core.subscribe((channel, payload) => heard.push([channel, payload]));
  events.emit('toast', { message: 'x' });
  off();
  events.emit('toast', { message: 'y' });
  assert.deepEqual(heard, [['toast', { message: 'x' }]]);
});

test('a game: no window to put away, close or bring back, and no Discord', { skip }, async () => {
  const discord = require('../src/main/app/discord-presence');
  const tray = require('../src/main/app/tray');
  const { app } = require('../src/cli/electron');
  const called = [];
  const before = [discord.onRunning, tray.bringToFront, tray.restoreAfterGame, app.quit];
  discord.onRunning = () => called.push('discord');
  tray.bringToFront = () => called.push('front');
  tray.restoreAfterGame = () => called.push('restore');
  app.quit = () => called.push('quit');
  try {
    const away = require('../src/main/app/away');
    away.expect('26.2 Vanilla', { mayQuit: true });
    await away.go('26.2 Vanilla');
    events.emit('instance:running', { id: '26.2 Vanilla', running: true, preparing: false });
    events.emit('instance:running', { id: '26.2 Vanilla', running: false, failed: true });
    await new Promise((r) => setTimeout(r, 1700)); // (closeOnLaunch quits after 1.5 s)
  } finally {
    [discord.onRunning, tray.bringToFront, tray.restoreAfterGame, app.quit] = before;
  }
  assert.deepEqual(called, []);
});

test('busy: while something downloads or a game is being opened', { skip }, async () => {
  assert.equal(core.busy(), false);
  const { tasks, launcher } = state.services;
  let end;
  const p = tasks.run('x', {}, () => new Promise((r) => (end = r)));
  assert.equal(core.busy(), true);
  await new Promise((r) => setTimeout(r, 10));
  end();
  await p;
  assert.equal(core.busy(), false);
  launcher.starting.add('a');
  assert.equal(core.busy(), true);
  launcher.starting.delete('a');
  launcher.running.set('a', { preparing: true, child: null });
  assert.equal(core.busy(), true);
  launcher.running.get('a').preparing = false; // (open: it goes on by itself)
  assert.equal(core.busy(), false);
  launcher.running.delete('a');
});

test('a game that has just ended: its restore point is there before the core is stopped', { skip, timeout: 20000 }, async () => {
  const id = '26.2 Vanilla';
  const { instances } = await core.call('instances.list');
  const { root: folder } = await state.services.instances.get(id);
  assert.ok(instances.some((i) => i.id === id));
  const game = fs.existsSync(path.join(folder, 'minecraft')) ? 'minecraft' : '.minecraft';
  const world = path.join(folder, game, 'saves', 'Casa');
  fs.mkdirSync(path.join(world, 'region'), { recursive: true });
  fs.writeFileSync(path.join(world, 'region', 'r.0.0.mca'), require('node:crypto').randomBytes(8 * 1024 * 1024));
  events.emit('instance:running', { id, running: true, preparing: false });
  assert.equal(await core.unfinished(), '');
  fs.writeFileSync(path.join(world, 'level.dat'), 'played');
  events.emit('instance:running', { id, running: false, code: 0 });
  assert.equal(await core.unfinished(), 'game');
  assert.equal(core.busy(), true); // (the window does not take the place in the middle either)
  await core.stop();
  assert.equal(await core.unfinished(), '');
  const points = path.join(data, 'havihub-worlds', keyOf(id), keyOf('Casa'), 'points.json');
  assert.equal(JSON.parse(fs.readFileSync(points, 'utf8')).points.length, 1);
});

test('unfinished: a game that another terminal is opening', { skip }, async () => {
  const { launcher } = state.services;
  assert.equal(await core.unfinished(), '');
  launcher.starting.add('a');
  assert.equal(await core.unfinished(), 'others');
  launcher.starting.delete('a');
});

test('unfinished: a game the player quit that has not ended; one that got stuck is closed', { skip }, async (t) => {
  const { launcher } = state.services;
  const before = [launcher.quitting, launcher.closeHung, launcher.closing];
  t.after(() => ([launcher.quitting, launcher.closeHung, launcher.closing] = before));
  let left = ['a'];
  let looked = 0;
  launcher.quitting = async () => left;
  launcher.closeHung = async () => (looked++, (left = []));
  assert.deepEqual((await core.call('terminal.info')).closing, ['a']);
  assert.equal(await core.unfinished(), 'closing');
  assert.equal(looked, 1);
  assert.equal(await core.unfinished(), '');
  // one that can't be closed doesn't keep the terminal for ever
  left = ['a'];
  launcher.closeHung = async () => {
    throw new Error('no');
  };
  assert.equal(await core.unfinished(), 'closing');
  launcher.closing = { every: 10, limit: 0 };
  assert.equal(await core.unfinished(), '');
});
