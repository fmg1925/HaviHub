// Numbers, sizes, addresses and account names as the interface shows them
// (src/renderer/lib/format.js)
const test = require('node:test');
const assert = require('node:assert/strict');

let format;
let setLanguage;
test.before(async () => {
  globalThis.document = { documentElement: {} }; // setLanguage marks the page's language
  ({ setLanguage } = await import('../src/renderer/lib/i18n.js'));
  format = await import('../src/renderer/lib/format.js');
});
test.after(() => delete globalThis.document);

test('sizes and counts are written as the language writes them', () => {
  const { formatSize, formatCount } = format;
  setLanguage('es');
  assert.equal(formatSize(1536), '1,5 KB');
  assert.equal(formatSize(1000), '1000 B');
  assert.equal(formatSize(20 * 1024 ** 3), '20,0 GB');
  assert.deepEqual([0, 950, 1200, 12000, 3456789, 2100000000].map(formatCount), ['0', '950', '1,2K', '12K', '3,5M', '2100M']);
  setLanguage('en');
  assert.equal(formatSize(1536), '1.5 KB');
  assert.deepEqual([950, 1200, 12000, 3456789, 2100000000].map(formatCount), ['950', '1.2K', '12K', '3.5M', '2.1B']);
});

test('a hidden address says neither the name nor the network it is in', () => {
  const { maskIp } = format;
  assert.equal(maskIp('203.0.113.151'), '2**.*.***.151');
  assert.equal(maskIp('203.0.113.151:25570'), '2**.*.***.151:25570');
  assert.equal(maskIp('casa.example.org'), '••••••.org');
  assert.equal(maskIp('play.casa.example.org:25570'), '••••••.org:25570');
  assert.equal(maskIp('casa.example.org.'), '••••••.org');
  assert.equal(maskIp('mi-pc'), '••••••');
  assert.equal(maskIp('2001:db8::1'), '••••••');
  assert.equal(maskIp('[2001:db8::1]:25565'), '••••••:25565');
  assert.equal(maskIp('[2001:db8::1]'), '••••••');
  assert.equal(maskIp(''), '');
});

test('in streamer mode the account has no name', () => {
  const { shownName } = format;
  assert.equal(shownName({ name: 'Steve' }, { privacy: { streamerMode: true } }), '••••••');
  assert.equal(shownName({ name: 'Steve' }, { privacy: {} }), 'Steve');
  assert.equal(shownName({ name: 'Steve' }, null), 'Steve');
  assert.equal(shownName(null, {}), '');
});
