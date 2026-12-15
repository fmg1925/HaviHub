// Notes about mods found on this computer (src/main/modreview.js): what a
// recorded game gives each mod, kept in review, dismissed, and the entry
// for Havi Hub's list
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ModReview, notesFromActivity, notesFromSigns, tidyPath, isLocal } = require('../src/main/modreview');
const { cleanNotes } = require('../src/shared/modnotes');

const home = '/home/ana';
const item = (o) => ({ n: 1, bytes: 0, ...o });

test('what a recorded game gives each mod', () => {
  const record = {
    items: [
      // Minecraft's own, this computer and the local network: nothing
      item({ kind: 'net', target: 'sessionserver.mojang.com:443', file: 'a.jar' }),
      item({ kind: 'net', target: 'login.live.com:443', file: 'a.jar' }),
      item({ kind: 'net', target: '192.168.1.20:25565', file: 'a.jar' }),
      item({ kind: 'net', target: '127.0.0.1:8080', file: 'a.jar' }),
      // where updates come from: a note to review, not telemetry
      item({ kind: 'net', target: 'api.modrinth.com:443', file: 'a.jar', n: 2, bytes: 4096 }),
      // a web site: telemetry to review
      item({ kind: 'net', target: 'stats.example.com:443', file: 'a.jar', n: 5, bytes: 2048 }),
      item({ kind: 'net', target: 'game.example.net:25565', file: 'b.jar' }),
      // files: the game's own and the system's are not counted
      item({ kind: 'read', target: '/home/ana/.minecraft/x', place: 'game', file: 'a.jar' }),
      item({ kind: 'read', target: '/usr/lib/libGL.so', place: 'system', file: 'a.jar' }),
      item({ kind: 'read', target: '/home/ana/Documentos/notas.txt', place: 'home', file: 'b.jar' }),
      item({ kind: 'read', target: '/home/ana/.config/google-chrome/Default/Login Data', place: 'home', file: 'b.jar' }),
      item({ kind: 'read', target: '/home/ana/.ssh/id_ed25519', place: 'home', file: 'b.jar' }),
      item({ kind: 'write', target: '/run/media/ana/USB/x.bin', place: 'other', file: 'b.jar' }),
      item({ kind: 'exec', target: '/usr/bin/curl -s https://x', file: 'b.jar' }),
      // nobody's mod (Minecraft or Java): nothing
      item({ kind: 'net', target: 'evil.example.com:443', file: '' }),
      // a host name that isn't one: left out
      item({ kind: 'net', target: '<script>:443', file: 'a.jar' }),
    ],
  };
  const found = notesFromActivity(record, { home });
  const a = found.get('a.jar');
  assert.deepEqual(
    a.map((n) => [n.id, n.kind, n.severity]),
    [
      ['net:api.modrinth.com', 'other', 'info'],
      ['net:stats.example.com', 'telemetry', 'warn'],
    ],
  );
  assert.match(a[1].text.es, /stats\.example\.com durante la partida \(5 veces, 2 KB\)/);
  const b = Object.fromEntries(found.get('b.jar').map((n) => [n.id, n]));
  assert.equal(b['net:game.example.net:25565'].kind, 'other');
  assert.equal(b['exec:curl'].text.es, 'Inició un programa: /usr/bin/curl');
  assert.equal(b['read:sensitive'].kind, 'malware');
  assert.equal(b['read:sensitive'].severity, 'danger');
  assert.match(b['read:sensitive'].text.es, /~\/\.config\/google-chrome\/Default\/Login Data, ~\/\.ssh\/id_ed25519/);
  assert.match(b['read:outside'].text.es, /\(1\), como ~\/Documentos\/notas\.txt/);
  // the person's name doesn't go in the notes
  assert.match(b['write:outside'].text.es, /\/run\/media\/<usuario>\/USB\/x\.bin/);
  for (const n of found.get('b.jar')) assert.doesNotMatch(JSON.stringify(n.text), /ana\b/);
  assert.equal(found.size, 2);
});

