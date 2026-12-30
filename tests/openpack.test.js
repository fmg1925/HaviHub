const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const Module = require('node:module');

// open-pack.js talks to the window through these; here they only record
const shown = [];
const emitted = [];
const realLoad = Module._load;
Module._load = function load(req, parent, ...rest) {
  if (parent && /open-pack\.js$/.test(parent.filename)) {
    if (req === './tray') return { showWindow: () => shown.push(1) };
    if (req === './events') return { emit: (c, p) => emitted.push([c, p]) };
  }
  return realLoad.call(this, req, parent, ...rest);
};
const { openPackFromArgs, takePendingPack, packArgsForTests } = require('../src/main/app/open-pack');
const packArg = (argv) => packArgsForTests(argv)[0] || null;
Module._load = realLoad;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-openpack-'));
const pack = path.join(dir, 'Mi pack 1.0.mrpack');
fs.writeFileSync(pack, 'PK');

test('the .mrpack among the arguments: a path or a file:// address, only if it is there', () => {
  assert.strictEqual(packArg(['havihub', '--no-sandbox', pack]), pack);
  assert.strictEqual(packArg(['havihub', pathToFileURL(pack).href]), pack);
  assert.strictEqual(packArg(['havihub', path.join(dir, 'missing.mrpack')]), null);
  assert.strictEqual(packArg(['havihub', 'relative.mrpack']), null);
  assert.strictEqual(packArg(['havihub', path.join(dir, 'x.zip')]), null);
  assert.strictEqual(packArg([pack]), null); // the program itself, not an argument
});

test('opening one shows the window, tells the page, and is taken once', () => {
  assert.strictEqual(openPackFromArgs(['havihub', '--launch']), false);
  assert.strictEqual(openPackFromArgs(['havihub', pack]), true);
  assert.strictEqual(shown.length, 1);
  assert.deepStrictEqual(emitted, [['app:open-pack', { path: pack }]]);
  assert.strictEqual(takePendingPack(), pack);
  assert.strictEqual(takePendingPack(), null);
});

test('several opened, also while one is asked about, each wait for their question', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((n) => path.join(dir, `${n}.mrpack`));
  for (const f of [a, b, c]) fs.writeFileSync(f, 'PK');
  assert.strictEqual(openPackFromArgs(['havihub', a, pathToFileURL(b).href]), true);
  openPackFromArgs(['havihub', c]);
  openPackFromArgs(['havihub', c]); // an impatient double click
  assert.deepStrictEqual([1, 2, 3, 4].map(takePendingPack), [a, b, c, null]);
});
