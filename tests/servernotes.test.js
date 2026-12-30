// Havi Hub's notes about servers: the list's check, the lookup by address
// or directory page, the directory's own words and the fetched list
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('../src/main/util/http');
const { cleanServerNotes, indexServerNotes, serverNotesFor, serverEntry, hostOf, KINDS } = require('../src/shared/servernotes');
const { ServerNotes } = require('../src/main/modnotes');
const bundled = require('../src/shared/server-notes.json');

const note = (kind, severity = 'warn') => ({ kind, severity, text: { es: kind, en: kind }, evidence: 'https://example.org/proof' });

test("the app's own list is valid", () => {
  const list = cleanServerNotes(bundled);
  assert.ok(list);
  assert.equal(list.servers.length, bundled.servers.length, 'every entry understood');
});

test('only what is understood: kinds, addresses, https sources', () => {
  const list = cleanServerNotes({
    version: 3,
    servers: [
      { name: 'Ok', match: { address: ['Play.Example.NET:25565', 'x', 'bad host!'], modrinth: 'Example' }, notes: [note('payToWin'), note('nonsense'), { kind: 'ads', text: { es: 'a' }, evidence: 'http://insecure' }] },
      { name: 'No match', match: {}, notes: [note('scam')] },
      { name: 'No notes', match: { address: 'a.net' }, notes: [] },
    ],
  });
  assert.equal(list.version, 3);
  assert.equal(list.servers.length, 1);
  const s = list.servers[0];
  assert.deepEqual(s.match, { address: ['play.example.net'], modrinth: ['example'] });
  assert.deepEqual(s.notes.map((n) => n.kind), ['payToWin', 'ads']);
  assert.equal(s.notes[1].evidence, undefined, 'only https sources');
  assert.equal(s.notes[1].severity, 'info');
  assert.equal(cleanServerNotes({ mods: [] }), null);
  assert.ok(KINDS.includes('payToWin'));
});

test('a domain covers its subdomains and ports; an IP only itself; the directory by id or slug', () => {
  const idx = indexServerNotes(
    cleanServerNotes({
      version: 1,
      servers: [
        { name: 'Net', match: { address: 'example.net' }, notes: [note('payToWin'), note('scam', 'danger')] },
        { name: 'Ip', match: { address: '10.0.0.5' }, notes: [note('ads')] },
        { name: 'Dir', match: { modrinth: ['abc123', 'cool-server'] }, notes: [note('gambling')] },
      ],
    }),
  );
  assert.deepEqual(serverNotesFor(idx, { address: 'mc.play.EXAMPLE.net:25566' }).map((n) => n.kind), ['scam', 'payToWin'], 'worst first');
  assert.deepEqual(serverNotesFor(idx, { ip: 'example.net.' }).map((n) => n.kind), ['scam', 'payToWin']);
  assert.deepEqual(serverNotesFor(idx, { address: 'notexample.net' }), []);
  assert.deepEqual(serverNotesFor(idx, { address: 'net' }), []);
  assert.deepEqual(serverNotesFor(idx, { address: '10.0.0.5:25565' }).map((n) => n.kind), ['ads']);
  assert.deepEqual(serverNotesFor(idx, { address: '1.10.0.0.5' }), []);
  assert.deepEqual(serverNotesFor(idx, { id: 'ABC123', address: 'other.org' }).map((n) => n.kind), ['gambling']);
  assert.deepEqual(serverNotesFor(idx, { slug: 'cool-server' }).map((n) => n.kind), ['gambling']);
  assert.deepEqual(serverNotesFor(null, { address: 'example.net' }), []);
});

test("a directory server that says it doesn't check accounts: noted, with its page as the source", () => {
  const s = { address: 'cracked.example', categories: ['survival-mode', 'offline-mode'], url: 'https://modrinth.com/server/cracked' };
  const notes = serverNotesFor(null, s);
  assert.deepEqual(notes.map((n) => [n.kind, n.evidence, n.own]), [['noAuth', 'https://modrinth.com/server/cracked', true]]);
  assert.deepEqual(serverNotesFor(null, { ...s, url: 'javascript:alert(1)' }), []);
  assert.deepEqual(serverNotesFor(null, { ...s, categories: ['survival-mode'] }), []);
  // the list's own note of that kind wins
  const idx = indexServerNotes(cleanServerNotes({ version: 1, servers: [{ name: 'C', match: { address: 'cracked.example' }, notes: [note('noAuth', 'danger')] }] }));
  assert.deepEqual(serverNotesFor(idx, s).map((n) => [n.severity, n.own]), [['danger', undefined]]);
});

test('a proposed entry is one the list accepts', () => {
  const text = serverEntry({ name: 'Mi server', address: 'Play.Mi.Net:25565', slug: 'mi', kind: 'payToWin', severity: 'warn', es: ' Vende kits. ', en: '', evidence: 'https://tienda.mi.net' });
  const entry = JSON.parse(text);
  assert.deepEqual(entry.match, { address: ['play.mi.net'], modrinth: ['mi'] });
  assert.deepEqual(entry.notes[0].text, { es: 'Vende kits.' });
  const list = cleanServerNotes({ version: 1, servers: [entry] });
  assert.equal(list.servers.length, 1);
  assert.equal(hostOf('[::1]:25565'), '::1');
});

test('a newer list of servers from GitHub replaces the one inside the app', async (t) => {
  t.after(() => http.setFetch(null));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servernotes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const newer = { version: bundled.version + 1, servers: [{ name: 'Nuevo', match: { address: 'nuevo.net' }, notes: [note('payToWin')] }] };
  const calls = [];
  http.setFetch(async (url) => {
    calls.push(url);
    return new Response(JSON.stringify(newer), { status: 200 });
  });
  let told = 0;
  const a = new ServerNotes({ cacheDir: dir, url: 'https://example.invalid/servers.json', onChange: () => told++ });
  assert.equal((await a.get()).version, bundled.version);
  await a.refreshing;
  assert.equal(told, 1, 'the page asks again: it had the one before');
  assert.equal((await a.get()).servers[0].name, 'Nuevo');
  assert.ok(fs.existsSync(path.join(dir, 'server-notes.json')));
  assert.deepEqual(calls, ['https://example.invalid/servers.json']);
  // a list of mods is not a list of servers
  http.setFetch(async () => new Response(JSON.stringify({ version: 99, mods: [] }), { status: 200 }));
  const b = new ServerNotes({ cacheDir: fs.mkdtempSync(path.join(dir, 'b-')), url: 'https://example.invalid/servers.json', onChange: () => told++ });
  await b.get();
  await b.refreshing.catch(() => {});
  assert.equal((await b.get()).version, bundled.version);
  assert.equal(told, 1);
});
