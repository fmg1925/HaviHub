// A modded server's mod list in its status (src/main/serverping.js
// forgeMods), and the profile made from it (src/main/serverprofile.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { forgeMods, decodeOptimized } = require('../src/main/serverping');
const { plan, profileName, mcVersionOf, closest, sameMod } = require('../src/main/serverprofile');

// Forge's ServerStatusPing encoding: 15 bits per UTF-16 char, the size first
function encode(buf) {
  let s = String.fromCharCode(buf.length & 0x7fff, (buf.length >>> 15) & 0x7fff);
  let acc = 0;
  let bits = 0;
  for (const b of buf) {
    acc |= b << bits;
    bits += 8;
    while (bits >= 15) {
      s += String.fromCharCode(acc & 0x7fff);
      acc >>>= 15;
      bits -= 15;
    }
  }
  if (bits > 0) s += String.fromCharCode(acc & 0x7fff);
  return s;
}
const varint = (n) => {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
};
const utf = (s) => Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)]);
function forgeBuffer(mods, truncated = false) {
  const parts = [Buffer.from([truncated ? 1 : 0]), Buffer.from([(mods.length >> 8) & 255, mods.length & 255])];
  for (const m of mods) {
    const channels = m.channels || [];
    parts.push(varint((channels.length << 1) | (m.serverOnly ? 1 : 0)), utf(m.id));
    if (!m.serverOnly) parts.push(utf(m.version));
    for (const c of channels) parts.push(utf(c), utf('1'), Buffer.from([1]));
  }
  parts.push(varint(0));
  return Buffer.concat(parts);
}

test('the 15-bit text Forge puts in its status decodes to the same bytes', () => {
  for (const n of [0, 1, 7, 15, 16, 100, 4099]) {
    const buf = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255));
    assert.deepEqual(decodeOptimized(encode(buf)), buf);
  }
});

test('a Forge 1.18+ server: its mods, without the ones only the server has, and its loader', () => {
  const d = encode(
    forgeBuffer([
      { id: 'minecraft', version: '1.20.1' },
      { id: 'forge', version: '47.2.0', channels: ['forge:tier_sorting'] },
      { id: 'create', version: '0.5.1.f', channels: ['create:main', 'create:extra'] },
      { id: 'serverstuff', serverOnly: true },
      { id: 'jei', version: '15.2.0.27' },
    ]),
  );
  const m = forgeMods({ version: { name: '1.20.1' }, forgeData: { d, fmlNetworkVersion: 3 } });
  assert.equal(m.loader, 'forge');
  assert.equal(m.loaderVersion, '47.2.0');
  assert.equal(m.truncated, false);
  assert.deepEqual(
    m.mods.map((x) => [x.id, x.version, Boolean(x.serverOnly)]),
    [
      ['minecraft', '1.20.1', false],
      ['forge', '47.2.0', false],
      ['create', '0.5.1.f', false],
      ['serverstuff', '', true],
      ['jei', '15.2.0.27', false],
    ],
  );
});

test('a cut or broken list keeps what was read; the older formats too', () => {
  const full = forgeBuffer([{ id: 'a', version: '1' }, { id: 'b', version: '2' }]);
  const cut = forgeMods({ forgeData: { d: encode(full.subarray(0, full.length - 4)) } });
  assert.equal(cut.mods[0].id, 'a');
  assert.equal(cut.truncated, true);
  assert.deepEqual(forgeMods({ forgeData: { mods: [{ modId: 'x', modmarker: '1.0' }] } }).mods, [{ id: 'x', version: '1.0' }]);
  assert.deepEqual(forgeMods({ modinfo: { type: 'FML', modList: [{ modid: 'y', version: '2.0' }] } }).mods, [{ id: 'y', version: '2.0' }]);
  assert.equal(forgeMods({ description: 'vanilla' }).loader, null);
  assert.equal(forgeMods({ isModded: true }).loader, 'neoforge');
  // garbage from a server: nothing, no exception
  assert.deepEqual(forgeMods({ forgeData: { d: '翿翿' } }).mods, []);
});

test('the Minecraft version, the same mod by its id, the version nearest the server', () => {
  assert.equal(mcVersionOf('Paper 1.20.1'), '1.20.1');
  assert.equal(mcVersionOf('1.12.2'), '1.12.2');
  assert.equal(mcVersionOf('26.1'), '26.1');
  assert.equal(mcVersionOf('Velocity 3.3.0'), '');
  assert.ok(sameMod({ slug: 'create', title: 'Create' }, 'create'));
  assert.ok(sameMod({ slug: 'jei', title: 'Just Enough Items' }, 'jei'));
  assert.ok(!sameMod({ slug: 'create-addition', title: 'Create Crafts & Additions' }, 'create'));
  const list = [{ versionNumber: '0.5.2' }, { versionNumber: '0.5.1.f' }];
  assert.equal(closest(list, '0.5.1.f').version.versionNumber, '0.5.1.f');
  assert.equal(closest(list, '9').exact, false);
});