// What the first real games found and shouldn't have (3D Skin Layers, C2ME,
// Iris, ModernFix, Sodium): as activity.js now records it
test('the game\'s own files and the system\'s lookups are not notes', () => {
  const found = notesFromActivity(
    {
      items: [
        item({ kind: 'read', target: '/home/ana/.config/havihub/launcher/libraries/com/mojang/minecraft/26.4/minecraft-26.4-client.jar', place: 'system', file: 'iris.jar' }),
        item({ kind: 'read', target: '/home/ana/.config/havihub/launcher/assets/objects/cc/ccd5ac4767ce0a9c71d1dd62f2dc25449789b5dd', place: 'system', file: 'modernfix.jar' }),
        item({ kind: 'write', target: '/home/ana/.cache/JNA/temp/jna9545501881698152565.tmp', place: 'temp', file: 'c2me.jar' }),
        item({ kind: 'exec', target: '/sbin/ldconfig -p', file: 'c2me.jar' }),
        item({ kind: 'exec', target: 'lspci -vmm', file: 'sodium.jar' }),
        item({ kind: 'exec', target: 'ldd --version', file: 'krypton.jar' }),
        item({ kind: 'exec', target: 'id -u', file: 'crashassistant.jar' }),
      ],
    },
    { home },
  );
  assert.equal(found.size, 0);
  // Havi Hub's folder is not by itself where secrets are: its accounts and settings are
  const secrets = notesFromActivity(
    {
      items: [
        item({ kind: 'read', target: '/home/ana/.config/havihub/launcher/accounts.json', place: 'home', file: 'x.jar' }),
        item({ kind: 'read', target: '/home/ana/.config/havihub/config.json', place: 'home', file: 'y.jar' }),
        item({ kind: 'read', target: '/home/ana/.config/havihub/launcher/icons/a.png', place: 'home', file: 'z.jar' }),
      ],
    },
    { home },
  );
  assert.equal(secrets.get('x.jar')[0].kind, 'malware');
  assert.equal(secrets.get('y.jar')[0].kind, 'malware');
  assert.equal(secrets.get('z.jar')[0].id, 'read:outside');
});

test('the code\'s worst signs only, and paths and hosts as they may be shown', () => {
  assert.deepEqual(
    notesFromSigns(['webhook', 'exec', 'obfuscated', 'netload']).map((n) => n.id),
    ['code:webhook', 'code:netload'],
  );
  assert.equal(tidyPath('/home/ana/x', '/home/ana'), '~/x');
  assert.equal(tidyPath('/home/anabel/x', '/home/ana'), '/home/anabel/x');
  assert.equal(tidyPath('C:\\Users\\ana\\x', 'C:\\Users\\ana'), '~\\x');
  for (const h of ['localhost', '10.0.0.2', '172.20.1.1', 'fe80::1', '::1', 'casa.local']) assert.ok(isLocal(h), h);
  for (const h of ['172.32.0.1', '8.8.8.8', 'example.com']) assert.ok(!isLocal(h), h);
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modreview-'));
  const items = [
    { baseName: 'a.jar', name: 'Mod A', modId: 'moda', enabled: true, path: '/nope/a.jar', meta: { provider: 'modrinth', projectId: 'AAAA', slug: 'mod-a' } },
    { baseName: 'b.jar', name: 'Mod B', modId: '', enabled: true, path: '/nope/b.jar', meta: null },
  ];
  const content = { list: async () => ({ items }) };
  let now = 1000;
  const r = new ModReview({ file: path.join(dir, 'mod-review.json'), content, cache: null, home, now: () => now });
  return { dir, r, tick: () => (now += 1000) };
}

test('kept in review across games, dismissed, and the entry for the list', async (t) => {
  const { dir, r, tick } = setup();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const game = { items: [item({ kind: 'net', target: 'stats.example.com:443', file: 'a.jar' }), item({ kind: 'exec', target: 'sh', file: 'b.jar' })] };
  assert.equal(await r.fromActivity('p1', game), 2);
  tick();
  // the same again: nothing new, seen twice
  assert.equal(await r.fromActivity('p1', game), 0);
  let list = await r.list();
  assert.deepEqual(
    list.map((m) => [m.key, m.name, m.notes.length]),
    [
      ['id:moda', 'Mod A', 1],
      ['file:b.jar', 'Mod B', 1],
    ],
  );
  assert.equal(list[0].notes[0].seen, 2);
  assert.deepEqual(list[0].match, { modrinth: ['AAAA', 'mod-a'], modId: ['moda'] });

  // the entry for Havi Hub's list: valid once its source is added
  const entry = await r.entry('id:moda');
  assert.equal(entry.notes[0].evidence, '');
  assert.equal(cleanNotes({ version: 1, mods: [entry] }).mods.length, 1);
  assert.equal(cleanNotes({ version: 1, mods: [{ ...entry, notes: entry.notes.map((n) => ({ ...n, evidence: 'https://x.org' })) }] }).mods[0].notes[0].evidence, 'https://x.org/');

  // dismissed: out of the list, and it stays so when seen again
  await r.setStatus('file:b.jar', null, 'dismissed');
  await r.fromActivity('p1', game);
  list = await r.list();
  assert.deepEqual(
    list.map((m) => m.key),
    ['id:moda'],
  );
  assert.equal((await r.list({ all: true })).length, 2);
  assert.equal(await r.setStatus('file:b.jar', null, 'whatever'), false);

  // kept on disk: another start finds it
  const again = new ModReview({ file: path.join(dir, 'mod-review.json'), content: { list: async () => ({ items: [] }) }, cache: null, home });
  assert.equal((await again.list()).length, 1);
  await again.clear();
  assert.equal((await again.list({ all: true })).length, 0);
});

test('what the first rules found is dropped', async (t) => {
  const { dir, r } = setup();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'mod-review.json'), JSON.stringify({ version: 1, mods: { 'id:iris': { key: 'id:iris', name: 'Iris', match: {}, notes: { 'read:sensitive': { id: 'read:sensitive', kind: 'malware', severity: 'danger', text: { es: 'x' }, status: 'pending' } } } } }));
  assert.deepEqual(await r.list({ all: true }), []);
});

