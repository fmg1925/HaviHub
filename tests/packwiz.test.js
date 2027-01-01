// packwiz modpacks: read from their pack.toml and built as a Modrinth pack (src/main/platforms/packwiz.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('../src/main/util/http');
const zip = require('../src/main/util/zip');
const mock = require('../scripts/mock-net.cjs');
const pw = require('../src/main/platforms/packwiz');
const { checkUpdate } = require('../src/main/platforms/packupdate');

http.setFetch(mock.fetch);
const URL0 = 'https://raw.githubusercontent.com/havi-test/pw-pack/main/pack.toml';

test('the address: a pack.toml, a folder, or a GitHub page of it; https only', () => {
  assert.equal(pw.packUrl(URL0), URL0);
  assert.equal(pw.packUrl('https://example.com/packs/mine/'), 'https://example.com/packs/mine/pack.toml');
  assert.equal(pw.packUrl('https://github.com/havi-test/pw-pack/blob/main/pack.toml'), URL0);
  assert.throws(() => pw.packUrl('http://example.com/pack.toml'), /https/);
  assert.throws(() => pw.packUrl('nope'), /pack.toml/);
});

test('reads the pack: mods by address and hash, its own files, server-only ones left out', async () => {
  const pack = await pw.readPack(URL0);
  assert.equal(pack.head.name, 'Havi Test Pack');
  assert.equal(pack.head.mcVersion, '26.2');
  assert.deepEqual(pack.head.loader, { id: 'fabric', version: '0.20.1' });
  assert.match(pack.head.indexHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(pack.mods.map((m) => m.path.split('/')[0]), ['mods', 'mods', 'mods']);
  assert.ok(pack.mods.every((m) => m.hashes.sha512 && m.downloads[0].startsWith('https://cdn.modrinth.com/')));
  assert.ok(pack.mods.some((m) => m.modrinth && m.modrinth.id === 'AANobbMI'));
  assert.deepEqual(pack.files.map((f) => f.path), ['config/sample.json5']);
  assert.deepEqual(pack.skipped.map((s) => s.reason), ['server']);
});

test('builds a .mrpack with the mods and the pack\'s own files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-'));
  const dest = path.join(dir, 'p.mrpack');
  await pw.buildMrpack(await pw.readPack(URL0), dest);
  const index = JSON.parse((await zip.readEntry(dest, 'modrinth.index.json')).toString('utf8'));
  assert.deepEqual(index.dependencies, { minecraft: '26.2', 'fabric-loader': '0.20.1' });
  assert.equal(index.files.length, 3);
  assert.equal(index.versionId, '1.0.0');
  assert.equal((await zip.readEntry(dest, 'overrides/config/sample.json5')).toString(), '{ enabled: true }');
  assert.deepEqual(fs.readdirSync(dir), ['p.mrpack'], 'nothing else left behind');
});

test('a new version is a new index hash', async () => {
  const flag = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pw-')), 'v2');
  process.env.HAVIHUB_MOCK_PACKWIZ_V2 = flag;
  const one = await pw.readHead(URL0);
  fs.writeFileSync(flag, '');
  const two = await pw.readHead(URL0);
  delete process.env.HAVIHUB_MOCK_PACKWIZ_V2;
  assert.notEqual(one.indexHash, two.indexHash);
  assert.equal(two.version, '1.1.0');
});

test('an index that does not match its pack.toml is refused', async () => {
  const orig = mock.fetch;
  http.setFetch(async (url, init) => {
    const r = await orig(url, init);
    if (String(url).endsWith('index.toml')) return new Response((await r.text()) + '\n# changed\n', { status: 200 });
    return r;
  });
  try {
    await assert.rejects(pw.readPack(URL0), /no coincide/);
  } finally {
    http.setFetch(orig);
  }
});

test('only the web is asked: not what a profile or a pack.toml says is in a file, on a server of Windows or in the home network', async () => {
  const asked = [];
  http.setFetch(async (url) => {
    asked.push(String(url));
    return new Response('name = "x"\n[index]\nfile = "file://pc/share/index.toml"\n[versions]\nminecraft = "1.21.1"\n');
  });
  try {
    for (const id of ['file://pc/share/pack.toml', 'http://192.168.1.1/restart']) await assert.rejects(checkUpdate({ type: 'packwiz', id, versionId: 'x' }), /https/, id);
    await assert.rejects(pw.readPack('https://example.com/pack.toml'), /https/);
    await assert.rejects(http.getBuffer('file:///etc/passwd'), /no es válido/);
    assert.deepEqual(asked, ['https://example.com/pack.toml']);
  } finally {
    http.setFetch(mock.fetch);
  }
});