test('a plan: the mods found on each platform, and what wasn\'t found', async () => {
  const d = encode(forgeBuffer([{ id: 'forge', version: '47.2.0' }, { id: 'create', version: '0.5.1.f' }, { id: 'onlycf', version: '1' }, { id: 'nowhere', version: '1' }]));
  const pingFn = async () => ({ version: '1.20.1', motd: 'hi', modded: forgeMods({ forgeData: { d } }) });
  const modrinth = {
    search: async ({ query }) => ({ hits: query === 'create' ? [{ id: 'LNytGWDc', slug: 'create', title: 'Create' }] : [] }),
    versions: async () => [{ id: 'v2', versionNumber: '0.5.2' }, { id: 'v1', versionNumber: '0.5.1.f' }],
  };
  const curseforge = {
    search: async ({ query }) => ({ hits: query === 'onlycf' ? [{ id: '123', slug: 'onlycf', title: 'OnlyCF' }] : [] }),
    files: async () => [{ id: '999', versionNumber: 'onlycf-1.jar' }],
  };
  const p = await plan('mc.example.net', { modrinth, curseforge, meta: null, pingFn });
  assert.equal(p.mcVersion, '1.20.1');
  assert.equal(p.loader, 'forge');
  assert.equal(p.loaderVersion, '47.2.0');
  const by = Object.fromEntries(p.mods.map((m) => [m.id, m.found]));
  assert.deepEqual([by.create.source, by.create.versionId, by.create.exact], ['modrinth', 'v1', true]);
  assert.equal(by.onlycf.source, 'curseforge');
  assert.equal(by.nowhere, null);
  assert.ok(!('forge' in by));
  const vanilla = await plan('x', { modrinth, curseforge, pingFn: async () => ({ version: '1.21', modded: forgeMods({}) }) });
  assert.equal(vanilla.why, 'vanilla');
});

// The list comes from the server: a project whose slug is the mod's id comes
// before one that only has it as its title, and then the most downloaded
test("a server's mod id: the project with that slug first, then the most downloaded", () => {
  const { pickHit } = require('../src/main/serverprofile');
  const real = { id: 'r', slug: 'jei', title: 'Just Enough Items', downloads: 10 };
  const lookalike = { id: 'l', slug: 'jei-lookalike', title: 'JEI', downloads: 1e9 };
  assert.deepEqual(pickHit([lookalike, real], 'jei'), { hit: real, byTitle: false });
  // only by its title: found, and said so
  assert.deepEqual(pickHit([lookalike], 'jei'), { hit: lookalike, byTitle: true });
  const small = { id: 's', slug: 'x', title: 'Create', downloads: 5 };
  const big = { id: 'b', slug: 'y', title: 'Create', downloads: 500 };
  assert.equal(pickHit([small, big], 'create').hit, big);
  assert.equal(pickHit([], 'create'), null);
});

const sites = {
  modrinth: { search: async () => ({ hits: [{ id: 'c', slug: 'create', title: 'Create' }] }), versions: async () => [{ id: 'v', versionNumber: '1' }] },
  curseforge: { search: async () => ({ hits: [] }), files: async () => [] },
};
const LIST = [{ version: '47.4.0', type: 'release' }, { version: '47.3.0', type: 'release', recommended: true }, { version: '47.2.0', type: 'release' }];
const pingOf = (loaderVersion, mods = [{ id: 'create', version: '1' }]) => async () => ({ version: '1.20.1', modded: { loader: 'forge', loaderVersion, mods } });

test("the loader's version is one of the list: the server's own, or the recommended one", async () => {
  const of = async (said, list = LIST) => (await plan('x', { ...sites, meta: { loaderVersions: async () => list }, pingFn: pingOf(said) })).loaderVersion;
  assert.equal(await of('47.2.0'), '47.2.0');
  assert.equal(await of('ANY'), '47.3.0');
  assert.equal(await of('../../x'), '47.3.0');
  assert.equal(await of('ANY', [{ version: '9-beta', type: 'beta' }, { version: '8', type: 'release' }, { version: '7', type: 'release' }]), '8');
});

test('the version nearest the server: whole, not a part of another one', () => {
  const pick = (names, v) => closest(names.map((versionNumber) => ({ versionNumber })), v);
  assert.equal(pick(['11.2.0', '1.2.0.4', '1.2.0b', '1.2.0'], '1.2.0').version.versionNumber, '1.2.0');
  assert.equal(pick(['mc1.20.1-11.2.0', 'mc1.20.1-1.2.0'], '1.2.0').version.versionNumber, 'mc1.20.1-1.2.0');
  assert.equal(pick(['11.2.0', '1.2.0.4', '1.2.0b'], '1.2.0').exact, false);
  assert.equal(pick(['6.0.1+mc1.20'], '6.0.1').exact, true);
  assert.equal(pick(['v15.2.0.27'], '15.2.0.27').exact, true);
  assert.equal(pick(['a (1'], '(1').exact, true); // (and no text of the server's breaks the search)
});

