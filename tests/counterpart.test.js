// The same project on the other site, for a page opened without it
// (src/main/platforms/unified.js counterpart)
const test = require('node:test');
const assert = require('node:assert/strict');
const { Platforms } = require('../src/main/platforms/unified');
const { modrinth } = require('../src/main/platforms/modrinth');
const { curseforge } = require('../src/main/platforms/curseforge');

function platforms(project) {
  const p = new Platforms({ instances: {}, content: {}, tasks: {}, appConfig: { get: () => ({}) }, emit: () => {} });
  p.project = async () => project;
  return p;
}

test('counterpart: the same project on Modrinth, matched as lists match them; remembered', async () => {
  const before = modrinth.search;
  let searches = 0;
  modrinth.search = async ({ query, type }) => {
    searches++;
    assert.deepEqual([query, type], ['Sodium', 'mod']);
    return { hits: [{ id: 'other', title: 'Sodium Extra', slug: 'sodium-extra' }, { id: 'AANobbMI', title: 'Sodium', slug: 'sodium', url: 'https://modrinth.com/mod/sodium' }] };
  };
  try {
    const p = platforms({ source: 'curseforge', id: '394468', title: 'Sodium', slug: 'sodium', type: 'mod' });
    assert.deepEqual(await p.counterpart('curseforge', '394468'), { source: 'modrinth', id: 'AANobbMI', slug: 'sodium', url: 'https://modrinth.com/mod/sodium' });
    await p.counterpart('curseforge', '394468');
    assert.equal(searches, 1);
  } finally {
    modrinth.search = before;
  }
});

test('counterpart: none when only a similar name is there, or CurseForge has no key', async () => {
  const before = modrinth.search;
  modrinth.search = async () => ({ hits: [{ id: 'x', title: 'Sodium Plus', slug: 'sodium-plus' }] });
  const available = curseforge.available;
  curseforge.available = () => false;
  try {
    assert.equal(await platforms({ source: 'curseforge', id: '1', title: 'Sodium', slug: 'sodium', type: 'mod' }).counterpart('curseforge', '1'), null);
    assert.equal(await platforms({ source: 'modrinth', id: 'a', title: 'Sodium', slug: 'sodium', type: 'mod' }).counterpart('modrinth', 'a'), null);
  } finally {
    modrinth.search = before;
    curseforge.available = available;
  }
});
