// The export for Havi Hub's lists (src/main/listexport.js) and the notes
// about servers the person writes (src/main/serverreview.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildExport } = require('../src/main/listexport');
const { ServerReview } = require('../src/main/serverreview');
const { cleanServerNotes, indexServerNotes, serverNotesFor } = require('../src/shared/servernotes');

test('notes about servers the person writes: kept, copied, exported as the list, deleted', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'serverreview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = new ServerReview({ file: path.join(dir, 'server-review.json'), now: () => 5000 });
  const a = await r.add({ name: 'Ejemplo', address: 'Play.Example.net:25565' }, { kind: 'payToWin', severity: 'warn', text: { es: 'Vende kits.' }, evidence: 'https://example.net/store' });
  assert.equal(a.key, 'address:play.example.net');
  // a second note of the same server: with the first
  const b = await r.add({ name: 'Ejemplo', address: 'play.example.net' }, { kind: 'gambling', severity: 'warn', text: { es: 'Cajas.' } });
  assert.equal(b.key, a.key);
  assert.notEqual(b.id, a.id);
  // what can't be a note, or about no server: not kept
  assert.equal(await r.add({ name: 'X', address: 'x.net' }, { kind: 'nonsense', text: { es: 'a' } }), null);
  assert.equal(await r.add({ name: 'X' }, { kind: 'ads', text: { es: 'a' } }), null);
  await r.setStatus(a.key, a.id, 'copied');
  const list = await r.list();
  assert.deepEqual(
    list.map((s) => [s.key, s.notes.map((n) => n.status)]),
    [['address:play.example.net', ['copied', 'pending']]],
  );
  // exported as Havi Hub's list: it reads as one, and finds the server
  const out = cleanServerNotes(JSON.parse(JSON.stringify(await r.exportList())));
  assert.equal(out.servers.length, 1);
  assert.deepEqual(
    serverNotesFor(indexServerNotes(out), { address: 'mc.play.example.net' }).map((n) => n.kind),
    ['payToWin', 'gambling'],
  );
  // kept on disk; deleted, and the server goes with its last note
  const again = new ServerReview({ file: path.join(dir, 'server-review.json') });
  assert.equal((await again.list()).length, 1);
  assert.equal(await again.remove(a.key, a.id), true);
  assert.equal(await again.remove(a.key, b.id), true);
  assert.deepEqual(await again.list(), []);
});

test('the export: notes, every mod once with its code and what it did, the modpacks; nothing that says who you are', async (t) => {
  const home = '/home/ana';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'listexport-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jar = (name, text) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, text);
    return { p, sha1: crypto.createHash('sha1').update(text).digest('hex') };
  };
  const a = jar('a.jar', 'mod a');
  const b = jar('b.jar', 'mod b');
  const mods = {
    p1: [
      { baseName: 'a.jar', name: 'Mod A', version: '1.0', modId: 'moda', path: a.p, meta: { provider: 'modrinth', projectId: 'AAAA', slug: 'mod-a' } },
      { baseName: 'b.jar', name: 'Mod B', version: '2.0', modId: '', path: b.p, meta: null },
    ],
    // the same Mod A in another profile: once in mods.json
    p2: [{ baseName: 'a-copy.jar', name: 'Mod A', version: '1.0', modId: 'moda', path: a.p, meta: null }],
  };
  const deps = {
    instances: {
      // (as prism/instances.js gives it)
      list: async () => ({ groups: [], groupImages: {}, instances: [
        { id: 'p1', name: 'Mi perfil secreto', managed: { type: 'modrinth', id: 'PACK', name: 'Pack', versionName: '1.2', versionId: 'v12' } },
        { id: 'p2', name: 'Otro de Ana', managed: null },
      ] }),
    },
    content: { list: async (id) => ({ items: mods[id] }) },
    activity: {
      list: async (id) =>
        id === 'p1'
          ? [
              {
                items: [
                  { kind: 'net', target: 'stats.example.com:443', file: 'a.jar', n: 3, bytes: 100, classes: ['a/Net'] },
                  { kind: 'net', target: '192.168.1.5:25565', file: 'a.jar', n: 1 },
                  { kind: 'read', target: '/home/ana/.ssh/id_ed25519', place: 'home', file: 'b.jar', n: 1 },
                  { kind: 'read', target: '/home/ana/.minecraft/options.txt', place: 'game', file: 'b.jar', n: 1 },
                  { kind: 'exec', target: '/home/ana/bin/tool --x', file: 'b.jar', n: 1 },
                ],
              },
              { items: [{ kind: 'net', target: 'stats.example.com:443', file: 'a.jar', n: 2, bytes: 50, classes: ['a/Net'] }] },
            ]
          : [],
    },
    jarinfo: { load: async () => ({ [b.sha1]: { risk: 'high', signs: ['stealer'] } }) },
    modreview: { exportList: async () => ({ version: 1, mods: [{ name: 'Mod A', match: { modId: ['moda'] }, notes: [] }] }) },
    serverreview: { exportList: async () => ({ version: 1, servers: [] }) },
  };
  const files = await buildExport(deps, { home, now: 0 });
  const by = Object.fromEntries(files.map((f) => [f.name, f.buffer.toString('utf8')]));
  assert.deepEqual(Object.keys(by), ['LEEME.txt', 'mod-notes.json', 'server-notes.json', 'mods.json', 'modpacks.json']);
  const out = JSON.parse(by['mods.json']).mods;
  assert.deepEqual(
    out.map((m) => [m.name, m.profiles]),
    [
      ['Mod A', 2],
      ['Mod B', 1],
    ],
  );
  const modA = out[0];
  assert.deepEqual(modA.modrinth, { id: 'AAAA', slug: 'mod-a' });
  assert.equal(modA.code, null); // its code wasn't looked at
  // added up over the games; the local network left out
  assert.deepEqual(modA.activity.net, [{ host: 'stats.example.com', port: 443, n: 5, bytes: 150, classes: ['a/Net'] }]);
  const modB = out[1];
  assert.deepEqual(modB.code, { risk: 'high', signs: ['stealer'] });
  // outside the game only, with the person's folder as ~
  assert.deepEqual(modB.activity.files, [{ kind: 'read', place: 'home', path: '~/.ssh/id_ed25519', n: 1, classes: [] }]);
  assert.equal(modB.activity.exec[0].program, '~/bin/tool --x');
  const packs = JSON.parse(by['modpacks.json']).modpacks;
  assert.deepEqual(
    packs.map((p) => [p.name, p.source, p.id, p.mods.length]),
    [['Pack', 'modrinth', 'PACK', 2]],
  );
  // nothing that says who the person is: their name, their folder, their profiles, their network
  const all = Object.values(by).join('\n');
  for (const s of ['/home/ana', 'Mi perfil secreto', 'Otro de Ana', '192.168.1.5']) assert.equal(all.includes(s), false, s);
});
