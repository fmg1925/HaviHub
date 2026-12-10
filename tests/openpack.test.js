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
const { openPackFromArgs, takePendingPack, packArgForTests: packArg } = require('../src/main/app/open-pack');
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