test('the name proposed for the profile never has the address', () => {
  assert.equal(profileName('  Casa   de Ana \nbienvenidos', '181.43.12.200:25570'), 'Casa de Ana');
  assert.equal(profileName('----\nCasa de Ana', 'x.example.net'), 'Casa de Ana');
  assert.equal(profileName('', '181.43.12.200:25570'), '');
  assert.equal(profileName('Entra a 181.43.12.200', 'casa.example.net'), '');
  assert.equal(profileName('Play.Example.NET', 'mc.example.net:25570'), '');
  assert.equal(profileName('a'.repeat(100), 'x.example.net').length, 64);
});

test('a site that could not be asked is not "not found"', async () => {
  const down = { search: async () => Promise.reject(new Error('timeout')) };
  const noKey = { search: async () => Promise.reject(Object.assign(new Error('key'), { code: 'CF_NO_KEY' })) };
  const none = { search: async () => ({ hits: [] }) };
  const mod = async (modrinth, curseforge) => (await plan('x', { modrinth, curseforge, meta: null, pingFn: pingOf('47.2.0') })).mods[0];
  assert.deepEqual(await mod(none, none), { id: 'create', version: '1', found: null });
  assert.deepEqual(await mod(none, noKey), { id: 'create', version: '1', found: null });
  assert.equal((await mod(down, none)).unreachable, true);
  assert.equal((await mod(none, down)).unreachable, true);
  assert.equal((await mod(sites.modrinth, down)).found.title, 'Create');
});

test('the calls the page makes: the mods are looked up, and what was not installed is said', async () => {
  const Module = require('node:module');
  const load = Module._load;
  const nothing = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : nothing), apply: () => nothing, construct: () => nothing });
  Module._load = function (name, ...a) {
    return name === 'electron' ? { app: { getPath: () => require('node:os').tmpdir(), on() {}, getLocale: () => 'es', getVersion: () => '0', getName: () => 'x', whenReady: async () => {} }, session: nothing, BrowserWindow: nothing, shell: nothing, ipcMain: nothing } : load.call(this, name, ...a);
  };
  const http = require('../src/main/util/http');
  const state = require('../src/main/app/state');
  const before = state.services;
  try {
    const api = require('../src/main/app/api/safety');
    http.setFetch(async (u) => {
      if (/\/search/.test(u)) return Response.json({ total_hits: 1, hits: [{ project_id: 'C', slug: 'create', title: 'Create', project_type: 'mod' }] });
      if (/\/version/.test(u)) return Response.json([{ id: 'v', project_id: 'C', version_number: '1', version_type: 'release', date_published: '2024-01-01', files: [], loaders: ['forge'], game_versions: ['1.20.1'] }]);
      return Response.json({});
    });
    const made = [];
    state.services = {
      meta: { loaderVersions: async () => LIST },
      instances: { create: async (o) => (made.push(o), 'id') },
      worlds: { addServer: async () => {} },
      platforms: { install: async (o) => (o.projectId === '1' ? { installed: [], skipped: [], failed: [{ title: 'A', reason: 'no' }], blocked: [] } : { installed: [], skipped: [], failed: [], blocked: [{ title: 'B', key: 'k' }] }) },
    };
    const net = require('node:net');
    const text = Buffer.from(JSON.stringify({ version: { name: '1.20.1' }, description: { text: '§6Casa de Ana\n1.20.1' }, forgeData: { mods: [{ modId: 'forge', modmarker: 'ANY' }, { modId: 'create', modmarker: '1' }] } }));
    const body = Buffer.concat([varint(0), varint(text.length), text]);
    const server = net.createServer((c) => {
      c.on('error', () => {});
      c.once('data', () => c.end(Buffer.concat([varint(body.length), body])));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const p = await api['servers.planProfile'](`127.0.0.1:${server.address().port}`).finally(() => server.close());
    assert.equal(p.loaderVersion, '47.3.0');
    assert.equal(p.name, 'Casa de Ana');
    assert.equal(p.mods[0].found.title, 'Create');
    const mods = ['1', '2'].map((projectId) => ({ source: 'modrinth', projectId, versionId: 'v', title: projectId }));
    const r = await api['servers.makeProfile']({ ...p, name: 'n', address: 'a', mods });
    assert.deepEqual(r.failed, [{ title: 'A', reason: 'no' }]);
    assert.deepEqual(r.blocked.map((b) => b.title), ['B']);
    await assert.rejects(api['servers.makeProfile']({ ...p, name: 'n', address: 'a', mods, loaderVersion: '../x' }));
    assert.equal(made.length, 1);
    // with no name written: never the address (Discord shows the profile's name)
    await api['servers.makeProfile']({ ...p, name: ' ', address: '127.0.0.1:43833', mods: [] });
    assert.ok(made[1].name && !made[1].name.includes('127.0.0.1'), made[1].name);
  } finally {
    Module._load = load;
    http.setFetch(null);
    state.services = before;
  }
});