test('a broken file starts empty, and two games ending together are both kept', async (t) => {
  const { dir, r } = setup();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'mod-review.json'), '{broken');
  assert.deepEqual(await r.list(), []);
  await Promise.all([r.fromActivity('p1', { items: [item({ kind: 'net', target: 'one.example.com:443', file: 'a.jar' })] }), r.fromActivity('p2', { items: [item({ kind: 'net', target: 'two.example.com:443', file: 'a.jar' })] })]);
  const fresh = new ModReview({ file: path.join(dir, 'mod-review.json'), content: null, cache: null, home });
  assert.equal((await fresh.list())[0].notes.length, 2);
});

test('a server Havi Hub\'s list explains for a mod is not noted again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modreview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const items = [{ baseName: 'OneConfig.jar', name: 'OneConfig', modId: 'oneconfig', enabled: true, path: '/nope', meta: { provider: 'modrinth', projectId: 'AibBIVmj', slug: 'oneconfig' } }];
  const known = { version: 3, mods: [{ name: 'OneConfig', match: { modrinth: ['aibbivmj'], modId: ['oneconfig'] }, notes: [{ kind: 'other', severity: 'info', text: { es: 'x' }, hosts: ['polyfrost.org'] }] }] };
  const game = { items: [item({ kind: 'net', target: 'data-v2.polyfrost.org:443', file: 'OneConfig.jar' }), item({ kind: 'net', target: 'other.example.com:443', file: 'OneConfig.jar' })] };
  // found before the list explained it: left out of the list
  const before = new ModReview({ file: path.join(dir, 'r.json'), content: { list: async () => ({ items }) }, cache: null, home });
  await before.fromActivity('p', game);
  assert.equal((await before.list())[0].notes.length, 2);
  const r = new ModReview({ file: path.join(dir, 'r.json'), content: { list: async () => ({ items }) }, cache: null, home, known: async () => known });
  assert.deepEqual(
    (await r.list())[0].notes.map((n) => n.id),
    ['net:other.example.com'],
  );
  // and not noted again
  const fresh = new ModReview({ file: path.join(dir, 'r2.json'), content: { list: async () => ({ items }) }, cache: null, home, known: async () => known });
  assert.equal(await fresh.fromActivity('p', game), 1);
});

test('a sign its code no longer gives (a better check) leaves the review', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modreview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jarFile = path.join(dir, 'ca.jar');
  fs.writeFileSync(jarFile, 'x');
  const items = [{ baseName: 'ca.jar', name: 'Crash Assistant', modId: 'crash_assistant', enabled: true, path: jarFile, meta: null }];
  let signs = ['stealer'];
  const cache = { get: async () => ({ signs }) };
  const r = new ModReview({ file: path.join(dir, 'r.json'), content: { list: async () => ({ items }) }, cache, home });
  await r.fromActivity('p', { items: [] });
  assert.deepEqual((await r.list())[0].notes.map((n) => n.id), ['code:stealer']);
  signs = ['exec', 'native'];
  await r.fromActivity('p', { items: [] });
  assert.deepEqual(await r.list(), []);
});

