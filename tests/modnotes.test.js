// Havi Hub's notes about mods (src/shared/mod-notes.json): the list in the
// app, how it is checked and looked up, and the newer copy from GitHub
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('../src/main/util/http');
const { cleanNotes, indexNotes, notesFor, KINDS } = require('../src/shared/modnotes');
const { ModNotes } = require('../src/main/modnotes');
const bundled = require('../src/shared/mod-notes.json');

test('the list in the app: every entry is understood, and every note has its source', () => {
  const list = cleanNotes(bundled);
  assert.ok(list && list.version >= 1);
  assert.equal(list.mods.length, bundled.mods.length, 'no entry is dropped when checked');
  for (const m of bundled.mods) {
    assert.ok(m.name, 'each entry has a name');
    for (const n of m.notes) {
      assert.ok(KINDS.includes(n.kind), `${m.name}: known kind (${n.kind})`);
      assert.match(n.evidence || '', /^https:\/\//, `${m.name}: a note without a source is not accepted`);
      assert.ok(n.text && n.text.es && n.text.en, `${m.name}: Spanish and English text`);
    }
  }
});

test('what is not understood is left out: kinds, links, long text, control characters', () => {
  const list = cleanNotes({
    version: 4,
    mods: [
      { name: 'Bueno', match: { modrinth: 'AbC', modId: ['bueno', ''] }, notes: [{ kind: 'telemetry', severity: 'warn', text: { es: 'a\u0000b\n c', en: 'x'.repeat(2000) }, evidence: 'https://x.org/p' }] },
      { name: 'Raro', match: { modrinth: 'r' }, notes: [{ kind: 'rootkit', text: { es: 'x' } }] },
      { name: 'Sin texto', match: { modrinth: 's' }, notes: [{ kind: 'ads' }] },
      { name: 'Sin match', match: {}, notes: [{ kind: 'ads', text: { es: 'x' } }] },
      { name: 'Enlace', match: { curseforge: 12 }, notes: [{ kind: 'cpu', severity: 'boom', text: { es: 'x' }, evidence: 'javascript:alert(1)' }, { kind: 'memory', text: { en: 'y' }, evidence: 'https://u:p@evil/' }] },
      null,
    ],
  });
  assert.equal(list.version, 4);
  assert.deepEqual(
    list.mods.map((m) => m.name),
    ['Bueno', 'Enlace'],
  );
  const [bueno, enlace] = list.mods;
  assert.deepEqual(bueno.match, { modrinth: ['abc'], modId: ['bueno'] });
  assert.equal(bueno.notes[0].text.es, 'a b c');
  assert.equal(bueno.notes[0].text.en.length, 600);
  assert.equal(enlace.notes[0].severity, 'info');
  assert.equal(enlace.notes[0].evidence, undefined, 'only https links');
  assert.equal(enlace.notes[1].evidence, undefined, 'no names and passwords in links');
  assert.equal(cleanNotes({ mods: 'no' }), null);
  assert.equal(cleanNotes(null), null);
});

test('the notes of a search result and of an installed mod, worst first', () => {
  const idx = indexNotes(
    cleanNotes({
      version: 1,
      mods: [
        { name: 'Essential', match: { modrinth: ['k2ZPuTBm', 'essential'], curseforge: ['546670', 'essential-mod'], modId: ['essential-container'] }, notes: [{ kind: 'cpu', severity: 'info', text: { es: 'c' } }, { kind: 'telemetry', severity: 'warn', text: { es: 't' } }] },
      ],
    }),
  );
  // a search result: by id or slug, on either platform, or on the other one (alsoOn)
  assert.deepEqual(
    notesFor(idx, { source: 'modrinth', id: 'k2ZPuTBm', slug: 'x' }).map((n) => n.kind),
    ['telemetry', 'cpu'],
  );
  assert.equal(notesFor(idx, { source: 'curseforge', id: 546670 }).length, 2);
  assert.equal(notesFor(idx, { source: 'curseforge', id: 1, slug: 'Essential-Mod' }).length, 2);
  assert.equal(notesFor(idx, { source: 'curseforge', id: 1, alsoOn: { source: 'modrinth', id: 'K2ZPUTBM' } }).length, 2);
  // installed: by the platform's metadata, or by the mod's own id in its file
  assert.equal(notesFor(idx, { modId: 'essential-container' }).length, 2);
  assert.equal(notesFor(idx, { modId: 'other', meta: { provider: 'modrinth', projectId: 'k2ZPuTBm' } })[0].mod, 'Essential');
  // the same mod found two ways counts once
  assert.equal(notesFor(idx, { source: 'modrinth', id: 'k2ZPuTBm', modId: 'essential-container' }).length, 2);
  // a modId can't be matched as a platform id, nor the other way round
  assert.equal(notesFor(idx, { source: 'modId', id: 'essential-container' }).length, 0);
  assert.equal(notesFor(idx, { modId: 'k2ZPuTBm' }).length, 0);
  assert.deepEqual(notesFor(idx, { source: 'modrinth', id: 'sodium' }), []);
  assert.deepEqual(notesFor(null, {}), []);
});

function fakeFetch(responses) {
  const calls = [];
  http.setFetch(async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? null : r.body, { status: r.status, headers: r.headers || {} });
  });
  return calls;
}

