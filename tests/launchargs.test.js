// A desktop shortcut of a profile (--launch <id>), with Havi Hub closed or open
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const emitted = [];
const realLoad = Module._load;
Module._load = function load(req, parent, ...rest) {
  if (parent && /launch-args\.js$/.test(parent.filename)) {
    if (req === './tray') return { showWindow() {} };
    if (req === './events') return { emit: (c, p) => emitted.push([c, p]) };
  }
  return realLoad.call(this, req, parent, ...rest);
};
const { launchFromArgs, takePendingLaunch, secondArgs } = require('../src/main/app/launch-args');
Module._load = realLoad;

test('the profile of a shortcut is asked for once', () => {
  assert.equal(launchFromArgs(['havihub']), false);
  assert.equal(launchFromArgs(['havihub', '--launch', 'Año nuevo']), true);
  assert.deepEqual(emitted.pop(), ['app:launch-request', { id: 'Año nuevo' }]);
  assert.equal(takePendingLaunch(), 'Año nuevo');
  assert.equal(takePendingLaunch(), null);
});

test('pressed with Havi Hub open: the same profile, whatever order Chromium leaves the arguments in', () => {
  const seen = ['havihub.exe', '--launch', '--allow-file-access-from-files', '--secure-schemes=havihub', '26.2 Vanilla'];
  assert.equal(launchFromArgs(secondArgs(seen, { argv: ['havihub.exe', '--launch', '26.2 Vanilla'] })), true);
  assert.equal(takePendingLaunch(), '26.2 Vanilla');
  // a copy that says nothing of its own (an older Havi Hub)
  assert.deepEqual(secondArgs(['havihub', 'x.mrpack'], undefined), ['havihub', 'x.mrpack']);
  assert.deepEqual(secondArgs(['havihub', 'x.mrpack'], { argv: 'no' }), ['havihub', 'x.mrpack']);
});
