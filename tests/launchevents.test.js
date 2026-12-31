// What a start that failed means for the engine (src/main/app/events.js): two
// in a row without a known reason undo its last update (engine.js gameFailed)
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const realLoad = Module._load;
const none = { soon() {}, onRunning() {}, onGameEnded() {}, bringToFront() {}, restoreAfterGame() {}, currentMcAssets: () => null };
Module._load = function load(req, parent, ...rest) {
  if (parent && /[\\/]app[\\/]events\.js$/.test(parent.filename) && req !== './state') return none;
  return realLoad.call(this, req, parent, ...rest);
};
test.after(() => (Module._load = realLoad));
const state = require('../src/main/app/state');
const events = require('../src/main/app/events');

test('a start that failed for its Java or its arguments is not held against the engine', () => {
  let failed = 0;
  state.engine = { gameFailed: async () => failed++, gameStarted: async () => {} };
  const end = (why) => events.emit('instance:running', { id: 'a', running: false, failed: true, why });
  end({ kind: 'missing' });
  end({ kind: 'vmOption', option: 'Xmx4G' });
  assert.equal(failed, 0);
  end(null);
  assert.equal(failed, 1);
});
