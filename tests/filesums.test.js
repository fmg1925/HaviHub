// The mods' SHA-1, read once for every check, also after opening Havi Hub again
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { FileSums } = require('../src/main/filesums');

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
function place(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-sums-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'mods'));
  const file = path.join(dir, 'mods', 'a.jar');
  fs.writeFileSync(file, 'one');
  return { dir, file };
}

test('read once, also by several at a time and by the next run; again when it changes', async (t) => {
  const { dir, file } = place(t);
  let reads = 0;
  const read = async () => (reads++, sha1(fs.readFileSync(file)));
  const a = new FileSums(() => dir);
  assert.deepEqual(await Promise.all([a.get(file, { read }), a.get(file, { read }), a.get(file, { read })]), Array(3).fill(sha1('one')));
  assert.equal(await a.get(file, { read }), sha1('one'));
  assert.equal(reads, 1);
  await a.save();
  const b = new FileSums(() => dir);
  assert.equal(await b.get(file, { read }), sha1('one'));
  assert.equal(reads, 1);
  fs.writeFileSync(file, 'two!');
  assert.equal(await b.get(file, { read }), sha1('two!'));
  assert.equal(reads, 2);
  assert.equal(await b.get(path.join(dir, 'no.jar')), null);
});

test('one whose size and dates were put back is found out after the game', async (t) => {
  const { dir, file } = place(t);
  const st = fs.statSync(file);
  // what a program that forges everything would leave: the note of the file before
  fs.writeFileSync(path.join(dir, 'sums.json'), JSON.stringify({ version: 1, files: { [file]: [st.size, st.mtimeMs, st.ctimeMs, String(st.ino), sha1('old'), Math.floor(Date.now() / 86400000)] } }));
  const s = new FileSums(() => dir);
  assert.equal(await s.get(file), sha1('old'));
  assert.deepEqual(await s.recheck(path.join(dir, 'mods')), [file]);
  assert.equal(await s.get(file), sha1('one'));
  assert.deepEqual(await s.recheck(path.join(dir, 'mods')), []);
});

test('a damaged list, or no folder for it, only means reading again', async (t) => {
  const { dir, file } = place(t);
  fs.writeFileSync(path.join(dir, 'sums.json'), '{"version":1,"files":{"x":[1],"y":null');
  assert.equal(await new FileSums(() => dir).get(file), sha1('one'));
  assert.equal(await new FileSums().get(file), sha1('one'));
});
