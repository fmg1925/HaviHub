const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { McSounds } = require('../src/main/mcsounds');

test("a sound that is not on this computer is fetched once from Mojang's servers, checked and kept", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-snd-'));
  const ogg = Buffer.from('OggS fake rain');
  const hash = crypto.createHash('sha1').update(ogg).digest('hex');
  const asked = [];
  const http = {
    getJson: async (url) => {
      asked.push(url);
      if (/version_manifest/.test(url)) return { latest: { release: '26.2' }, versions: [{ id: '26.2', url: 'https://meta.example/26.2.json' }] };
      if (/26\.2\.json/.test(url)) return { assetIndex: { url: 'https://meta.example/index.json' } };
      return { objects: { 'minecraft/sounds/ambient/weather/rain1.ogg': { hash, size: ogg.length } } };
    },
    download: async (url, dest, opts) => {
      asked.push(url);
      assert.equal(opts.hash, hash);
      fs.writeFileSync(dest, ogg);
    },
  };
  // (home: an empty folder, so the games on this computer don't count)
  const home = { home: path.join(dir, 'home') };
  const sounds = new McSounds(() => [path.join(dir, 'nogame')], { http, cacheDir: path.join(dir, 'cache') }, home);
  const [a, b] = await Promise.all([sounds.get('rain1'), sounds.get('rain1')]);
  assert.deepEqual(a, ogg);
  assert.deepEqual(b, ogg);
  assert.equal(asked.filter((u) => u.startsWith('https://resources.download.minecraft.net/')).length, 1);
  assert.ok(asked.includes(`https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`));
  // one the latest release does not have: nothing, no error
  assert.equal(await sounds.get('thunder1'), null);
  // a name that is not one of the game's sounds asked for here
  assert.equal(await sounds.get('../../etc/passwd'), null);
  // kept: another start does not fetch it again
  const again = new McSounds(() => [], { http: { getJson: async () => assert.fail('no network'), download: async () => assert.fail('no network') }, cacheDir: path.join(dir, 'cache') }, home);
  assert.deepEqual(await again.get('rain1'), ogg);
});

test('offline, or with no way to fetch: null, quietly', async () => {
  const home = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-snd-home-')) };
  const sounds = new McSounds(() => [], { http: { getJson: async () => { throw new Error('offline'); } }, cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-snd-')) }, home);
  assert.equal(await sounds.get('cave1'), null);
  assert.equal(await new McSounds(() => [], null, home).get('cave1'), null);
});