test('a newer list from GitHub: at most once a day, kept, and only if newer and valid', async (t) => {
  t.after(() => http.setFetch(null));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modnotes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = 1_000_000_000;
  const newer = { version: bundled.version + 1, mods: [{ name: 'Nuevo', match: { modrinth: 'nuevo' }, notes: [{ kind: 'ads', severity: 'warn', text: { es: 'anuncios', en: 'ads' }, evidence: 'https://example.org' }] }] };
  const calls = fakeFetch([{ status: 200, body: JSON.stringify(newer), headers: { etag: '"v2"' } }, { status: 304 }]);

  const a = new ModNotes({ cacheDir: dir, url: 'https://example.invalid/notes.json', now: () => now });
  // the app's own first; the newer one arrives in the background
  assert.equal((await a.get()).version, bundled.version);
  await a.refreshing;
  assert.equal((await a.get()).version, bundled.version + 1);
  assert.equal(calls.length, 1, 'not fetched again the same day');

  // another start, the same day: the kept copy, without fetching
  const b = new ModNotes({ cacheDir: dir, url: 'https://example.invalid/notes.json', now: () => now });
  assert.equal((await b.get()).mods[0].name, 'Nuevo');
  assert.equal(calls.length, 1);

  // a day later: asked again, with the ETag; unchanged (304) keeps it
  now += 25 * 3600 * 1000;
  const c = new ModNotes({ cacheDir: dir, url: 'https://example.invalid/notes.json', now: () => now });
  await c.get();
  await c.refreshing;
  assert.equal(calls[1].headers['If-None-Match'], '"v2"');
  assert.equal((await c.get()).mods[0].name, 'Nuevo');
});

test('what GitHub sends that is older, broken, too big or missing changes nothing', async (t) => {
  t.after(() => http.setFetch(null));
  for (const r of [
    { status: 200, body: JSON.stringify({ version: 0, mods: [] }) },
    { status: 200, body: '{not json' },
    { status: 200, body: JSON.stringify({ hello: 1 }) },
    { status: 200, body: 'x'.repeat(3 * 1024 * 1024) },
    { status: 404, body: 'Not Found' },
    new TypeError('offline'),
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modnotes-'));
    fakeFetch([r, r, r]);
    const n = new ModNotes({ cacheDir: dir, url: 'https://example.invalid/notes.json' });
    await n.get();
    await (n.refreshing || Promise.resolve()).catch(() => {});
    const list = await n.get();
    assert.equal(list.version, bundled.version);
    assert.equal(list.mods.length, bundled.mods.length);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a proposed note for a mod or a modpack is an entry the list accepts', () => {
  const { modEntry } = require('../src/shared/modnotes');
  const pack = JSON.parse(modEntry({ name: 'Pack', source: 'modrinth', id: 'AbC123', slug: 'pack', kind: 'missingMods', severity: 'warn', es: ' Hay que bajar OptiFine aparte. ', en: '', evidence: 'https://modrinth.com/modpack/pack' }));
  assert.deepEqual(pack.match, { modrinth: ['AbC123', 'pack'] });
  assert.deepEqual(pack.notes[0].text, { es: 'Hay que bajar OptiFine aparte.' });
  const list = cleanNotes({ version: 1, mods: [pack] });
  assert.equal(list.mods.length, 1);
  assert.equal(list.mods[0].notes[0].kind, 'missingMods');
  // found for the modpack's project, as Discover and a profile from it ask
  assert.equal(notesFor(indexNotes(list), { source: 'modrinth', id: 'abc123' })[0].kind, 'missingMods');
  const cf = JSON.parse(modEntry({ name: 'X', source: 'curseforge', id: '123', slug: '', modId: 'xmod', kind: 'ads', severity: 'info', es: 'a', evidence: 'https://x.org' }));
  assert.deepEqual(cf.match, { curseforge: ['123'], modId: ['xmod'] });
  // a modpack's note without a link: no empty "evidence", and the list keeps it
  const bare = JSON.parse(modEntry({ name: 'Pack', source: 'modrinth', id: 'AbC123', kind: 'missingMods', severity: 'warn', es: 'Pide bajar mods aparte.', evidence: '  ' }));
  assert.equal('evidence' in bare.notes[0], false);
  const kept = cleanNotes({ version: 1, mods: [bare] });
  assert.equal(kept.mods[0].notes.length, 1);
  assert.equal(kept.mods[0].notes[0].evidence, undefined);
});

test('a modpack that brings mods that are not what it is for (bloated): Fabulously Optimized, by its own list', () => {
  const list = cleanNotes(require('../src/shared/mod-notes.json'));
  const idx = indexNotes(list);
  const fo = notesFor(idx, { source: 'modrinth', id: '1KVo5zza' });
  assert.deepEqual(fo.map((n) => n.kind), ['bloated']);
  assert.equal(fo[0].evidence, 'https://wiki.download.fo/included-mods');
  // the same pack found on CurseForge by its slug
  assert.equal(notesFor(idx, { source: 'curseforge', id: '0', slug: 'fabulously-optimized' })[0].kind, 'bloated');
});
