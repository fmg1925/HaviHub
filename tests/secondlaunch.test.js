const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

// second-launch.js talks to Electron and the tray through these; here they only record
const relaunched = [];
const spawned = [];
const realLoad = Module._load;
Module._load = function load(req, parent, ...rest) {
  if (parent && /second-launch\.js$/.test(parent.filename)) {
    if (req === 'node:child_process') return { spawn: (...a) => (spawned.push(a), { on() {}, unref() {} }) };
    if (req === 'electron') return { app: { relaunch: (o) => relaunched.push(o) }, dialog: {} };
    if (req === './tray') return { showWindow() {}, uiSpanish: () => true, quitApp() {} };
    if (req === './state') return { win: null };
    if (req === './system') return { selfCommand: () => ({ exe: '/opt/havihub/havihub', preArgs: [] }) };
  }
  return realLoad.call(this, req, parent, ...rest);
};
const { handleSecondLaunch, restart, cancelNewOnQuit, onQuit, texts } = require('../src/main/app/second-launch');
Module._load = realLoad;

const started = () => relaunched.length + spawned.length;

function io(answer) {
  const calls = [];
  return { calls, show: () => calls.push('show'), ask: async (es) => (calls.push(`ask:${es}`), answer), spanish: () => true, quit: () => calls.push('quit') };
}

test('keeping the open one only brings it to the front', async () => {
  const i = io(false);
  assert.strictEqual(await handleSecondLaunch(i), 'stay');
  assert.deepStrictEqual(i.calls, ['show', 'ask:true']);
  onQuit();
  assert.strictEqual(started(), 0);
});

process.env.APPDIR = '/tmp/.mount_gone';
process.env.LD_LIBRARY_PATH = '/tmp/.mount_gone/usr/lib:/usr/lib';

test('closing it quits, and the new one starts only when the quit happens', async () => {
  const i = io(true);
  assert.strictEqual(await handleSecondLaunch(i), 'replace');
  assert.deepStrictEqual(i.calls, ['show', 'ask:true', 'quit']);
  assert.strictEqual(started(), 0, 'not before the app quits');
  onQuit();
  assert.strictEqual(started(), 1);
  onQuit();
  assert.strictEqual(started(), 1, 'only once');
  if (process.platform === 'linux') {
    // not through app.relaunch (its child can't mount an AppImage): a shell that waits for this process
    assert.strictEqual(relaunched.length, 0);
    const [cmd, args, opts] = spawned[0];
    assert.strictEqual(cmd, '/bin/sh');
    assert.deepStrictEqual(args.slice(2), [String(process.pid), '/opt/havihub/havihub']);
    assert.match(args[1], /kill -0/);
    assert.strictEqual(opts.detached, true);
    assert.ok(!('APPIMAGE_EXTRACT_AND_RUN' in opts.env));
    assert.ok(!('APPDIR' in opts.env) && !/\.mount_gone/.test(opts.env.LD_LIBRARY_PATH || ''));
  } else {
    assert.deepStrictEqual(relaunched, [{ execPath: '/opt/havihub/havihub', args: [] }]);
  }
});

test('a quit called off (tasks kept running) leaves no new start waiting', async () => {
  const before = started();
  await handleSecondLaunch(io(true));
  cancelNewOnQuit();
  onQuit();
  assert.strictEqual(started(), before);
});

test('without FUSE, or without Chromium\'s sandbox, the new copy starts the same way', { skip: process.platform !== 'linux' }, () => {
  const mount = process.env.APPDIR;
  process.env.APPDIR = '/tmp/appimage_extracted_0a1b';
  process.argv.push('--no-sandbox');
  restart({ quit() {} });
  onQuit();
  process.argv.pop();
  process.env.APPDIR = mount;
  const [, args, opts] = spawned[spawned.length - 1];
  assert.deepStrictEqual(args.slice(-1), ['--no-sandbox']);
  assert.strictEqual(opts.env.APPIMAGE_EXTRACT_AND_RUN, '1');
});

test('a second question while one is open is ignored', async () => {
  let release;
  const slow = { show() {}, ask: () => new Promise((r) => (release = r)), spanish: () => false, quit() {} };
  const first = handleSecondLaunch(slow);
  assert.strictEqual(await handleSecondLaunch(io(true)), 'busy');
  release(false);
  assert.strictEqual(await first, 'stay');
});

test('the question is in both languages', () => {
  assert.match(texts(true).message, /ya está abierto/);
  assert.match(texts(false).message, /already open/);
  assert.strictEqual(Object.keys(texts(true)).join(), Object.keys(texts(false)).join());
});

test("an update that another program installs: that one is started, and not this copy again", () => {
  const before = started();
  let ran = 0;
  restart({ quit() {}, start: () => ran++ });
  assert.strictEqual(ran, 0);
  onQuit();
  assert.deepStrictEqual([ran, started()], [1, before]);
  // called off: nothing waits
  restart({ quit() {}, start: () => ran++ });
  cancelNewOnQuit();
  onQuit();
  assert.deepStrictEqual([ran, started()], [1, before]);
});
