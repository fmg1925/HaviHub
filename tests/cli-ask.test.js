// A question in the middle of one command (src/cli/ask.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { askLine } = require('../src/cli/ask');

const q = {
  title: '¿Cerrar?',
  lines: ['Se pierde lo no guardado'],
  options: [
    { id: 'no', label: 'No' },
    { id: 'yes', label: 'Sí' },
  ],
  def: 'no',
};
function setup(tty = true) {
  const input = Object.assign(new PassThrough(), { isTTY: tty, setRawMode() {} });
  const output = Object.assign(new PassThrough(), { isTTY: tty, columns: 80 });
  let interrupts = 0;
  const stop = new AbortController();
  const said = askLine(q, { input, output, signal: stop.signal, interrupt: () => (interrupts++, stop.abort()) });
  return { input, output, stop, said, interrupts: () => interrupts, shown: () => String(output.read() || '') };
}

test('a number answers; nothing written is the safe one', async () => {
  for (const [typed, id] of [
    ['2\r', 'yes'],
    ['1\r', 'no'],
    [' 2 \r', 'yes'],
    ['\r', 'no'],
  ]) {
    const s = setup();
    s.input.write(typed);
    assert.equal(await s.said, id);
    assert.match(s.shown(), /¿Cerrar\?[\s\S]*Se pierde[\s\S]*1\. No[\s\S]*2\. Sí/);
  }
});

test('something else is asked again, not taken as an answer', async () => {
  const s = setup();
  s.input.write('sí\r');
  s.input.write('3\r');
  s.input.write('2\r');
  assert.equal(await s.said, 'yes');
});

test('Ctrl+C, Ctrl+D, the end of the input or an answer from elsewhere: dismissed, never left waiting', { timeout: 3000 }, async () => {
  const c = setup();
  c.input.write('\x03');
  assert.equal(await c.said, '');
  assert.equal(c.interrupts(), 1);
  const d = setup();
  d.input.write('\x04');
  assert.equal(await d.said, '');
  const e = setup();
  e.input.end();
  assert.equal(await e.said, '');
  const a = setup();
  a.stop.abort();
  assert.equal(await a.said, '');
});

test('no terminal: nobody to ask, and nothing said', async () => {
  const s = setup(false);
  assert.equal(await s.said, null);
  assert.equal(s.shown(), '');
});
