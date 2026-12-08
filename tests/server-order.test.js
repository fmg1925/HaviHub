// The Servers page's order (src/shared/serverOrder.js): the well-known servers
// take their place by players when sorting by players
const test = require('node:test');
const assert = require('node:assert/strict');

const { orderServers } = require('../src/shared/serverOrder');

test('sorted by players, the well-known servers go where their players put them', () => {
  const list = [
    { id: 'a', address: 'a', online: 5000 },
    { id: 'b', address: 'b', online: 900 },
    { id: 'c', address: 'c', online: 10 },
  ];
  const known = [
    { id: 'uc', known: true, address: 'uc' },
    { id: 'hy', known: true, address: 'hy' },
    { id: 'new', known: true, address: 'new' },
  ];
  const pings = { uc: { online: 1700 }, hy: { online: 31900 }, new: null };
  const ids = (l) => l.map((s) => s.id);
  assert.deepEqual(ids(orderServers(list, known, 'online', pings)), ['hy', 'a', 'uc', 'b', 'c', 'new']);
  assert.deepEqual(ids(orderServers(list, known, 'plays', pings)), ['hy', 'a', 'uc', 'b', 'c', 'new']);
  // Relevancia: the well-known ones first, in their own order
  assert.deepEqual(ids(orderServers(list, known, 'relevance', pings)), ['uc', 'hy', 'new', 'a', 'b', 'c']);
  // a server that did not answer counts as not measured
  assert.deepEqual(ids(orderServers(list, [known[0]], 'online', { uc: { error: true } })), ['a', 'b', 'c', 'uc']);
  assert.equal(orderServers(null, known, 'online', pings), null);
});
