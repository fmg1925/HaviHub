// What the game sandbox's Windows helper promises in its source
// (build/helper/havihub-sandbox.c). It is compiled and run on Windows only, in
// CI: relay-test.c and scripts/sandbox-test.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'build', 'helper', 'havihub-sandbox.c'), 'utf8');

test("the helper leaves the game's folder once the game has started, before it opens anything for it", () => {
  const main = source.slice(source.indexOf('int WINAPI WinMain('));
  const started = main.indexOf('CreateProcessW(NULL, cmd');
  const moved = main.indexOf('SetCurrentDirectoryW(sys)');
  assert.ok(started > 0 && moved > started, 'the game starts in its folder');
  assert.ok(moved < main.indexOf('ResumeThread('), 'before the game runs');
  assert.equal(source.match(/SetCurrentDirectoryW\(/g).length, 1);
});

test('the lists of the policy have room for thousands of profiles', () => {
  assert.ok(Number(/^#define MAX_OFF (\d+)$/m.exec(source)[1]) >= 4096);
});
