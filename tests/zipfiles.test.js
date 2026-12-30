// What comes out of a zip and what goes into one: files that are already there
// are replaced, never written into, and a copy that must be whole says when it can't be.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const zip = require('../src/main/util/zip');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-zip-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const zipOf = (file, entries) => zip.writeZip(file, Object.entries(entries).map(([name, text]) => ({ name, buffer: Buffer.from(text) })));

test('a pack over a file that other profiles share changes only this profile', async (t) => {
  const d = tmpDir(t);
  const [shared, game] = [path.join(d, 'shared'), path.join(d, 'game')];
  fs.mkdirSync(shared);
  fs.mkdirSync(path.join(game, 'mods', '.index'), { recursive: true });
  const names = ['a.jar', 'a.pw.toml'];
  for (const n of names) fs.writeFileSync(path.join(shared, n), 'theirs');
  fs.linkSync(path.join(shared, 'a.jar'), path.join(game, 'mods', 'a.jar'));
  fs.linkSync(path.join(shared, 'a.pw.toml'), path.join(game, 'mods', '.index', 'a.pw.toml'));
  const file = path.join(d, 'p.zip');
  await zipOf(file, { 'overrides/mods/a.jar': 'new', 'overrides/mods/b.jar': 'other', 'overrides/mods/.index/a.pw.toml': 'filename = "a.jar"\n' });
  assert.equal(await zip.extractPrefix(file, 'overrides/', game), 3);
  assert.equal(fs.readFileSync(path.join(game, 'mods', 'a.jar'), 'utf8'), 'new');
  assert.match(fs.readFileSync(path.join(game, 'mods', '.index', 'a.pw.toml'), 'utf8'), /a\.jar/);
  for (const n of names) assert.equal(fs.readFileSync(path.join(shared, n), 'utf8'), 'theirs');
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods')).sort(), ['.index', 'a.jar', 'b.jar']);
});

test('an entry that does not come out whole leaves the file that was there, and no half files', async (t) => {
  const d = tmpDir(t);
  const file = path.join(d, 'p.zip');
  const text = Buffer.alloc(200000, 'havihub ').toString() + Math.random();
  await zipOf(file, { 'mods/a.jar': text });
  // damaged in the middle of the compressed bytes
  const buf = fs.readFileSync(file);
  buf.fill(0xff, 200, 260);
  fs.writeFileSync(file, buf);
  const game = path.join(d, 'game');
  await assert.rejects(zip.extractPrefix(file, '', game));
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods')), []);
  fs.writeFileSync(path.join(game, 'mods', 'a.jar'), 'before');
  await assert.rejects(zip.extractPrefix(file, '', game));
  assert.deepEqual(fs.readdirSync(path.join(game, 'mods')), ['a.jar']);
  assert.equal(fs.readFileSync(path.join(game, 'mods', 'a.jar'), 'utf8'), 'before');
});

test('strict: what is there and cannot be read stops the copy; what is gone does not', async (t) => {
  const d = tmpDir(t);
  const w = path.join(d, 'saves', 'w');
  fs.mkdirSync(path.join(w, 'region'), { recursive: true });
  fs.writeFileSync(path.join(w, 'level.dat'), 'x');
  fs.writeFileSync(path.join(w, 'region', 'r.mca'), 'y');
  const readdir = fsp.readdir;
  let code = 'EIO';
  const m = t.mock.method(fsp, 'readdir', (p, o) => (path.basename(String(p)) === 'region' ? Promise.reject(Object.assign(new Error(code), { code })) : readdir(p, o)));
  assert.equal((await zip.collectFiles(w, '', undefined, d)).length, 1);
  await assert.rejects(zip.collectFiles(w, '', undefined, d, { strict: true }), { code: 'UNREADABLE' });
  code = 'ENOENT';
  assert.equal((await zip.collectFiles(w, '', undefined, d, { strict: true })).length, 1);
  m.mock.restore();

  const items = await zip.collectFiles(w, '', undefined, d, { strict: true });
  assert.equal(items.length, 2);
  const open = fsp.open;
  t.mock.method(fsp, 'open', (p, ...a) => (String(p).endsWith('r.mca') ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' })) : open(p, ...a)));
  await assert.rejects(zip.writeZip(path.join(d, 'a.zip'), items), { code: 'UNREADABLE' });
  fs.rmSync(path.join(w, 'region', 'r.mca'));
  await zip.writeZip(path.join(d, 'b.zip'), items);
});

test('a zip that fails or is cancelled leaves the file that was there, and nothing half written', async (t) => {
  const { runInTask } = require('../src/main/util/cancel');
  const { Readable } = require('node:stream');
  const d = tmpDir(t);
  const dest = path.join(d, 'export.zip');
  await zip.writeZip(dest, [{ name: 'a', buffer: Buffer.from('good') }]);
  const good = async () => {
    assert.deepEqual(fs.readdirSync(d), ['export.zip']);
    assert.equal((await zip.readEntry(dest, 'a')).toString(), 'good');
  };
  const breaking = () => new Readable({ read() { this.destroy(Object.assign(new Error('full'), { code: 'ENOSPC' })); } });
  await assert.rejects(zip.writeZip(dest, [{ name: 'a', buffer: Buffer.from('new') }, { name: 'b', stream: breaking }]), { code: 'ENOSPC' });
  await good();
  // cancelled in the middle of a file that would never end
  const controller = new AbortController();
  let pieces = 0;
  const endless = () => new Readable({ read() { setImmediate(() => { if (++pieces === 5) controller.abort(); this.push(Buffer.alloc(1000, pieces)); }); } });
  await assert.rejects(runInTask({ signal: controller.signal }, () => zip.writeZip(dest, [{ name: 'a', stream: endless }])), { code: 'CANCELLED' });
  await good();
  await zip.writeZip(dest, [{ name: 'a', buffer: Buffer.from('new') }]);
  assert.equal((await zip.readEntry(dest, 'a')).toString(), 'new');
});
