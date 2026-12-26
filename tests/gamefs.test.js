// util/gamefs.js against a game that is running: a mod can change a folder of
// its game for a link, and back, thousands of times a second, between the
// moment Havi Hub looks at the folder and the moment it uses it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const gamefs = require('../src/main/util/gamefs');

const KIND = process.platform === 'win32' ? 'junction' : 'dir';
const LINUX = { skip: process.platform !== 'linux' && 'the game sandbox where a mod can do this is on Linux' };

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-gamefs-'));
  const game = path.join(base, 'game');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(game, 'logs'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(game, 'logs', 'a.txt'), 'the game');
  fs.writeFileSync(path.join(outside, 'a.txt'), 'PRIVATE, AND LONGER');
  fs.writeFileSync(path.join(outside, 'private.txt'), 'PRIVATE');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, game, outside };
}

// `dir` is the game's folder and a link to `outside` by turns, while fn runs
// again and again for `ms`. Returns how many times it ran.
async function whileSwapping(dir, outside, fn, ms = 1500) {
  const stop = new Int32Array(new SharedArrayBuffer(8));
  const w = new Worker(
    `const fs = require('node:fs');
     const { dir, outside, stop } = require('node:worker_threads').workerData;
     let aside = 0;
     // (Havi Hub may make the folder again while it isn't there: out of the way)
     const move = (from, to) => {
       for (;;) {
         try {
           return fs.renameSync(from, to);
         } catch (e) {
           if (!['EISDIR', 'ENOTDIR', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e;
           fs.renameSync(to, dir + '.aside' + aside++);
         }
       }
     };
     fs.symlinkSync(outside, dir + '.link');
     while (!Atomics.load(stop, 0)) {
       move(dir, dir + '.real');
       move(dir + '.link', dir);
       move(dir, dir + '.link');
       move(dir + '.real', dir);
       Atomics.add(stop, 1, 1);
     }`,
    { eval: true, workerData: { dir, outside, stop } },
  );
  const ended = new Promise((resolve, reject) => w.once('error', reject).once('exit', resolve));
  let n = 0;
  try {
    while (!Atomics.load(stop, 1)) await new Promise((r) => setTimeout(r, 5));
    for (const end = Date.now() + ms; Date.now() < end; n++) await fn();
  } finally {
    Atomics.store(stop, 0, 1);
    await ended;
  }
  assert.ok(Atomics.load(stop, 1) > 100, 'the folder was being changed');
  return n;
}

test('a folder changed for a link while it is read: never a file from outside', LINUX, async (t) => {
  const { game, outside } = setup(t);
  const file = path.join(game, 'logs', 'a.txt');
  let own = 0;
  const leaked = new Set();
  await whileSwapping(path.join(game, 'logs'), outside, async () => {
    const text = await gamefs.readText(game, file);
    if (text === 'the game') own++;
    else if (text !== null) leaked.add(text);
    const st = await gamefs.stat(game, file);
    if (st && st.size !== 8) leaked.add(`the size of one: ${st.size}`);
  });
  assert.deepEqual([...leaked], []);
  assert.ok(own > 0, 'and its own is still read');
});

test('a folder changed for a link while it is listed: never the names of outside', LINUX, async (t) => {
  const { game, outside } = setup(t);
  const names = new Set();
  await whileSwapping(path.join(game, 'logs'), outside, async () => {
    for (const e of await gamefs.readdir(game, path.join(game, 'logs'))) names.add(e.name);
  });
  assert.deepEqual([...names], ['a.txt']);
});

test('a folder changed for a link while it is written to: nothing is put outside', LINUX, async (t) => {
  const { game, outside } = setup(t);
  let written = 0;
  await whileSwapping(path.join(game, 'logs'), outside, () =>
    gamefs.writeFile(game, path.join(game, 'logs', 'new', 'b.json'), 'x').then(
      () => written++,
      () => {},
    ),
  );
  assert.deepEqual(fs.readdirSync(outside).sort(), ['a.txt', 'private.txt']);
  assert.ok(written > 0, 'and its own is still written');
});

test('writing in a folder that is a link to outside makes no folders there', async (t) => {
  const { game, outside } = setup(t);
  fs.symlinkSync(outside, path.join(game, 'config'), KIND);
  await assert.rejects(gamefs.writeFile(game, path.join(game, 'config', 'new', 'deep', 'b.json'), 'x'));
  assert.deepEqual(fs.readdirSync(outside).sort(), ['a.txt', 'private.txt']);
});

test('what is really in the game folder works as always: new folders, a link to another of its folders, a game folder that is a link', async (t) => {
  const { base, game } = setup(t);
  await gamefs.writeFile(game, path.join(game, 'config', 'new', 'b.json'), 'one');
  await gamefs.writeFile(game, path.join(game, 'config', 'new', 'b.json'), 'two');
  assert.deepEqual(fs.readdirSync(path.join(game, 'config', 'new')), ['b.json'], 'no half files left');
  fs.symlinkSync(path.join(game, 'config'), path.join(game, 'conf'), KIND);
  assert.equal(await gamefs.readText(game, path.join(game, 'conf', 'new', 'b.json')), 'two');
  await gamefs.writeFile(game, path.join(game, 'conf', 'c.json'), 'c');
  assert.equal(fs.readFileSync(path.join(game, 'config', 'c.json'), 'utf8'), 'c');
  const linked = path.join(base, 'linked');
  fs.symlinkSync(game, linked, KIND);
  await gamefs.writeFile(linked, path.join(linked, 'options.txt'), 'fov:0');
  assert.equal(await gamefs.readText(linked, path.join(linked, 'options.txt')), 'fov:0');
  assert.deepEqual((await gamefs.readdir(linked, path.join(linked, 'logs'))).map((e) => [e.name, e.isFile()]), [['a.txt', true]]);
  assert.equal((await gamefs.stat(linked, path.join(linked, 'logs', 'a.txt'))).size, 8);
  // a game folder that isn't there yet is made
  const fresh = path.join(base, 'fresh', 'minecraft');
  await gamefs.writeFile(fresh, path.join(fresh, 'options.txt'), 'x');
  assert.equal(fs.readFileSync(path.join(fresh, 'options.txt'), 'utf8'), 'x');
});
