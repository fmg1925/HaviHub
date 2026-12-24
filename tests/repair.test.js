// "Reparar perfil" (src/main/app/repair.js): only files from where they may
// come, checked, and what is known of a mod stays when its platform doesn't answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const services = {};
// (the real ones need Electron)
const stub = (f, exports) => {
  const k = require.resolve(f);
  require.cache[k] = { id: k, filename: k, loaded: true, exports };
};
stub('../src/main/app/services', { need: (n) => services[n] });
stub('../src/main/app/events', { emit() {} });
const http = require('../src/main/util/http');
const { curseforge } = require('../src/main/platforms/curseforge');
const { modrinth } = require('../src/main/platforms/modrinth');
const { Content } = require('../src/main/prism/content');
const { repairInstance } = require('../src/main/app/repair');

test('repair: only from the platforms, checked, and a record goes only when its file is really gone', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-repair-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mods = path.join(dir, 'minecraft', 'mods');
  const index = path.join(mods, '.index');
  fs.mkdirSync(index, { recursive: true });
  const instances = { locate: async () => dir };
  let points = 0;
  Object.assign(services, { instances, content: new Content(instances, path.join(dir, 'cache')), tasks: { run: (n, o, fn) => fn({ progress() {} }) }, history: { snapshot: async () => points++ } });
  const sha1 = crypto.createHash('sha1').update('jar').digest('hex');
  const got = [];
  t.mock.method(http, 'download', async (url, dest, o) => {
    assert.ok(o.hash && o.hashAlgo);
    got.push([url, o.hash]);
    fs.writeFileSync(dest, 'jar');
  });
  const run = async (list) => {
    fs.rmSync(mods, { recursive: true, force: true });
    fs.mkdirSync(index, { recursive: true });
    got.length = 0;
    for (const [n, { url = '', hash = '', format = 'sha1', update = '' }] of Object.entries(list)) fs.writeFileSync(path.join(index, `${n}.pw.toml`), `filename = "${n}.jar"\nname = "${n}"\n[download]\nurl = "${url}"\nhash = "${hash}"\nhash-format = "${format}"\n${update}`);
    const r = await repairInstance('A');
    return { bad: r.problems.map((p) => p.file).sort(), gone: r.removedMetadata, back: r.redownloaded.sort(), left: fs.readdirSync(index).length };
  };
  const mr = '[update.modrinth]\nmod-id = "P"\nversion = "V"\n';
  const cf = '[update.curseforge]\nproject-id = 5\nfile-id = 6\n';
  const secret = path.join(dir, 'secret.txt');
  fs.writeFileSync(secret, 'x');
  const fileUrl = pathToFileURL(secret).href; // (a Windows path's \ would be an escape in the file)

  // addresses that are not a platform's, or with nothing to check them with
  const odd = { a: { url: fileUrl, hash: sha1 }, b: { url: 'http://127.0.0.1:1/x', hash: sha1 }, c: { url: 'https://cdn.modrinth.com.example.org/x', hash: sha1 }, d: { url: 'https://cdn.modrinth.com/x' } };
  assert.deepEqual(await run(odd), { bad: ['a.jar', 'b.jar', 'c.jar', 'd.jar'], gone: [], back: [], left: 4 });
  assert.deepEqual([got, points], [[], 0]);

  // the platform's answer in their place
  t.mock.method(modrinth, 'version', async () => ({ projectId: 'P', files: [{ primary: true, url: 'https://cdn.modrinth.com/y', hashes: { sha1 } }] }));
  assert.deepEqual(await run({ a: { url: fileUrl, update: mr }, b: { url: 'https://cdn.modrinth.com/z', hash: sha1 } }), { bad: [], gone: [], back: ['a.jar', 'b.jar'], left: 2 });
  assert.deepEqual(got.sort(), [['https://cdn.modrinth.com/y', sha1], ['https://cdn.modrinth.com/z', sha1]]);
  assert.equal(points, 1, 'a point of the history first');

  // CurseForge: no answer, not allowed, its own kind of hash, really gone
  let answer = async () => {
    throw new Error('offline');
  };
  let mirror = false;
  t.mock.method(curseforge, 'file', () => answer());
  t.mock.method(curseforge, 'viaMirror', () => mirror);
  const one = { a: { hash: '123', format: 'murmur2', update: cf } };
  assert.deepEqual(await run(one), { bad: ['a.jar'], gone: [], back: [], left: 1 });
  answer = async () => ({ projectId: 5, files: [{ url: null, hashes: { sha1 } }] });
  assert.deepEqual(await run(one), { bad: ['a.jar'], gone: [], back: [], left: 1 });
  answer = async () => ({ projectId: 5, files: [{ url: 'https://edge.forgecdn.net/a', hashes: { sha1 } }] });
  assert.deepEqual(await run(one), { bad: [], gone: [], back: ['a.jar'], left: 1 });
  answer = async () => {
    throw Object.assign(new Error('404'), { status: 404 });
  };
  mirror = true;
  assert.deepEqual(await run(one), { bad: ['a.jar'], gone: [], back: [], left: 1 });
  mirror = false;
  assert.deepEqual(await run(one), { bad: [], gone: ['a.jar'], back: [], left: 0 });
});
