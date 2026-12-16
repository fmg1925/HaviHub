// "¿Qué quiero jugar?" (src/shared/wtp.js): the answers to searches, and the
// results in order for them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { INTERESTS, pcFromMemory, searchesFor, rank } = require('../src/shared/wtp');

const hit = (source, id, title, categories, downloads = 1e6, alsoOn) => ({ source, id, title, categories, downloads, ...(alsoOn ? { alsoOn } : {}) });

test('wtp: the computer from its memory', () => {
  assert.equal(pcFromMemory(4096), 'low');
  assert.equal(pcFromMemory(8 * 1024), 'mid');
  assert.equal(pcFromMemory(32 * 1024), 'high');
  assert.equal(pcFromMemory(undefined), 'high');
});

test('wtp: one search per interest, at most three, light packs for a modest computer', () => {
  assert.deepEqual(searchesFor({ interests: ['magic', 'tech'] }).map((s) => s.categories[0]), ['magic', 'technology']);
  assert.equal(searchesFor({ interests: ['magic', 'tech', 'quests', 'hard'] }).length, 3);
  assert.deepEqual(searchesFor({ interests: ['adventure'], pc: 'low' }).map((s) => s.categories[0]), ['adventure', 'lightweight']);
  assert.deepEqual(searchesFor({}).map((s) => s.categories[0]), ['optimization'], 'nothing chosen: packs like the original game');
  assert.ok(searchesFor({ interests: ['nope'] }).every((s) => s.type === 'modpack' && s.sort === 'downloads'));
  for (const i of INTERESTS) assert.ok(i.cat && i.hints.length, i.id);
});

test('wtp: what matches comes first; a heavy pack sinks on a modest computer', () => {
  const hits = [
    hit('curseforge', '1', 'All the Mods 10', ['Kitchen Sink', 'Adventure and RPG'], 9e6),
    hit('modrinth', 'a', 'Small Adventure', ['adventure', 'lightweight'], 2e5),
    hit('modrinth', 'b', 'Fast Only', ['optimization'], 12e6),
  ];
  const low = rank(hits, { interests: ['adventure'], pc: 'low' });
  // a pack with hundreds of mods would not run well there: a light one goes before it
  assert.deepEqual(low.map((h) => h.title), ['Small Adventure', 'Fast Only', 'All the Mods 10']);
  assert.deepEqual(low[0].why, ['adventure', 'light']);
  const high = rank(hits, { interests: ['adventure', 'everything'], pc: 'high' });
  assert.equal(high[0].title, 'All the Mods 10');
  assert.deepEqual(high[0].why, ['adventure', 'everything']);
});

test('wtp: friends, and the same pack from both sites only once', () => {
  const hits = [
    hit('modrinth', 'c', 'Cobblemon', ['adventure', 'multiplayer'], 6e6, { source: 'curseforge', id: '9' }),
    hit('curseforge', '9', 'Cobblemon', ['Adventure and RPG'], 6e6),
    hit('modrinth', 'd', 'Lone Trip', ['adventure'], 7e6),
  ];
  const r = rank(hits, { interests: ['adventure'], friends: true, pc: 'mid' });
  assert.equal(r.length, 2);
  assert.equal(r[0].title, 'Cobblemon');
  assert.ok(r[0].why.includes('friends'));
  assert.deepEqual(rank([null, {}, ...hits.slice(2)], {}).map((h) => h.title), ['Lone Trip']);
});
