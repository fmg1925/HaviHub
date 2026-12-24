// Ajustes → Minecraft → Teclas: a key is kept by where it is on the keyboard
// (like Minecraft) and shown with what is printed on it in the person's
// layout (like Minecraft too), not with the US one's symbol.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../src/renderer/lib/keys.js');
// what Chromium's navigator.keyboard.getLayoutMap() gives for each layout
const LATAM = { Backquote: '|', IntlBackslash: '<', Quote: '{', Period: '.', BracketLeft: "'", Slash: '-', Backslash: '}', Comma: ',', Minus: "'", Equal: '¿', Semicolon: 'ñ', BracketRight: '+', KeyQ: 'q', Digit1: '1' };
const SPAIN = { Backquote: 'º', Quote: "'", BracketLeft: '`', Slash: '-', Backslash: 'ç', Minus: "'", Equal: '¡', Semicolon: 'ñ', BracketRight: '+' };
const GERMAN = { Backquote: '^', Minus: 'ß', Equal: "'", KeyY: 'z' };
const US = { Backquote: '`', Quote: "'", Minus: '-' };
const label = (k, name, map, os) => k.keyLabel(`key.keyboard.${name}`, new Map(Object.entries(map)), os);

test('the key left of 1 on a Latin American keyboard shows |, and is still the same key for the game', async () => {
  const k = await load();
  assert.equal(k.keyFromEvent({ code: 'Backquote', key: '|' }), 'key.keyboard.grave.accent');
  assert.equal(label(k, 'grave.accent', LATAM), '|');
  assert.equal(label(k, 'semicolon', LATAM), 'Ñ');
  assert.equal(label(k, 'apostrophe', LATAM), '{');
  assert.equal(label(k, 'backslash', LATAM), '}');
  assert.equal(label(k, 'slash', LATAM), '-');
  assert.equal(label(k, 'equal', LATAM), '¿');
  assert.equal(label(k, 'q', LATAM), 'Q');
  assert.equal(label(k, '1', LATAM), '1');
});

test('the accent key is not mistaken for the apostrophe one', async () => {
  const k = await load();
  assert.deepEqual([label(k, 'left.bracket', LATAM), label(k, 'minus', LATAM)], ['´', "'"]);
  assert.deepEqual([label(k, 'apostrophe', SPAIN), label(k, 'minus', SPAIN)], ['´', "'"]);
  assert.equal(label(k, 'equal', GERMAN), '´');
  assert.equal(label(k, 'apostrophe', US), "'");
});

test('letters that move with the layout, and ones with no single capital', async () => {
  const k = await load();
  assert.equal(label(k, 'y', GERMAN), 'Z');
  assert.equal(label(k, 'minus', GERMAN), 'ß');
});

test('keys that print nothing keep their names, and with no layout known the old labels stay', async () => {
  const k = await load();
  assert.equal(label(k, 'f5', LATAM), 'F5');
  assert.equal(label(k, 'space', LATAM), k.keyLabel('key.keyboard.space'));
  assert.equal(k.keyLabel('key.keyboard.grave.accent'), '`');
  assert.equal(k.keyLabel('key.mouse.left', new Map(Object.entries(LATAM))), k.keyLabel('key.mouse.left'));
});

// GLFW (Minecraft's window library) names it world.1 on Linux and world.2 on Windows
test('the < key is the one the game knows on each system', async () => {
  const k = await load();
  assert.equal(k.keyFromEvent({ code: 'IntlBackslash' }, 'linux'), 'key.keyboard.world.1');
  assert.equal(k.keyFromEvent({ code: 'IntlBackslash' }, 'win32'), 'key.keyboard.world.2');
  assert.equal(label(k, 'world.1', LATAM, 'linux'), '<');
  assert.equal(label(k, 'world.2', LATAM, 'win32'), '<');
});
