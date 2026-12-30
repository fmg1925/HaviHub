// Files that came without metadata (a modpack's) are recognized by their hash
// and given metadata: the catalog shows them installed (platforms/adopt.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { adoptUnknown, installedKeys, forgetCache } = require('../src/main/platforms/adopt');
const { readMetadata } = require('../src/main/prism/content');

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

async function setup() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'havihub-adopt-'));
  const mods = path.join(dir, 'mods');
  await fsp.mkdir(mods, { recursive: true });
  const files = { 'sodium.jar': Buffer.from('sodium bytes'), 'cf-only.jar': Buffer.from('curse bytes'), 'mine.jar': Buffer.from('my own mod'), 'off.jar.disabled': Buffer.from('disabled one') };
  for (const [n, b] of Object.entries(files)) await fsp.writeFile(path.join(mods, n), b);
  const items = async () => {
    const meta = await readMetadata(path.join(mods, '.index'));
    const out = [];
    for (const n of Object.keys(files)) {
      const st = await fsp.stat(path.join(mods, n));
      const baseName = n.replace(/\.disabled$/, '');
      const m = meta.get(baseName.toLowerCase());
      out.push({ fileName: n, baseName, path: path.join(mods, n), isDir: false, size: st.size, mtime: st.mtimeMs, name: baseName, meta: m ? { provider: m.provider, projectId: m.projectId, fileId: m.fileId } : null });
    }
    return out;
  };
  const content = {
    list: async () => ({ items: await items() }),
    withFolder: async (id, kind, opts, fn) => fn({ folder: mods, index: path.join(mods, '.index') }),
    metadataFor: async () => ({ folder: mods, indexDir: path.join(mods, '.index'), meta: await readMetadata(path.join(mods, '.index')) }),
  };
  return { dir, mods, files, content };
}

function fakeServices(files, calls) {
  const modrinth = {
    versionsByHash: async (hashes) => {
      calls.modrinth.push(hashes);
      const out = {};
      for (const h of hashes) {
        if (h === sha1(files['sodium.jar'])) out[h] = { projectId: 'AANobbMI', id: 'v1', versionNumber: '0.6.0', type: 'release', gameVersions: ['1.21.1'], loaders: ['fabric'], files: [{ filename: 'sodium.jar', url: 'https://cdn.modrinth.com/x/sodium.jar', hashes: { sha1: h } }], dependencies: [] };
        if (h === sha1(files['off.jar.disabled'])) out[h] = { projectId: 'OFF', id: 'v9', versionNumber: '1', type: 'beta', gameVersions: [], loaders: [], files: [], dependencies: [] };
      }
      return out;
    },
    projects: async (ids) => ids.map((id) => ({ id, slug: id === 'AANobbMI' ? 'sodium' : 'off', title: id === 'AANobbMI' ? 'Sodium' : 'Off', clientSide: 'required', serverSide: 'unsupported' })),
  };
  const curseforge = {
    hasKey: () => true,
    available: () => true,
    fingerprints: async (fps) => {
      calls.curseforge.push(fps);
      return [{ projectId: '394468', file: { id: '555', projectId: '394468', versionNumber: 'cf 1.0', type: 'release', gameVersions: ['1.21.1'], loaders: ['fabric'], files: [{ fingerprint: fps[0], hashes: { sha1: sha1(files['cf-only.jar']) } }], dependencies: [] } }].filter(() => fps.length);
    },
    mods: async (ids) => ids.map((id) => ({ id, slug: 'cf-mod', title: 'CF Mod', env: 'both' })),
  };
  return { modrinth, curseforge };
}

test('a modpack’s files without metadata are found by hash and given it', async () => {
  forgetCache();
  const { dir, mods, files, content } = await setup();
  const calls = { modrinth: [], curseforge: [] };
  const services = fakeServices(files, calls);
  const found = await adoptUnknown({ content, appConfig: { get: () => ({ writePrismMetadata: true }) } }, 'p', 'mods', { services });
  assert.equal(found.get('sodium.jar').projectId, 'AANobbMI');
  assert.equal(found.get('off.jar').source, 'modrinth');
  // what Modrinth doesn't know, CurseForge may (by fingerprint); a mod of
  // one's own stays unknown
  assert.equal(found.get('cf-only.jar').source, 'curseforge');
  assert.equal(found.get('cf-only.jar').projectId, '394468');
  assert.equal(found.has('mine.jar'), false);
  assert.equal(calls.curseforge[0].length, 2);
  assert.equal(calls.modrinth.length, 1);
  assert.equal(calls.modrinth[0].length, 4);
  // the metadata Prism and Havi Hub read
  const meta = await readMetadata(path.join(mods, '.index'));
  const s = meta.get('sodium.jar');
  assert.equal(s.provider, 'modrinth');
  assert.equal(s.projectId, 'AANobbMI');
  assert.equal(s.fileId, 'v1');
  assert.equal(s.side, 'client');
  assert.equal(s.download.hash, sha1(files['sodium.jar']));
  // a disabled file's metadata names it without ".disabled"
  assert.ok(meta.get('off.jar'));
  await fsp.rm(dir, { recursive: true, force: true });
});

test('the catalog’s list of installed projects counts them; what no platform knows isn’t asked again at once', async () => {
  forgetCache();
  const { dir, files, content } = await setup();
  const calls = { modrinth: [], curseforge: [] };
  const services = fakeServices(files, calls);
  services.curseforge.fingerprints = async (fps) => {
    calls.curseforge.push(fps);
    return [];
  };
  const deps = { content, appConfig: { get: () => ({ writePrismMetadata: false }) } };
  const keys = await installedKeys(deps, 'p', 'mods', { services });
  assert.ok(keys.includes('modrinth:AANobbMI'));
  assert.ok(keys.includes('modrinth:OFF'));
  // without metadata written (the setting off), it is remembered instead
  const again = await installedKeys(deps, 'p', 'mods', { services });
  assert.deepEqual(again.sort(), keys.sort());
  // the two files no platform knows were asked once, not twice
  assert.equal(calls.modrinth.length, 1);
  assert.equal(calls.curseforge.length, 1);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('offline: nothing is found, nothing is written, and it is asked again next time', async () => {
  forgetCache();
  const { dir, mods, files, content } = await setup();
  const calls = { modrinth: [], curseforge: [] };
  const services = fakeServices(files, calls);
  services.modrinth.versionsByHash = async () => {
    calls.modrinth.push(1);
    throw new Error('offline');
  };
  services.curseforge.fingerprints = async () => {
    throw new Error('offline');
  };
  const deps = { content, appConfig: { get: () => ({ writePrismMetadata: true }) } };
  assert.equal((await adoptUnknown(deps, 'p', 'mods', { services })).size, 0);
  assert.equal((await readMetadata(path.join(mods, '.index'))).size, 0);
  await adoptUnknown(deps, 'p', 'mods', { services });
  assert.equal(calls.modrinth.length, 2);
  await fsp.rm(dir, { recursive: true, force: true });
});
