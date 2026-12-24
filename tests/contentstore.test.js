// Shared content store: the same mod in several profiles is one file on disk,
// a file already in the store is installed without downloading it, and the
// unused ones are trimmed to the cache limit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('../src/main/util/http');
const store = require('../src/main/contentStore');

http.setHostRules({ headers: () => null, explain: () => null });
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

function setup(limitBytes = 1024 ** 3) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-store-'));
  let on = true;
  store.configure({ root: () => data, enabled: () => on, limitBytes: () => limitBytes });
  const profile = (name) => {
    const g = path.join(data, 'instances', name, 'minecraft');
    fs.mkdirSync(path.join(g, 'mods'), { recursive: true });
    return g;
  };
  return { data, profile, off: () => (on = false) };
}

test('two profiles downloading the same mod share one file, the second without downloading', async () => {
  const { profile } = setup();
  const body = 'a mod jar, bytes and all';
  let fetches = 0;
  http.setFetch(async () => (fetches++, new Response(body, { status: 200 })));
  const a = path.join(profile('A'), 'mods', 'sodium.jar');
  const b = path.join(profile('B'), 'mods', 'sodium.jar');
  await store.download('https://cdn.example.net/sodium.jar', a, { hash: sha1(body), hashAlgo: 'sha1' });
  const second = await store.download('https://cdn.example.net/sodium.jar', b, { sha1: sha1(body) });
  assert.equal(fetches, 1);
  assert.equal(second.fromStore, true);
  assert.equal(fs.readFileSync(b, 'utf8'), body);
  assert.equal(fs.statSync(a).ino, fs.statSync(b).ino);
  const s = await store.stats();
  assert.equal(s.files, 1);
  assert.equal(s.inUse, 1);
  assert.equal(s.shared, 1);
  assert.equal(s.savedBytes, body.length);
});

test('a file whose SHA-1 was not checked is hashed, never trusted blindly', async () => {
  const { profile } = setup();
  http.setFetch(async () => new Response('real bytes', { status: 200 }));
  const a = path.join(profile('A'), 'mods', 'x.jar');
  // the URL claims another file: the store keeps it under its real hash
  await store.download('https://cdn.example.net/x.jar', a, { sha1: sha1('something else') });
  const b = path.join(profile('B'), 'mods', 'y.jar');
  let fetches = 0;
  http.setFetch(async () => (fetches++, new Response('something else', { status: 200 })));
  await store.download('https://cdn.example.net/y.jar', b, { sha1: sha1('something else') });
  assert.equal(fetches, 1);
  assert.equal(fs.readFileSync(b, 'utf8'), 'something else');
});

test('removing a mod from a profile leaves the others alone; unused files are trimmed to the limit', async () => {
  const { profile } = setup(0);
  http.setFetch(async (url) => new Response(`content of ${url}`, { status: 200 }));
  const a = path.join(profile('A'), 'mods', 'm.jar');
  const b = path.join(profile('B'), 'mods', 'm.jar');
  await store.download('https://cdn.example.net/m.jar', a);
  await store.download('https://cdn.example.net/m.jar', b);
  fs.rmSync(a);
  assert.equal(fs.readFileSync(b, 'utf8'), 'content of https://cdn.example.net/m.jar');
  assert.deepEqual(await store.prune(), { removed: 0, freedBytes: 0 }); // B still uses it
  fs.rmSync(b);
  const r = await store.prune();
  assert.equal(r.removed, 1);
  assert.equal((await store.stats()).files, 0);
});

test('the cache keeps unused files up to its limit, oldest out first', async () => {
  const { data, profile } = setup(25);
  const g = profile('A');
  for (const [i, body] of ['first file 1', 'second file2', 'third file 3'].entries()) {
    const f = path.join(g, 'mods', `${i}.jar`);
    fs.writeFileSync(f, body);
    await store.adopt(f);
    fs.rmSync(f);
    await new Promise((r) => setTimeout(r, 15));
  }
  const r = await store.prune();
  assert.equal(r.removed, 1);
  const left = (await store.stats()).cacheBytes;
  assert.ok(left <= 25, `${left} bytes left`);
  assert.equal(fs.existsSync(path.join(data, 'havihub-store', 'files', sha1('first file 1').slice(0, 2), sha1('first file 1'))), false);
});

test('merging repeated files across existing profiles', async () => {
  const { profile } = setup();
  const dirs = ['A', 'B', 'C'].map(profile);
  for (const g of dirs) {
    fs.writeFileSync(path.join(g, 'mods', 'jei.jar'), 'jei bytes');
    fs.writeFileSync(path.join(g, 'mods', 'notes.txt'), 'not a mod');
  }
  fs.writeFileSync(path.join(dirs[2], 'mods', 'off.jar.disabled'), 'jei bytes');
  const steps = [];
  const r = await store.dedupe(dirs, (done, total) => steps.push(`${done}/${total}`));
  assert.equal(r.scanned, 4);
  assert.equal(r.linked, 3);
  assert.equal(r.savedBytes, 3 * 'jei bytes'.length);
  assert.equal(steps.at(-1), '4/4');
  const inos = new Set([...dirs.map((g) => path.join(g, 'mods', 'jei.jar')), path.join(dirs[2], 'mods', 'off.jar.disabled')].map((f) => fs.statSync(f).ino));
  assert.equal(inos.size, 1);
  // done again: nothing more to save
  assert.equal((await store.dedupe(dirs)).linked, 0);
  assert.equal(fs.readFileSync(path.join(dirs[0], 'mods', 'notes.txt'), 'utf8'), 'not a mod');
});

