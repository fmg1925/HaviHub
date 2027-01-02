// What the game folder says about a mod (its .pw.toml) is no proof of what it
// is: the check before playing goes by the file's own bytes
// (src/main/security.js, knownfiles.js, platforms/adopt.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Content, writeMetadata } = require('../src/main/prism/content');
const { Security } = require('../src/main/security');
const { KnownFiles, knownFiles } = require('../src/main/knownfiles');
const { adoptUnknown, forgetCache } = require('../src/main/platforms/adopt');

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');

// a profile with a real Content; `published`: the texts of the files Modrinth has
async function setup(published = []) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-known-'));
  const root = path.join(base, 'inst');
  const mods = path.join(root, 'minecraft', 'mods');
  fs.mkdirSync(mods, { recursive: true });
  const content = new Content({ locate: async () => root }, path.join(base, 'cache'));
  const net = { on: true, asked: 0 };
  const services = {
    curseforge: { available: () => net.curse !== false, fingerprints: async () => [], mods: async () => [] },
    modrinth: {
      versionsByHash: async (hashes) => {
        net.asked++;
        if (!net.on) throw new Error('offline');
        return Object.fromEntries(hashes.filter((h) => published.some((p) => sha1(p) === h)).map((h) => [h, { projectId: 'AANobbMI', id: 'v1', files: [], dependencies: [] }]));
      },
      projects: async () => [],
    },
  };
  forgetCache();
  const sec = path.join(base, 'security');
  knownFiles.use(() => sec);
  // the signs of malware: the word "evil" in the file
  const cache = { get: async (file) => (fs.readFileSync(file, 'utf8').includes('evil') ? { risk: 'high', signs: ['webhook'] } : fs.readFileSync(file, 'utf8').includes('session') ? { risk: 'medium', signs: ['session'] } : { risk: 'none', signs: [] }) };
  const adopt = (id, items) => adoptUnknown({ content, appConfig: { get: () => ({}) } }, id, 'mods', { items, services, check: true });
  // (a new one each time, as when the app is opened again)
  const security = () => {
    knownFiles.use(() => sec);
    return new Security({ content, adopt, dir: sec, cache, known: knownFiles });
  };
  const put = (name, text) => fs.writeFileSync(path.join(mods, name), text);
  const meta = (file, hash) => writeMetadata(path.join(mods, '.index'), { slug: 'sodium', name: 'Sodium', filename: file, side: 'both', loaders: [], mcVersions: [], releaseType: 'Release', versionNumber: '1', hash, hashFormat: 'sha1', provider: 'modrinth', url: '', projectId: 'AANobbMI', fileId: 'v1', dependencies: [] });
  return { base, mods, net, security, put, meta, done: () => (knownFiles.use(() => null), fs.rmSync(base, { recursive: true, force: true })) };
}
const files = (l) => l.map((m) => m.file);

test('a mod that comes with its own metadata is looked at as any unknown one', async () => {
  const p = await setup();
  p.net.curse = false;
  try {
    p.put('sodium.jar', 'evil');
    await p.meta('sodium.jar', sha1('evil'));
    const r = await p.security().check('p');
    assert.deepEqual(files(r.suspicious), ['sodium.jar']);
    assert.equal(r.unknown, 1);
    // (CurseForge could not be asked: it isn't said to be missing from there)
    assert.equal(r.answered, false);
    // and it is in the list of unknown mods, with what its metadata says
    assert.deepEqual((await p.security().unknownFiles('p')).map((m) => [m.file, m.claims, m.risk]), [['sodium.jar', 'modrinth', 'high']]);
  } finally {
    p.done();
  }
});

test('metadata of another file: a good mod is not accused, one that nobody knows is said to be that', async () => {
  const p = await setup(['good']);
  try {
    p.put('sodium.jar', 'good');
    await p.meta('sodium.jar', '0'.repeat(40));
    const good = await p.security().check('p');
    assert.deepEqual([good.changed, good.mismatch, good.unknown], [[], [], 0]);
    p.done();
    const q = await setup(['good']);
    try {
      q.put('sodium.jar', 'other');
      await q.meta('sodium.jar', sha1('good'));
      const r = await q.security().check('p');
      assert.deepEqual([files(r.changed), files(r.mismatch)], [[], ['sodium.jar']]);
    } finally {
      q.done();
    }
  } finally {
    p.done();
  }
});

