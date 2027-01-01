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

test('streamer mode hides the account also in the name of the skin kept with it', () => {
  const { shownSkinName } = format;
  const accounts = [{ name: 'Lucho_99' }];
  const on = { privacy: { streamerMode: true } };
  assert.equal(shownSkinName('Lucho_99', accounts, on), '••••••');
  assert.equal(shownSkinName('lucho_99 (2)', accounts, on), '••••••');
  assert.equal(shownSkinName('Astronauta', accounts, on), 'Astronauta');
  assert.equal(shownSkinName('Lucho_99', accounts, { privacy: {} }), 'Lucho_99');
});

test('a server saved with no name does not show its address as its name', () => {
  const { maskServerName } = format;
  assert.equal(maskServerName('203.0.113.151:25570', '203.0.113.151:25570'), '2**.*.***.151:25570');
  assert.equal(maskServerName('Ana 203.0.113.151', '203.0.113.151:25570'), '2**.*.***.151:25570');
  assert.equal(maskServerName('Casa.Example.org', 'casa.example.org'), '••••••.org');
  assert.equal(maskServerName('2001:db8::1', '2001:db8::1'), '••••••');
  assert.equal(maskServerName('Casa de Ana', '203.0.113.151'), 'Casa de Ana');
  assert.equal(maskServerName('Minecraft Server', ''), 'Minecraft Server');
});

test('in streamer mode the account has no name', () => {
  const { shownName } = format;
  assert.equal(shownName({ name: 'Steve' }, { privacy: { streamerMode: true } }), '••••••');
  assert.equal(shownName({ name: 'Steve' }, { privacy: {} }), 'Steve');
  assert.equal(shownName({ name: 'Steve' }, null), 'Steve');
  assert.equal(shownName(null, {}), '');
});

test('a phrase that ends with a time has one dot, not two', async () => {
  const { t } = await import('../src/renderer/lib/i18n.js');
  const { formatDateTime } = format;
  setLanguage('es');
  const at = new Date(2026, 11, 25, 21, 12).getTime();
  assert.match(formatDateTime(at), /p\.\sm\.$/);
  assert.match(t('"{world}" volvió al {when}.', { world: 'Mi mundo', when: formatDateTime(at) }), /p\.\sm\.$/);
  assert.equal(t('{name} queda como estaba el {date}. Puedes deshacerlo.', { name: 'A', date: '9:12 p. m.' }), 'A queda como estaba el 9:12 p. m. Puedes deshacerlo.');
  assert.equal(t('Ya está: {name}.', { name: 'Sodium' }), 'Ya está: Sodium.');
  assert.equal(t('{name}...', { name: 'Inc.' }), 'Inc....'); // (three dots are not the end of a phrase)
});

test('the time of a screenshot is the same in the list and in its viewer', () => {
  const { formatTime, formatDateTime } = format;
  const at = new Date(2026, 11, 25, 17, 36).getTime();
  for (const l of ['es', 'en']) {
    setLanguage(l);
    assert.ok(formatDateTime(at).endsWith(formatTime(at)), `${formatDateTime(at)} | ${formatTime(at)}`);
  }
  setLanguage('es');
});

test('what changed since a point of the history is counted right', async () => {
  const { changesLabel } = format;
  const none = { added: [], removed: [], changed: [], disabled: [], enabled: [], settings: 0 };
  setLanguage('es');
  assert.equal(changesLabel(none), 'Sin cambios');
  assert.equal(changesLabel({ ...none, added: ['a'], settings: 1 }), '1 agregado · 1 archivo de ajustes');
  assert.equal(changesLabel({ added: ['a', 'b'], removed: ['a'], changed: ['a'], disabled: ['a'], enabled: ['a'], settings: 2 }), '2 agregados · 1 quitado · 1 cambiado · 1 desactivado · 1 activado · 2 archivos de ajustes');
  setLanguage('en');
  assert.equal(changesLabel({ ...none, added: ['a'], settings: 1 }), '1 added · 1 settings file');
  setLanguage('es');
});

test("Modrinth's and CurseForge's categories are in the interface's language", async () => {
  const { projectCategory } = await import('../src/renderer/lib/project-categories.js');
  setLanguage('es');
  assert.deepEqual(['adventure', 'kitchen-sink', 'game-mechanics', 'Adventure and RPG', 'Armor, Tools, and Weapons', 'World Gen'].map(projectCategory), ['Aventura', 'De todo un poco', 'Mecánicas de juego', 'Aventura y RPG', 'Armaduras, herramientas y armas', 'Generación de mundos']);
  assert.equal(projectCategory('Something New'), 'Something New');
  assert.equal(projectCategory('something-new'), 'Something new');
  assert.equal(projectCategory('constructor'), 'Constructor');
  setLanguage('en');
  assert.deepEqual(['adventure', 'kitchen-sink', 'Adventure and RPG'].map(projectCategory), ['adventure', 'kitchen-sink', 'Adventure and RPG']);
  setLanguage('es');
});

test('the name offered for a copy is another one, also when it is long', () => {
  const { copyName } = format;
  setLanguage('es');
  assert.equal(copyName('Vanilla'), 'Vanilla (copia)');
  for (const long of ['A'.repeat(64), '🙂'.repeat(64)]) {
    const name = copyName(long);
    assert.equal(Array.from(name).length, 64);
    assert.ok(name.endsWith(' (copia)') && name.startsWith(long.slice(0, 20)), name);
  }
  setLanguage('en');
  assert.notEqual(copyName('A'.repeat(64)), 'A'.repeat(64));
});
