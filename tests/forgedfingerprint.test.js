// CurseForge's fingerprint is 32 bits long: a jar can be given a known mod's.
// It is that mod only when its SHA-1 is the published file's too
// (platforms/adopt.js, app/sandbox-perms.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const { curseFingerprintBuffer } = require('../src/main/util/hash');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-forged-'));
test.after(() => fs.rmSync(base, { recursive: true, force: true }));
// (sandbox-perms.js asks Electron for its folder)
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => base } };
  return load.call(this, request, ...rest);
};
test.after(() => (Module._load = load));

const { adoptUnknown, forgetCache } = require('../src/main/platforms/adopt');
const { modrinth } = require('../src/main/platforms/modrinth');
const { curseforge } = require('../src/main/platforms/curseforge');
const perms = require('../src/main/app/sandbox-perms');
const state = require('../src/main/app/state');

const jar = path.join(base, 'voice.jar');
fs.writeFileSync(jar, 'a jar with the voice chat’s fingerprint');
const own = crypto.createHash('sha1').update(fs.readFileSync(jar)).digest('hex');
const fingerprint = curseFingerprintBuffer(fs.readFileSync(jar));
const st = fs.statSync(jar);
const items = [{ fileName: 'voice.jar', baseName: 'voice.jar', path: jar, enabled: true, size: st.size, mtime: st.mtimeMs, name: 'voice', modId: 'voicechat' }];
// what CurseForge answers for that fingerprint: Simple Voice Chat's file
const match = (hashes) => async () => [{ projectId: '416089', file: { id: '1', projectId: '416089', versionNumber: '2.5', type: 'release', gameVersions: [], loaders: [], files: [{ fingerprint, hashes }], dependencies: [] } }];
const content = { list: async () => ({ items }), ownFolder: async () => base, metadataFor: async () => ({ indexDir: path.join(base, '.index') }) };

test('a fingerprint alone does not make a file a known mod', async () => {
  const find = async (hashes) => {
    forgetCache();
    const services = { modrinth: { versionsByHash: async () => ({}), projects: async () => [] }, curseforge: { available: () => true, fingerprints: match(hashes), mods: async () => [] } };
    return [...(await adoptUnknown({ content }, 'p', 'mods', { items, services })).keys()];
  };
  assert.deepEqual(await find({ sha1: 'f'.repeat(40) }), []);
  assert.deepEqual(await find({ md5: 'f'.repeat(32) }), []);
  assert.deepEqual(await find({ sha1: own.toUpperCase() }), ['voice.jar']);
});

test('nor does it give the microphone, and an answer kept from before is asked again', async (t) => {
  state.config = { get: () => ({ curseforgeApiKey: 'k', sandbox: {} }) };
  state.services = { content };
  t.after(() => ((state.config = null), (state.services = null)));
  fs.mkdirSync(path.join(base, 'sandbox'), { recursive: true });
  fs.writeFileSync(path.join(base, 'sandbox', 'mods.json'), JSON.stringify({ files: {}, jars: { [own]: { uses: ['mic'], fingerprint, verified: { name: 'Simple Voice Chat', perms: ['mic'] }, checkedAt: Date.now() } } }));
  t.mock.method(modrinth, 'versionsByHash', async () => ({}));
  let hashes = { sha1: 'f'.repeat(40) };
  t.mock.method(curseforge, 'fingerprints', (...a) => match(hashes)(...a));
  assert.equal((await perms.profileMods('p'))[0].verified, null);
  assert.deepEqual(await perms.grantsByProfile('p'), {});
  // the published file itself is verified (another mtime: it is read again)
  hashes = { sha1: crypto.createHash('sha1').update('the real one').digest('hex') };
  const real = path.join(base, 'real.jar');
  fs.writeFileSync(real, 'the real one');
  items.push({ ...items[0], fileName: 'real.jar', baseName: 'real.jar', path: real });
  assert.deepEqual((await perms.profileMods('p')).map((m) => Boolean(m.verified)), [false, true]);
  assert.deepEqual(await perms.grantsByProfile('p'), { p: ['mic'] });
});
