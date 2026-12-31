// The line to write in (src/cli/editor.js): keys in, text and orders out
const test = require('node:test');
const assert = require('node:assert/strict');
const { newEditor, press, marked } = require('../src/cli/editor');
const { suggest } = require('../src/cli/complete');
const { COMMANDS } = require('../src/cli/commands');

const profiles = [
  { id: 'Survival 1.20.1', name: 'Survival 1.20.1', lastLaunch: 5 },
  { id: 'sky', name: 'Skyblock', lastLaunch: 1 },
];
const KEYS = {
  enter: { name: 'return', sequence: '\r' },
  tab: { name: 'tab', sequence: '\t' },
  esc: { name: 'escape', sequence: '\x1b' },
  back: { name: 'backspace', sequence: '\x7f' },
  up: { name: 'up', sequence: '\x1b[A' },
  down: { name: 'down', sequence: '\x1b[B' },
  left: { name: 'left', sequence: '\x1b[D' },
  right: { name: 'right', sequence: '\x1b[C' },
  home: { name: 'home', sequence: '\x1b[H' },
  end: { name: 'end', sequence: '\x1b[F' },
  del: { name: 'delete', sequence: '\x1b[3~' },
  f5: { name: 'f5', sequence: '\x1b[15~' },
};
const ctrl = (name) => ({ name, ctrl: true, sequence: String.fromCharCode(name.charCodeAt(0) - 96) });

// types each part (a text, or a key) and gives what came of the last one
function type(parts, { history = [], state = newEditor({ history }), instances = profiles } = {}) {
  let action = null;
  const send = (key) => ({ state, action } = press(state, key, suggest(state.text, { commands: COMMANDS, instances })));
  for (const p of parts) {
    if (typeof p === 'string') for (const c of Array.from(new Intl.Segmenter().segment(p), (x) => x.segment)) send({ name: c, sequence: c });
    else send(p);
  }
  return { state, action, text: state.text, cursor: state.cursor, mark: marked(state, suggest(state.text, { commands: COMMANDS, instances })) };
}
const { enter, tab, esc, back, up, down, left, right, home, end, del, f5 } = KEYS;

test('Tab completes', () => {
  assert.equal(type(['/p', down, tab]).text, '/play ');
  assert.equal(type(['/play s', tab]).text, '/play Survival 1.20.1');
  assert.equal(type(['/play ', tab]).text, '/play Survival 1.20.1');
  assert.equal(type(['/he', tab]).text, '/help');
  assert.equal(type(['hola', tab]).text, 'hola');
});

test('Enter takes what is marked, and runs it once it is whole', () => {
  assert.deepEqual(type(['/play s', enter]).action, { run: '/play Survival 1.20.1' });
  assert.deepEqual(type(['/play s', down, enter]).action, { run: '/play Skyblock' });
  assert.deepEqual(type(['/play s', esc, enter]).action, { run: '/play s' });
  assert.deepEqual(type(['/pro', enter]).action, { run: '/profile' }); // (it asks which one; Tab goes on to write it)
  assert.deepEqual(type(['/mods', enter]).action, { run: '/mods' });
  assert.deepEqual(type(['/ex', enter]).action, { run: '/exit' });
  const ran = type(['/mods', enter]);
  assert.deepEqual([ran.text, ran.cursor], ['', 0]);
  assert.equal(type([enter]).action, null);
  assert.equal(type(['  ', enter]).action, null);
});

test('the same without the bar', () => {
  assert.equal(type(['pro', tab]).text, 'profile ');
  assert.equal(type(['play s', tab]).text, 'play Survival 1.20.1');
  assert.deepEqual(type(['play s', down, enter]).action, { run: 'play Skyblock' });
  assert.deepEqual(type(['play', enter]).action, { run: 'play' });
  assert.deepEqual(type(['mod', enter]).action, { run: 'mods' });
});

test('no name written: none is marked, and the chosen profile is the one', () => {
  assert.equal(type(['/play ']).mark, -1);
  assert.deepEqual(type(['/play ', enter]).action, { run: '/play' });
  assert.deepEqual(type(['/play', enter]).action, { run: '/play' });
  assert.deepEqual(type(['/play ', down, enter]).action, { run: '/play Survival 1.20.1' });
  assert.deepEqual(type(['/play ', up, enter]).action, { run: '/play Skyblock' });
  assert.equal(type(['/play s']).mark, 0);
});