test("a profile's Safety tab: only the notes of the mods it has", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modreview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = { baseName: 'a.jar', name: 'A', modId: 'amod', enabled: true, path: '/nope', meta: null };
  const b = { baseName: 'b-1.0.jar', name: 'B', modId: null, enabled: true, path: '/nope', meta: { provider: 'modrinth', projectId: 'BBBB', slug: 'bmod' } };
  const lists = { p1: [a, b], p2: [a], p3: [{ ...b, baseName: 'b-2.0.jar' }] };
  const content = { list: async (id) => ({ items: lists[id] || [] }) };
  const r = new ModReview({ file: path.join(dir, 'r.json'), content, cache: null, home });
  await r.fromActivity('p1', { items: [item({ kind: 'net', target: 'a.example.com:443', file: 'a.jar' }), item({ kind: 'net', target: 'b.example.com:443', file: 'b-1.0.jar' })] });
  assert.deepEqual((await r.list()).map((m) => m.name), ['A', 'B']);
  assert.deepEqual((await r.list({ profileId: 'p1' })).map((m) => m.name), ['A', 'B']);
  assert.deepEqual((await r.list({ profileId: 'p2' })).map((m) => m.name), ['A']);
  // another version of B (another file), known by its Modrinth project
  assert.deepEqual((await r.list({ profileId: 'p3' })).map((m) => m.name), ['B']);
  assert.deepEqual(await r.list({ profileId: 'empty' }), []);
});

test('a note the person writes: kept with the others, deleted, kept when emptying, exported', async (t) => {
  const { dir, r, tick } = setup();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // a modpack, without a link
  const pack = await r.add({ name: 'Pack', source: 'modrinth', id: 'PaCk1', slug: 'pack', pack: true }, { kind: 'missingMods', severity: 'warn', text: { es: 'Pide bajar mods aparte.', en: '' }, evidence: '' });
  assert.equal(pack.key, 'modrinth:pack1');
  assert.match(pack.id, /^own:/);
  // a mod that already has notes from a game: with them (by its project)
  await r.fromActivity('p1', { items: [item({ kind: 'net', target: 'stats.example.com:443', file: 'a.jar' })] });
  tick();
  const own = await r.add({ name: 'Mod A', source: 'modrinth', id: 'aaaa' }, { kind: 'ads', severity: 'info', text: { es: 'Anuncios.' }, evidence: 'https://x.org/a' });
  assert.equal(own.key, 'id:moda');
  // what can't be a note, or about nothing: not kept
  assert.equal(await r.add({ name: 'X', source: 'modrinth', id: 'x' }, { kind: 'nonsense', text: { es: 'a' } }), null);
  assert.equal(await r.add({ name: 'X' }, { kind: 'ads', text: { es: 'a' } }), null);

  let list = await r.list();
  assert.deepEqual(
    list.map((m) => [m.key, m.notes.map((n) => n.own === true)]),
    [
      ['id:moda', [false, true]],
      ['modrinth:pack1', [true]],
    ],
  );
  assert.equal(list[1].pack, true);

  // the entry: the person's note keeps its link, or goes without one; a
  // game's still needs its source
  assert.deepEqual((await r.entry('modrinth:pack1')).notes, [{ kind: 'missingMods', severity: 'warn', text: { es: 'Pide bajar mods aparte.' } }]);
  const a = await r.entry('id:moda');
  assert.deepEqual(a.notes.map((n) => n.evidence), ['', 'https://x.org/a']);

  // dismissing a whole mod leaves the person's note; emptying too
  await r.setStatus('id:moda', null, 'dismissed');
  assert.deepEqual((await r.list()).find((m) => m.key === 'id:moda').notes.map((n) => n.own), [true]);
  await r.clear();
  list = await r.list({ all: true });
  assert.deepEqual(
    list.map((m) => [m.key, m.notes.length]),
    [
      ['id:moda', 1],
      ['modrinth:pack1', 1],
    ],
  );

  // exported as Havi Hub's list: it reads as one
  const out = await r.exportList();
  const read = cleanNotes(JSON.parse(JSON.stringify(out)));
  assert.equal(read.mods.length, 2);
  assert.equal(read.mods.find((m) => m.name === 'Pack').notes[0].kind, 'missingMods');

  // deleted: only the person's own notes, and the mod goes with its last one
  assert.equal(await r.remove('id:moda', 'net:stats.example.com'), false);
  assert.equal(await r.remove('modrinth:pack1', pack.id), true);
  assert.equal((await r.list({ all: true })).some((m) => m.key === 'modrinth:pack1'), false);
});
