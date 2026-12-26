// What the terminal shows (src/cli/text.js): names and game lines come from
// outside, so nothing in them may drive the terminal; and the width they take
const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../src/cli/text');
const { clean, width, cut, t, tm, setLanguage, paint } = text;

test('text from outside loses what could drive the terminal', () => {
  assert.equal(clean('a\x1b[2Jb\x07\u202e\nc'), 'ab c');
  assert.equal(clean('\x1b]0;title\x07name'), 'name'); // (the window's title)
  assert.equal(clean('\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\'), 'link');
  assert.equal(clean('\x9b31mred'), 'red'); // (the one-byte form)
  assert.equal(clean('a\tb\r\nc'), 'a b c');
  assert.equal(clean('Cráfteo 日本 🎮'), 'Cráfteo 日本 🎮');
  assert.equal(clean(undefined), '');
});

test('columns, not characters', () => {
  assert.equal(width('Survival'), 8);
  assert.equal(width('日本'), 4);
  assert.equal(width('e\u0301'), 1);
  assert.equal(width('🎮'), 2);
  assert.equal(width('👨‍👩‍👧'), 2);
  assert.equal(width(''), 0);
});

test('cut to a number of columns, never past it', () => {
  assert.equal(cut('Survival', 5), 'Surv…');
  assert.equal(cut('Survival', 8), 'Survival');
  assert.equal(cut('日本語', 4), '日…'); // (half a character can't be shown)
  assert.equal(cut('abc', 0), '');
});

test('the interface\'s own dictionary', async () => {
  const EN = (await import('../src/renderer/lib/i18n-en.js')).default;
  setLanguage('en');
  assert.equal(t('Cámara web'), EN['Cámara web']);
  assert.equal(tm('x', { text: 'Actualizando {name}', vars: { name: 'Sodium' } }), EN['Actualizando {name}'].replace('{name}', 'Sodium'));
  assert.equal(tm('Cámara web'), EN['Cámara web']);
  setLanguage('es');
  assert.equal(t('Hola {name}', { name: 'Ana' }), 'Hola Ana');
  assert.equal(t('Hola {name}'), 'Hola {name}');
  assert.equal(tm(null), '');
});

test('colors only where they are wanted', () => {
  text.setColors(true);
  assert.match(paint('good', 'ok'), /^\x1b\[\d+mok\x1b\[\d+m$/);
  text.setColors(false);
  assert.equal(paint('good', 'ok'), 'ok');
  assert.equal(text.wantsColors({ NO_COLOR: '1', TERM: 'xterm' }, { isTTY: true }), false);
  assert.equal(text.wantsColors({ TERM: 'xterm' }, { isTTY: false }), false);
  assert.equal(text.wantsColors({ TERM: 'dumb' }, { isTTY: true }), false);
  assert.equal(text.wantsColors({ NO_COLOR: '', TERM: 'xterm' }, { isTTY: true }), true); // (empty: not set, no-color.org)
});