test('turned off, it downloads as always and keeps nothing', async () => {
  const { profile, off } = setup();
  off();
  let fetches = 0;
  http.setFetch(async () => (fetches++, new Response('bytes', { status: 200 })));
  const a = path.join(profile('A'), 'mods', 'a.jar');
  const b = path.join(profile('B'), 'mods', 'a.jar');
  await store.download('https://cdn.example.net/a.jar', a, { sha1: sha1('bytes') });
  await store.download('https://cdn.example.net/a.jar', b, { sha1: sha1('bytes') });
  assert.equal(fetches, 2);
  assert.notEqual(fs.statSync(a).ino, fs.statSync(b).ino);
});

test('a copy changed in place (by a game) is never handed on: a new profile downloads the real one', async () => {
  const { profile } = setup();
  const body = 'the real mod';
  let fetches = 0;
  http.setFetch(async () => (fetches++, new Response(body, { status: 200 })));
  const a = path.join(profile('A'), 'mods', 'm.jar');
  await store.download('https://cdn.example.net/m.jar', a, { hash: sha1(body), hashAlgo: 'sha1' });
  // written through profile A's link: the store's copy changes too
  fs.writeFileSync(a, 'WITH A BACKDOOR');
  const c = path.join(profile('C'), 'mods', 'm.jar');
  const r = await store.download('https://cdn.example.net/m.jar', c, { hash: sha1(body), hashAlgo: 'sha1', sha1: sha1(body) });
  assert.notEqual(r.fromStore, true);
  assert.equal(fetches, 2);
  assert.equal(fs.readFileSync(c, 'utf8'), body);
  assert.notEqual(fs.statSync(a).ino, fs.statSync(c).ino);
});

test('a SHA-1 that does not match the file is not taken: nothing goes in the store under it', async () => {
  const { profile, data } = setup();
  const f = path.join(profile('A'), 'mods', 'x.jar');
  fs.writeFileSync(f, 'something else');
  const lie = sha1('a popular mod');
  await store.adopt(f, lie);
  assert.equal(fs.existsSync(path.join(data, 'havihub-store', 'files', lie.slice(0, 2), lie)), false);
});

test('a profile whose game is running gets a copy, not a link, and nothing of it goes in the store', async () => {
  const { profile } = setup();
  const body = 'shared mod';
  http.setFetch(async () => new Response(body, { status: 200 }));
  const a = path.join(profile('A'), 'mods', 's.jar');
  await store.download('https://cdn.example.net/s.jar', a, { hash: sha1(body), hashAlgo: 'sha1' });
  const running = path.join(profile('R'), 'mods');
  store.configure({ busy: (file) => file.startsWith(running) });
  try {
    const r = path.join(running, 's.jar');
    const res = await store.download('https://cdn.example.net/s.jar', r, { sha1: sha1(body) });
    assert.equal(res.fromStore, true);
    assert.equal(fs.readFileSync(r, 'utf8'), body);
    assert.notEqual(fs.statSync(r).ino, fs.statSync(a).ino);
    assert.equal(fs.statSync(r).nlink, 1);
  } finally {
    store.configure({ busy: () => false });
  }
});

test('Windows: a file with a path too long for the sandbox helper is not shared', async (t) => {
  const top = path.resolve('/');
  const long = (n) => top + 'a'.repeat(n - top.length);
  assert.equal(store.tooLong(long(240), 'win32'), false);
  assert.equal(store.tooLong(long(241), 'win32'), true);
  assert.equal(store.tooLong(long(241), 'linux'), false);

  const { profile } = setup();
  const body = 'a mod with a long path';
  http.setFetch(async () => new Response(body, { status: 200 }));
  const short = path.join(profile('A'), 'mods', 'm.jar');
  const far = [1, 2].map((n) => path.join(profile('B'), 'mods', 'x'.repeat(200), `${n}.jar`));
  const { platform } = process;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  await store.download('https://cdn.example.net/m.jar', short, { sha1: sha1(body) });
  for (const f of far) await store.download('https://cdn.example.net/m.jar', f, { hash: sha1(body) });
  assert.equal(fs.statSync(short).nlink, 2, 'the store and this profile');
  for (const f of far) {
    assert.equal(fs.readFileSync(f, 'utf8'), body);
    assert.equal(fs.statSync(f).nlink, 1);
    assert.equal(await store.adopt(f), 0);
    assert.equal(fs.statSync(f).nlink, 1);
  }
});
