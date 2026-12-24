// What goes into the packages: the options for electron-builder in
// package.json, and the notices the build writes (scripts/build.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test("the AppImage's menu entry doesn't turn off Chromium's sandbox", () => {
  // (without this list electron-builder writes --no-sandbox there; the
  // AppImage's own start script still adds it where the system has no sandbox)
  assert.deepEqual(require('../package.json').build.appImage.executableArgs, []);
});

test("the license of the interface's icons travels with every copy", () => {
  const file = 'scripts/icons/LICENSE-material-symbols.txt';
  assert.ok(fs.readFileSync(path.join(root, 'scripts', 'build.mjs'), 'utf8').includes(`'${file}'`));
  const text = fs.readFileSync(path.join(root, ...file.split('/')), 'utf8');
  assert.match(text, /Apache License\s+Version 2\.0/);
  assert.match(text, /END OF TERMS AND CONDITIONS/);
});