test('a known mod that changes is told, even with its metadata written again; it works offline and asks once', async () => {
  const p = await setup(['good']);
  try {
    p.put('sodium.jar', 'good');
    await p.meta('sodium.jar', sha1('good'));
    // (with nothing to warn about, the game doesn't wait for the answer)
    const first = p.security();
    assert.equal((await first.check('p')).unknown, 1);
    await first.asking;
    assert.equal(p.net.asked, 1);
    // known from now on, with no internet too
    p.net.on = false;
    forgetCache();
    assert.equal((await p.security().check('p')).unknown, 0);
    assert.equal(p.net.asked, 1);
    p.put('sodium.jar', 'infected');
    await p.meta('sodium.jar', sha1('infected'));
    assert.deepEqual(files((await p.security().check('p')).changed), ['sodium.jar']);
    // still told the next time, until the person lets it through
    const s = p.security();
    const again = await s.check('p');
    assert.deepEqual(files(again.changed), ['sodium.jar']);
    await s.accept('p', again.changed.map((m) => m.sha1));
    assert.deepEqual((await s.check('p')).changed, []);
    // a known one that came without metadata gets it, as before
    p.net.on = true;
    p.put('copy.jar', 'good');
    await s.check('p');
    await s.asking;
    assert.equal(fs.readdirSync(path.join(p.mods, '.index')).length, 2);
    // one that can't be read is said
    s.sha1 = async () => null;
    assert.deepEqual((await s.check('p')).suspicious.map((m) => [m.file, m.signs[0]]).sort(), [['copy.jar', 'unreadable'], ['sodium.jar', 'unreadable']]);
    // a deleted profile leaves nothing here
    await s.forget('p');
    assert.equal(await knownFiles.had('p', 'sodium.jar'), '');
  } finally {
    p.done();
  }
});

test('a mod no platform knows that uses the Minecraft session is told; a known one, or when they could not be asked, is not', async () => {
  const p = await setup(['a session of a known mod']);
  try {
    p.put('known.jar', 'a session of a known mod');
    p.put('mine.jar', 'my session');
    p.net.on = false;
    assert.deepEqual((await p.security().check('p')).session, []);
    p.net.on = true;
    const s = p.security();
    const r = await s.check('p');
    assert.deepEqual([files(r.session), r.suspicious], [['mine.jar'], []]);
    await s.accept('p', r.session.map((m) => m.sha1));
    assert.deepEqual((await s.check('p')).session, []);
  } finally {
    p.done();
  }
});

test('the mods the list does not show are looked at too: .zip, one folder down, a name with a dot', async () => {
  const p = await setup(['good']);
  try {
    fs.mkdirSync(path.join(p.mods, '1.12.2'));
    fs.mkdirSync(path.join(p.mods, '.connector'));
    p.put('a.zip', 'evil 1');
    p.put('.b.jar', 'evil 2');
    p.put('1.12.2/c.jar', 'evil 3');
    p.put('1.12.2/off.jar.disabled', 'evil 4');
    p.put('1.12.2/good.jar', 'good');
    p.put('.connector/x.jar', 'evil 5');
    const r = await p.security().check('p');
    assert.deepEqual(files(r.suspicious).sort(), ['.b.jar', '1.12.2/c.jar', 'a.zip']);
    assert.equal(r.checked, 4);
    assert.equal((await p.security().unknownFiles('p')).length, 3);
    // (a file found there gets no metadata: it would be of a file of mods/)
    assert.equal(fs.existsSync(path.join(p.mods, '.index')), false);
  } finally {
    p.done();
  }
});

test('the record of known files: only real hashes, and a damaged one is an empty one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-knownrec-'));
  try {
    const k = new KnownFiles(() => dir);
    await k.add('nonsense', { source: 'modrinth', projectId: 'A' });
    await k.add('A'.repeat(40), { source: 'modrinth', projectId: 'A' });
    await k.save();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'known.json'), 'utf8')).files, { ['a'.repeat(40)]: ['modrinth', 'A'] });
    fs.writeFileSync(path.join(dir, 'known.json'), '{"files": [1');
    assert.equal(await new KnownFiles(() => dir).get('a'.repeat(40)), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
