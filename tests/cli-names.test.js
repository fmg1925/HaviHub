// Profiles by what is typed (src/cli/names.js): the list helps, and a command
// never acts on a profile that was not named
const test = require('node:test');
const assert = require('node:assert/strict');
const { rank, resolve } = require('../src/cli/names');

const p = (id, name = id, lastLaunch = 0) => ({ id, name, lastLaunch });
const ids = (l) => l.map((i) => i.id);
const list = [p('Survival 1.20.1', 'Survival 1.20.1', 5), p('sky', 'Skyblock', 9), p('Cave Dread', 'Cave Dread', 1), p('c', 'Cráfteo', 2), p('oss', 'Mis cosas', 50)];

test('the ones that start with it first, then the ones that have it', () => {
  assert.deepEqual(ids(rank(list, 's')), ['sky', 'Survival 1.20.1', 'oss']);
  assert.deepEqual(ids(rank(list, 'crafteo')), ['c']);
  assert.deepEqual(ids(rank(list, 'DREAD')), ['Cave Dread']);
  assert.deepEqual(ids(rank(list, 'zzz')), []);
  assert.deepEqual(ids(rank(list, '')), ['oss', 'sky', 'Survival 1.20.1', 'c', 'Cave Dread']); // (the last played first)
});

test('a whole name, whatever its case or accents, or its folder', () => {
  assert.equal(resolve(list, 'survival 1.20.1').found.id, 'Survival 1.20.1');
  assert.equal(resolve(list, '  CRAFTEO ').found.id, 'c');
  assert.equal(resolve(list, 'oss').found.id, 'oss');
});

test('part of a name is never enough: it says which are like it', () => {
  const r = resolve(list, 'surv');
  assert.equal(r.found, undefined);
  assert.deepEqual(ids(r.near), ['Survival 1.20.1']);
  assert.deepEqual(resolve(list, 'nada').near, []);
  assert.deepEqual(ids(resolve(list, 'Survivl 1.20.1').near), ['Survival 1.20.1']); // (a letter missing)
  assert.deepEqual(ids(resolve(list, 'skybolck').near), ['sky']); // (two the other way round)
});

test('two profiles with one name: none is chosen, and the folder tells them apart', () => {
  const two = [p('pvp', 'PvP'), p('pvp-1', 'PvP'), p('x', 'x')];
  assert.deepEqual(ids(resolve(two, 'pvp').same), ['pvp', 'pvp-1']);
  assert.equal(resolve(two, 'pvp-1').found.id, 'pvp-1');
  assert.equal(resolve(two, 'pvp/').found.id, 'pvp'); // (its folder, said so)
  assert.deepEqual(resolve(two, 'nada/').near, []);
  // a name that is another one's folder: the names first
  assert.equal(resolve([p('a', 'b'), p('b', 'c')], 'b').found.id, 'a');
  // the exact one among names that only differ in their case
  assert.equal(resolve([p('1', 'PvP'), p('2', 'pvp')], 'pvp').found.id, '2');
});
