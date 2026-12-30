// The pages of a search as they come (src/renderer/lib/search.js)
const test = require('node:test');
const assert = require('node:assert/strict');

const hit = (source, id) => ({ source, id, title: `${source} ${id}`, author: id, slug: id });
const first = { hits: [hit('modrinth', 'aa'), hit('curseforge', 'bb')], total: 40, nextOffset: { modrinth: 1, curseforge: 1 }, hasMore: true, errors: {} };

let nextSearch;
let searchDown;
let NO_SEARCH;
test.before(async () => ({ nextSearch, searchDown, NO_SEARCH } = await import('../src/renderer/lib/search.js')));

test('a later page that does not come leaves what was found, and can be asked again', () => {
  const one = nextSearch(NO_SEARCH, first, false);
  assert.equal(one.failed, false);
  const lost = nextSearch(one, null, true);
  assert.deepEqual(lost.results, one.results);
  assert.deepEqual([lost.total, lost.offset, lost.hasMore, lost.failed], [40, one.offset, false, true]);
  // the only service left fails: main counts it as 0 results and no more
  const down = nextSearch(one, { hits: [], total: 0, nextOffset: one.offset, hasMore: false, errors: { modrinth: { code: 'ERROR' } } }, true);
  assert.deepEqual([down.results.length, down.total, down.offset, down.hasMore, down.failed], [2, 40, one.offset, false, true]);
  // asked again, it goes on
  const two = nextSearch(down, { hits: [hit('modrinth', 'cc')], total: 40, nextOffset: { modrinth: 2, curseforge: 1 }, hasMore: false, errors: {} }, true);
  assert.deepEqual([two.results.length, two.failed], [3, false]);
});

test('one service failing while the other goes on is not the end of the list', () => {
  const one = nextSearch(NO_SEARCH, first, false);
  const r = nextSearch(one, { hits: [hit('curseforge', 'cc')], total: 20, nextOffset: { modrinth: 1, curseforge: 2 }, hasMore: true, errors: { modrinth: { code: 'TIMEOUT' } } }, true);
  assert.deepEqual([r.results.length, r.total, r.hasMore, r.failed], [3, 40, true, false]);
});

test('a missing CurseForge key is no failed page, and a first page with no answer is empty, and says so', () => {
  const one = nextSearch(NO_SEARCH, first, false);
  assert.equal(nextSearch(one, { hits: [], total: 1, nextOffset: one.offset, hasMore: false, errors: { curseforge: { code: 'CF_NO_KEY' } } }, true).failed, false);
  assert.deepEqual(nextSearch(one, null, false), { ...NO_SEARCH, results: [], failed: true });
});

test('nobody answering is not a search that finds nothing', () => {
  const empty = (errors) => nextSearch(NO_SEARCH, { hits: [], total: 0, nextOffset: {}, hasMore: false, errors }, false);
  const off = { code: 'ERROR' };
  const key = { code: 'CF_NO_KEY' };
  assert.equal(searchDown(nextSearch(NO_SEARCH, null, false), 'both'), true);
  assert.equal(searchDown(empty({ modrinth: off, curseforge: off }), 'both'), true);
  assert.equal(searchDown(empty({ modrinth: off, curseforge: key }), 'both'), true);
  assert.equal(searchDown(empty({ curseforge: off }), 'curseforge'), true);
  assert.equal(searchDown(empty({ curseforge: off }), 'both'), false, 'the other one answered');
  assert.equal(searchDown(empty({ curseforge: key }), 'curseforge'), false, 'the key has its own notice');
  assert.equal(searchDown(empty({}), 'both'), false);
  assert.equal(searchDown(NO_SEARCH, 'both'), false, 'still asking');
});
