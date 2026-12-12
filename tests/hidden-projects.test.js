// "No mostrar más" (src/shared/hiddenProjects.js): what is saved, what it hides.
const test = require('node:test');
const assert = require('node:assert/strict');
const { projectKey, hiddenEntry, hiddenKeys, isHidden, withHidden, withoutHidden, MAX_HIDDEN } = require('../src/shared/hiddenProjects.js');

const sodium = { source: 'modrinth', id: 'AANobbMI', title: 'Sodium', type: 'mod', icon: 'https://cdn.modrinth.com/x.png', alsoOn: { source: 'curseforge', id: 394468 } };

test('a hidden project is hidden on both sites', () => {
  const list = withHidden([], sodium, 1);
  assert.deepEqual(list, [{ key: 'modrinth:AANobbMI', alsoOn: 'curseforge:394468', title: 'Sodium', type: 'mod', icon: 'https://cdn.modrinth.com/x.png', at: 1 }]);
  const keys = hiddenKeys(list);
  assert.equal(isHidden(keys, sodium), true);
  assert.equal(isHidden(keys, { source: 'curseforge', id: 394468 }), true);
  // the CurseForge result that knows it is also on Modrinth
  assert.equal(isHidden(keys, { source: 'curseforge', id: 1, alsoOn: { source: 'modrinth', id: 'AANobbMI' } }), true);
  assert.equal(isHidden(keys, { source: 'modrinth', id: 'other' }), false);
});

test('hiding twice keeps one entry; showing again takes it out by either key', () => {
  let list = withHidden([], sodium, 1);
  list = withHidden(list, sodium, 2);
  assert.equal(list.length, 1);
  assert.equal(list[0].at, 2);
  // hidden first from the other site: still one entry
  list = withHidden(list, { source: 'curseforge', id: 394468, title: 'Sodium', alsoOn: { source: 'modrinth', id: 'AANobbMI' } }, 3);
  assert.equal(list.length, 1);
  assert.equal(withoutHidden(list, 'curseforge:394468').length, 0);
  assert.equal(withoutHidden(withHidden([], sodium), 'curseforge:394468').length, 0);
  assert.equal(withoutHidden(withHidden([], sodium), 'modrinth:AANobbMI').length, 0);
});

test('only what is safe is kept: no odd sources, no http icons, short titles', () => {
  assert.equal(projectKey({ source: 'evil', id: 1 }), '');
  assert.equal(hiddenEntry({ source: 'evil', id: 1 }), null);
  assert.deepEqual(withHidden([], { source: 'evil', id: 1 }), []);
  const e = hiddenEntry({ source: 'curseforge', id: 5, title: 'x\n'.repeat(400), icon: 'http://insecure/x.png' });
  assert.equal(e.icon, '');
  assert.ok(e.title.length <= 256 && !e.title.includes('\n'));
  assert.equal(isHidden(new Set(), sodium), false);
  assert.equal(hiddenKeys(null).size, 0);
});

test('the list has a limit', () => {
  let list = [];
  for (let i = 0; i < MAX_HIDDEN + 5; i++) list.push({ key: `curseforge:${i}` });
  list = withHidden(list, sodium);
  assert.equal(list.length, MAX_HIDDEN);
  assert.equal(list[list.length - 1].key, 'modrinth:AANobbMI');
});
