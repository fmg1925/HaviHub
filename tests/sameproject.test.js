// A list of both services that grows a page at a time shows each project once,
// even when its two copies (CurseForge, Modrinth) come on different pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { appendPage } = require('../src/shared/sameProject');
const { isSameProject, mergeResults } = require('../src/main/platforms/unified');

const mr = (id, title, more = {}) => ({ source: 'modrinth', id, title, slug: title.toLowerCase(), author: 'jellysquid', description: `${title} makes the game faster`, ...more });
const cf = (id, title, more = {}) => ({ source: 'curseforge', id, title, slug: title.toLowerCase(), author: 'jellysquid', description: `${title} makes the game faster`, ...more });

test('a project whose other copy is on a later page becomes one entry, which knows both', () => {
  const page1 = [mr('AANobbMI', 'Sodium'), mr('gvQqBUqZ', 'Lithium')];
  const page2 = [cf('394468', 'Sodium', { downloads: 900 }), cf('360438', 'Lithium')];
  const list = appendPage(page1, page2);
  assert.deepEqual(list.map((p) => `${p.source}:${p.id}`), ['modrinth:AANobbMI', 'modrinth:gvQqBUqZ']);
  assert.equal(list[0].alsoOn.source, 'curseforge');
  assert.equal(list[0].alsoOn.id, '394468');
  assert.equal(list[0].downloads, 900);
  // what was shown is not changed in place (React state)
  assert.equal(page1[0].alsoOn, undefined);
});

test('the same entry again, or a copy already known, is not added twice', () => {
  const page1 = [{ ...mr('AANobbMI', 'Sodium'), alsoOn: { source: 'curseforge', id: '394468' } }];
  assert.equal(appendPage(page1, [mr('AANobbMI', 'Sodium'), cf('394468', 'Sodium')]).length, 1);
  // a merged hit whose other copy is the entry shown: the entry learns its copy
  const shown = [mr('AANobbMI', 'Sodium')];
  const list = appendPage(shown, [{ ...cf('394468', 'Sodium'), alsoOn: { source: 'modrinth', id: 'AANobbMI' } }]);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].alsoOn.source, list[0].alsoOn.id], ['curseforge', '394468']);
});

test('different projects with the same name stay apart, and new ones are added in order', () => {
  const other = cf('111', 'Sodium', { author: 'someone-else', slug: 'sodium-extra-stuff', description: 'a texture pack about salt and chemistry' });
  const list = appendPage([mr('AANobbMI', 'Sodium')], [other, cf('222', 'Iris')]);
  assert.deepEqual(list.map((p) => p.id), ['AANobbMI', '111', '222']);
});

test('the search of both services still uses the same matching', () => {
  assert.equal(isSameProject(mr('a', 'Sodium'), cf('b', 'Sodium')), true);
  const merged = mergeResults([mr('a', 'Sodium', { updated: '2026-01-01' })], [cf('b', 'Sodium', { updated: '2026-02-01' })], 'relevance');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'curseforge');
  assert.equal(merged[0].alsoOn.id, 'a');
});
