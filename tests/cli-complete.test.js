// The list under the line (src/cli/complete.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { suggest } = require('../src/cli/complete');
const { COMMANDS } = require('../src/cli/commands');
const { resolve } = require('../src/cli/names');

const instances = [
  { id: 'Survival 1.20.1', name: 'Survival 1.20.1', mcVersion: '1.20.1', loader: { name: 'Fabric' }, lastLaunch: 5 },
  { id: 'sky', name: 'Skyblock', mcVersion: '1.20.1', loader: { name: 'Forge' }, lastLaunch: 9 },
  { id: 'bad', name: 'Roto', broken: 'x' },
];
const on = (text, list = instances) => suggest(text, { commands: COMMANDS, instances: list });
const values = (s) => s && s.items.map((i) => i.value);

test('the commands, by how they start', () => {
  assert.deepEqual(
    values(on('/')),
    COMMANDS.map((c) => `/${c.name}`),
  );
  assert.deepEqual(values(on('/p')), ['/profile', '/play']);
  assert.deepEqual(values(on('/PL')), ['/play']);
  assert.ok(on('/').items.every((i) => i.hint));
  assert.deepEqual(values(on('p')), ['profile', 'play']);
  assert.deepEqual(values(on('play sky')), ['Skyblock']);
  for (const x of ['', 'hola', '/zzz', '/help x', ' ', 'hola s']) assert.equal(on(x), null, x);
});

test('the profiles, after a command that takes one', () => {
  assert.deepEqual(values(on('/play s')), ['Skyblock', 'Survival 1.20.1']);
  assert.deepEqual(values(on('/play ')), ['Skyblock', 'Survival 1.20.1', 'Roto']);
  assert.equal(on('/play s').items[0].hint, '1.20.1 Forge');
  assert.match(on('/play roto').items[0].hint, /dañado/);
  assert.deepEqual(values(on('/play survival 1')), ['Survival 1.20.1']);
  assert.equal(on('/play zzz'), null);
  assert.equal(on('/play s', []), null);
});

test('the whole name is first, however recent the others', () => {
  const list = [
    { id: 'a', name: 'pvp viejo', lastLaunch: 9 },
    { id: 'b', name: 'PvP', lastLaunch: 1 },
  ];
  assert.deepEqual(values(on('/play pvp', list)), ['PvP', 'pvp viejo']);
});

test('what is chosen in the list is always that profile, also with names that repeat', () => {
  const list = [
    { id: 'pvp', name: 'PvP', lastLaunch: 1 },
    { id: 'pvp-1', name: 'PvP', lastLaunch: 2 },
    { id: 'PvP-1', name: 'pvp', lastLaunch: 3 },
    { id: 'x', name: 'raro\x1b[2J', lastLaunch: 0 },
    { id: 'y', name: '  ', lastLaunch: 0 },
  ];
  const { items } = on('/play ', list);
  assert.equal(items.length, list.length);
  assert.deepEqual(new Set(items.map((i) => resolve(list, i.value).found?.id)), new Set(list.map((i) => i.id)));
  assert.ok(items.every((i) => !/\x1b/.test(i.value + i.label + i.hint)));
  assert.match(items.find((i) => i.value === 'pvp-1/').hint, /PvP/);
});
