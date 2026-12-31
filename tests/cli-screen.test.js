// What is drawn (src/cli/screen.js), on a terminal made for the test
const test = require('node:test');
const assert = require('node:assert/strict');
const { newScreen } = require('../src/cli/screen');
const { width, setColors } = require('../src/cli/text');
const { fakeTerminal } = require('./helpers/screen');

const items = (n, more = '') => Array.from({ length: n }, (_, i) => ({ label: `perfil ${i}${more}`, hint: `1.21.${i} Fabric` }));
const view = (more = {}) => ({ prompt: 'pvp > ', text: '/play s', cursor: 7, menu: null, status: '', question: null, ...more });

test('nothing is wider than the terminal, with names of any length and kind', () => {
  for (const columns of [10, 20, 40, 100]) {
    const T = fakeTerminal({ columns });
    const s = newScreen(T);
    const list = [...items(3), { label: 'n'.repeat(80), hint: 'x' }, { label: '名前'.repeat(20), hint: '👨‍👩‍👧' }];
    s.live(view({ text: `/play ${'á'.repeat(80)}名`, cursor: 87, menu: { items: list, mark: 3 }, status: 's'.repeat(200), prompt: `${'p'.repeat(60)} > ` }));
    assert.ok(
      T.lines().every((l) => width(l) < columns),
      `${columns}\n${T.text()}`,
    );
    assert.ok(T.cursor().x < columns);
    assert.match(T.text(), /…/);
    s.live(view());
    if (columns >= 20) assert.deepEqual(T.lines(), ['pvp > /play s']);
  }
});

test('the cursor is where the person writes', () => {
  const T = fakeTerminal({ columns: 40 });
  const s = newScreen(T);
  s.live(view({ cursor: 5, menu: { items: items(3), mark: 0 }, status: 'x' }));
  assert.equal(T.lines()[T.cursor().y], 'pvp > /play s');
  assert.equal(T.cursor().x, 11);
  // a long line: the part around the cursor
  s.live(view({ text: Array.from({ length: 30 }, (_, i) => `w${i}`).join(' '), cursor: 0 }));
  assert.equal(T.cursor().x, 6);
  assert.match(T.lines()[T.cursor().y], /^pvp > w0 w1/);
  s.live(view({ text: '名'.repeat(60), cursor: 30 }));
  assert.ok(T.cursor().x < 40);
});

test('the list: eight at a time, following the marked one', () => {
  const T = fakeTerminal({ columns: 60 });
  const s = newScreen(T);
  const list = items(20);
  for (const mark of [-1, 0, 7, 8, 19, 3, 0]) {
    s.live(view({ menu: { items: list, mark } }));
    const shown = T.lines().filter((l) => /perfil \d/.test(l));
    assert.equal(shown.length, 8);
    if (mark >= 0) assert.match(shown.filter((l) => l.includes('> ')).join('|'), new RegExp(`^\\s*> perfil ${mark} [^|]*$`));
    else assert.ok(!shown.some((l) => l.includes('> ')));
  }
  const small = fakeTerminal({ columns: 60, rows: 8 });
  newScreen(small).live(view({ menu: { items: list, mark: 0 } }));
  assert.ok(small.lines().length < 8);
});

test('what is said goes above, and the line stays whole below', () => {
  const T = fakeTerminal({ columns: 30 });
  const s = newScreen(T);
  s.live(view({ menu: { items: items(3), mark: 1 }, status: 'Buscando' }));
  const before = T.lines();
  s.print('uno');
  s.print('d'.repeat(70));
  assert.deepEqual(T.lines(), ['uno', 'd'.repeat(30), 'd'.repeat(30), 'd'.repeat(10), ...before]);
  s.clear();
  assert.deepEqual(T.lines(), ['uno', 'd'.repeat(30), 'd'.repeat(30), 'd'.repeat(10)]);
  assert.equal(T.cursor().x, 0);
});

test('made narrower or wider with the list open: nothing of the old one is left', () => {
  for (const [from, to] of [
    [100, 30],
    [30, 100],
    [100, 12],
    [41, 40],
  ]) {
    const T = fakeTerminal({ columns: from, rows: 60 }); // (what has left the screen can't be erased by anyone)
    const s = newScreen(T);
    s.print('above');
    const v = view({ menu: { items: items(5, ' con un nombre bastante largo'), mark: 2 }, status: 'Actualizando un mod de nombre largo' });
    s.live(v);
    T.resize(to);
    s.live(v);
    const fresh = fakeTerminal({ columns: to, rows: 60 });
    const f = newScreen(fresh);
    f.print('above');
    f.live(v);
    assert.equal(T.text(), fresh.text(), `${from} → ${to}`);
    assert.deepEqual(T.cursor(), fresh.cursor());
  }
});

test('a question takes the place of the line', () => {
  const T = fakeTerminal({ columns: 40 });
  const s = newScreen(T);
  s.live(view({ question: { options: [{ label: 'No jugar' }, { label: 'Jugar igual' }], mark: 0 } }));
  assert.match(T.text(), /> No jugar\n\s+Jugar igual/);
  assert.doesNotMatch(T.text(), /\/play/);
  assert.equal(T.cursor().shown, false);
  s.live(view());
  assert.deepEqual(T.lines(), ['pvp > /play s']);
  assert.equal(T.cursor().shown, true);
});

test('what is marked is green, with its hint beside; a long list fits in the terminal', () => {
  const T = fakeTerminal({ columns: 40, rows: 10 });
  const s = newScreen(T);
  const options = Array.from({ length: 30 }, (_, i) => ({ label: `perfil ${i}`, hint: '1.21.8' }));
  setColors(true);
  try {
    s.live(view({ question: { options, mark: 20 } }));
  } finally {
    setColors(false);
  }
  assert.match(T.written, /\x1b\[32m {2}> perfil 20\s+1\.21\.8/);
  assert.ok(T.lines().length <= 9, T.text());
  assert.match(T.text(), /> perfil 20 /);
});

test('drawn again without a change: nothing is written', () => {
  const T = fakeTerminal();
  const s = newScreen(T);
  s.live(view());
  T.written = '';
  s.live(view());
  assert.equal(T.written, '');
});