test('a whole name that several have, or that is the folder of one: never another one', () => {
  const twins = [
    { id: 'pvp', name: 'PvP', lastLaunch: 1 },
    { id: 'pvp-2', name: 'PvP', lastLaunch: 9 },
  ];
  assert.deepEqual(type(['/play pvp', enter], { instances: twins }).action, { run: '/play pvp' }); // (refused, with their folders)
  assert.equal(type(['/play pvp'], { instances: twins }).mark, -1);
  assert.deepEqual(type(['/play pvp', down, enter], { instances: twins }).action, { run: '/play pvp-2/' });
  assert.deepEqual(type(['/play pv', enter], { instances: twins }).action, { run: '/play pvp-2/' });
  const other = [
    { id: 'pvp', name: 'Zed', lastLaunch: 1 },
    { id: 'x', name: 'PvP One', lastLaunch: 9 },
  ];
  assert.deepEqual(type(['/play pvp', enter], { instances: other }).action, { run: '/play Zed' });
});

test('up and down: in the list, going round; without one, what was written before', () => {
  assert.equal(type(['/p', down, down]).mark, 0);
  assert.equal(type(['/p', up]).mark, 1);
  assert.equal(type(['/p', down, 'l']).mark, 0); // (another list: from its first)
  const history = ['/mods', '/play s'];
  assert.equal(type([up], { history }).text, '/play s');
  assert.equal(type([up, up], { history }).text, '/mods'); // (not into the list of "/play s")
  assert.equal(type([up, up, up], { history }).text, '/mods');
  assert.equal(type(['hola', up, up, down, down], { history }).text, 'hola');
  assert.equal(type(['hola', up, up, down, down, down], { history }).text, 'hola');
  assert.deepEqual(type(['/mods', enter, '/mods', enter, '/exit', enter]).state.history, ['/mods', '/exit']);
  assert.deepEqual(history, ['/mods', '/play s']);
});

test('Ctrl+C, Ctrl+D and Esc', () => {
  const c = type(['hola', ctrl('c')]);
  assert.deepEqual([c.text, c.action], ['', null]);
  assert.equal(type([ctrl('c')]).action, 'cancel');
  assert.equal(type([ctrl('d')]).action, 'exit');
  const d = type(['hola', home, ctrl('d')]);
  assert.deepEqual([d.text, d.action], ['ola', null]);
  assert.equal(type([esc]).action, 'back');
  assert.equal(type(['/p', esc]).action, null);
  assert.equal(type(['/p', esc]).mark, -1);
  assert.equal(type(['/p', esc, 'l']).mark, 0);
});

test('Tab opens again a list that was closed', () => {
  const s = type(['/p', esc, tab]);
  assert.deepEqual([s.text, s.mark], ['/p', 0]);
  assert.equal(type(['/p', esc, tab, tab]).text, '/profile ');
});

test('pasting never runs anything', () => {
  const p = type([{ paste: '/play a\n/stop a\n' }]);
  assert.deepEqual([p.text, p.action], ['/play a /stop a', null]);
  assert.equal(type(['/play ', { paste: '\x1b[2Jsky\r\n' }]).text, '/play sky');
  assert.equal(type(['ad', left, { paste: 'bc' }]).text, 'abcd');
});

test('a letter is a whole one, whatever it is made of', () => {
  assert.equal(type(['a👨‍👩‍👧', back]).text, 'a');
  assert.equal(type(['ae\u0301', back]).text, 'a');
  assert.equal(type(['a👨‍👩‍👧b', left, left, 'x']).text, 'ax👨‍👩‍👧b');
  assert.equal(type(['a👨‍👩‍👧b', home, right, del]).text, 'ab');
});

test('the usual keys of a terminal', () => {
  assert.equal(type(['bc', ctrl('a'), 'a', ctrl('e'), 'd']).text, 'abcd');
  assert.equal(type(['uno dos', left, left, left, ctrl('u')]).text, 'dos');
  assert.equal(type(['uno dos', left, left, left, ctrl('k')]).text, 'uno ');
  assert.equal(type(['/play uno dos ', ctrl('w')]).text, '/play uno ');
  assert.equal(type(['bc', home, 'a', end, 'd']).text, 'abcd');
  assert.equal(type(['a', f5, { name: undefined, sequence: '\x1b[200' }, { name: 'x', meta: true, sequence: '\x1bx' }, ctrl('z')]).text, 'a');
  assert.equal(type([back, del, left, right]).text, '');
});
