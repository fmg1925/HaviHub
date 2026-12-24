// How long a notice stays (src/renderer/lib/toasts.js)
const test = require('node:test');
const assert = require('node:assert/strict');

test('an error stays longer, and a notice with a button long enough to reach it', async () => {
  const { toastMs, ACTION_MS } = await import('../src/renderer/lib/toasts.js');
  assert.ok(toastMs({ type: 'error' }) > toastMs({ type: 'success' }));
  assert.equal(toastMs({ duration: 3000 }), 3000);
  assert.ok(ACTION_MS >= 10000);
  assert.equal(toastMs({ duration: 3000, action: {} }), ACTION_MS);
  assert.equal(toastMs({ duration: 20000, action: {} }), 20000);
});

test('a notice waits while it is read, and leaves after', async () => {
  const { toastClocks } = await import('../src/renderer/lib/toasts.js');
  let now = 0;
  let timers = [];
  const clocks = {
    set: (fn, ms) => {
      const c = { fn, at: now + ms };
      timers.push(c);
      return c;
    },
    clear: (c) => (timers = timers.filter((x) => x !== c)),
    now: () => now,
  };
  const pass = (ms) => {
    now += ms;
    for (const c of timers.filter((x) => x.at <= now)) {
      timers = timers.filter((x) => x !== c);
      c.fn();
    }
  };
  const gone = [];
  const t = toastClocks((id) => gone.push(id), clocks);
  t.start('a', 5000);
  t.start('b', 5000);
  pass(4500);
  t.hold('a');
  t.hold('a'); // the mouse and the keyboard at once
  pass(60000);
  assert.deepEqual(gone, ['b']);
  // half a second was left: at least two are given
  t.release('a');
  pass(1500);
  assert.deepEqual(gone, ['b']);
  pass(600);
  assert.deepEqual(gone, ['b', 'a']);
  // one closed by hand leaves no clock behind, nor do late signs about it
  t.start('c', 5000);
  t.drop('c');
  t.hold('c');
  t.release('c');
  pass(9000);
  assert.deepEqual(gone, ['b', 'a']);
  assert.equal(timers.length, 0);
});
