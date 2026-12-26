// The warnings before and after a game (src/shared/playtexts.js): the window
// and the terminal say the same
const test = require('node:test');
const assert = require('node:assert/strict');
const { fill } = require('../src/shared/usertext');
const { PERM_IDS } = require('../src/main/modperms');
const p = require('../src/shared/playtexts');

const t = fill;

test('every permission has its name, its question and its risks', () => {
  for (const id of PERM_IDS) {
    const x = p.permTexts(t, id);
    assert.ok(x.label && x.label !== id, id);
    assert.match(x.title, /^¿Permitir/);
    assert.ok(x.risks.length >= 3, id);
  }
  assert.deepEqual(p.permTexts(t, 'new'), { label: 'new', title: 'new', risks: [] });
});

test('asking for one: who wants it, and then what could go wrong', () => {
  const ask = p.permAsk(t, 'mic', { name: 'pvp', mods: ['A'] });
  assert.equal(ask.title, 'A necesita: Micrófono');
  assert.match(ask.lines.join('\n'), /En "pvp", A quiere usar/);
  assert.equal(p.permAsk(t, 'mic', { name: 'pvp', mods: ['A', 'B'] }).title, '2 mods necesitan: Micrófono');
  const risk = p.permRisk(t, 'mic', { name: 'pvp', mods: ['A', 'B'] });
  assert.equal(risk.title, '¿Permitir el micrófono en este perfil?');
  assert.equal(risk.lines[0], 'Lo usa: A, B.');
  assert.equal(risk.lines.filter((l) => l.startsWith('• ')).length, p.permTexts(t, 'mic').risks.length);
  assert.match(p.permRisk(t, 'mic', { name: 'pvp' }).lines[0], /^Podrán usarlo/);
});

test('why a game could not start', () => {
  const say = (why) => p.failedText(t, 'pvp', why);
  assert.equal(say(null), 'pvp no se pudo iniciar.');
  assert.equal(say({ kind: 'incompatible', accepted: [21], have: 17 }), 'pvp no se pudo iniciar: necesita Java 21 y usa Java 17.');
  assert.match(say({ kind: 'missing' }), /ya no está/);
  assert.match(say({ kind: 'forgeFiles' }), /Forge tuvo que preparar pvp/);
  assert.match(say({ kind: 'vmOption', have: 21, option: '-Xx', removed: ['-Xx'] }), /así que lo quité/);
  assert.match(say({ kind: 'vmOption', have: 21, option: '-Xx', own: true, removed: [] }), /argumentos de Java del perfil/);
  assert.match(say({ kind: 'vmOption', have: 21, option: '-Xx', removed: [] }), /Ajustes → Java y memoria/);
});

test('the signs the mod checks give all have words', () => {
  const signs = p.signTexts(t);
  for (const s of ['netload', 'memload', 'webhook', 'stealer', 'session', 'exec', 'native', 'attach', 'obfuscated', 'blob', 'unreadable']) assert.ok(signs[s], s);
  for (const k of ['changed', 'since', 'suspicious']) assert.ok(p.modCheckTexts(t)[k].title && p.modCheckTexts(t)[k].hint);
});
