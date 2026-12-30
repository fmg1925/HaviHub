// The list on screen hears of files moved in or out by the file manager
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const folderwatch = require('../src/main/util/folderwatch');

function setup(t) {
  // (its real name: on macOS and Windows the temporary folder can have another)
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hh-watch-')));
  const root = path.join(base, 'instances', 'A');
  const game = path.join(root, 'minecraft');
  fs.mkdirSync(game, { recursive: true });
  t.after(() => {
    folderwatch.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });
  const c = { base, root, game, mods: path.join(game, 'mods'), n: 0 };
  c.watch = (opts, dirs = [c.mods]) => folderwatch.watch({ root, game, dirs }, () => c.n++, { wait: 60, most: 400, ...opts });
  c.heard = async (n = c.n + 1) => {
    for (let i = 0; i < 100 && c.n < n; i++) await sleep(20);
    return c.n >= n;
  };
  return c;
}

test('files moved in, a folder made meanwhile, and only what matters', async (t) => {
  const c = setup(t);
  c.watch();
  await sleep(50);
  fs.writeFileSync(path.join(c.game, 'options.txt'), 'x');
  fs.mkdirSync(path.join(c.game, 'logs'));
  await sleep(300);
  assert.equal(c.n, 0);
  fs.mkdirSync(c.mods);
  assert.ok(await c.heard(1), 'the folder of the list appears');
  for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(c.mods, `${i}.jar`), 'x');
  assert.ok(await c.heard(2), 'and what goes in it');
  await sleep(200);
  assert.ok(c.n <= 4, `many files are few changes (${c.n})`);
  let was = c.n;
  fs.writeFileSync(path.join(c.mods, 'x.jar.part'), 'x');
  fs.mkdirSync(path.join(c.mods, '.index'));
  await sleep(300);
  if (process.platform === 'linux') assert.equal(c.n, was);
  was = c.n;
  fs.rmSync(path.join(c.mods, '3.jar'));
  assert.ok(await c.heard(was + 1), 'one that goes');
  was = c.n;
  fs.writeFileSync(path.join(c.root, 'perdido.jar'), 'x');
  assert.ok(await c.heard(was + 1), 'a mod left next to the folders');
});

test('one list at a time, and none after stop', async (t) => {
  const c = setup(t);
  fs.mkdirSync(c.mods);
  const real = fs.watch;
  let open = 0;
  t.mock.method(fs, 'watch', (...a) => {
    const w = real(...a);
    open++;
    const close = w.close.bind(w);
    let closed = false;
    w.close = () => {
      if (!closed) open--;
      closed = true;
      close();
    };
    return w;
  });
  c.watch();
  const each = open;
  assert.ok(each > 0);
  for (let i = 0; i < 5; i++) c.watch();
  assert.equal(open, each);
  fs.writeFileSync(path.join(c.mods, 'a.jar'), 'x');
  assert.ok(await c.heard());
  assert.equal(open, each, 'nor after a change');
  // one that was about to be said is not said after stop
  fs.writeFileSync(path.join(c.mods, 'b.jar'), 'x');
  await sleep(20);
  const was = c.n;
  folderwatch.stop();
  assert.equal(open, 0);
  await sleep(200);
  assert.equal(c.n, was);
});

test('on Windows only the folder that holds the profiles is open, so they can be renamed and deleted', async (t) => {
  const c = setup(t);
  const calls = [];
  let say;
  t.mock.method(fs, 'watch', (dir, opts, fn) => {
    calls.push([dir, opts.recursive]);
    say = fn;
    return { on() {}, close() {} };
  });
  c.watch({ platform: 'win32' });
  assert.deepEqual(calls, [[path.join(c.base, 'instances'), true]]);
  for (const other of [['B', 'minecraft', 'mods', 'x.jar'], ['A', 'minecraft', 'logs', 'latest.log'], ['A', 'minecraft', 'saves', 'W', 'x.jar'], ['A', 'instance.cfg']]) say('change', path.join(...other));
  await sleep(150);
  assert.equal(c.n, 0);
  say('rename', path.join('a', 'Minecraft', 'MODS', 'x.jar'));
  assert.ok(await c.heard(1));
  say('rename', null);
  assert.ok(await c.heard(2));
  assert.equal(calls.length, 1);
});

test('folders that can not be watched are no error', (t) => {
  const c = setup(t);
  t.mock.method(fs, 'watch', () => {
    throw Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' });
  });
  c.watch();
  assert.equal(folderwatch.watching(), 0);
});
