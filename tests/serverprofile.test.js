// A modded server's mod list in its status (src/main/serverping.js
// forgeMods), and the profile made from it (src/main/serverprofile.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { forgeMods, decodeOptimized } = require('../src/main/serverping');
const { plan, mcVersionOf, closest, sameMod } = require('../src/main/serverprofile');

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
