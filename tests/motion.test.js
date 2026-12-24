// "Less motion" (src/renderer/lib/motion.js)
const test = require('node:test');
const assert = require('node:assert/strict');

test("less motion when the app's setting or the computer's asks for it", async () => {
  const { wantsLessMotion } = await import('../src/renderer/lib/motion.js');
  assert.equal(wantsLessMotion({ reduceMotion: false }, { matches: false }), false);
  assert.equal(wantsLessMotion({ reduceMotion: true }, { matches: false }), true);
  assert.equal(wantsLessMotion({ reduceMotion: false }, { matches: true }), true);
  assert.equal(wantsLessMotion({ reduceMotion: true }, { matches: true }), true);
  assert.equal(wantsLessMotion(null, null), false); // before the settings are read
});

test('the big picture in Discover goes on only when nobody is on it and motion is fine', async () => {
  const { shouldAdvance } = await import('../src/renderer/lib/motion.js');
  assert.equal(shouldAdvance({ n: 5, held: false, less: false }), true);
  assert.equal(shouldAdvance({ n: 1, held: false, less: false }), false);
  assert.equal(shouldAdvance({ n: 5, held: true, less: false }), false);
  assert.equal(shouldAdvance({ n: 5, held: false, less: true }), false);
});
