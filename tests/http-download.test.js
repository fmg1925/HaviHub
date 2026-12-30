// Downloading a file: into a part file, checked, then put in place in one
// step. Whatever goes wrong on the way, what was there stays.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const http = require('../src/main/util/http');
const store = require('../src/main/contentStore');
const { TaskManager } = require('../src/main/tasks');

http.setHostRules({ headers: () => null, explain: () => null });
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-download-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const URL_ = 'https://cdn.example.net/a.jar';

// an answer that sends `data` piece by piece; cutAt: the connection breaks there
function slow(data, { status = 200, headers = {}, cutAt = Infinity, step = 1024, every = 2, signal } = {}) {
  let at = 0;
  const body = new ReadableStream({
    async pull(c) {
      await wait(every);
      if (signal && signal.aborted) return c.error(new Error('aborted'));
      if (at >= cutAt) return c.error(new TypeError('terminated'));
      if (at >= data.length) return c.close();
      c.enqueue(data.subarray(at, Math.min(at + step, cutAt)));
      at += step;
    },
  });
  return new Response(body, { status, headers });
}
const lengthOf = (b) => ({ 'content-length': String(b.length) });

test('the same file asked for several times at once: every one ends well', async () => {
  const dir = tmpdir();
  const data = crypto.randomBytes(8 * 1024);
  http.setFetch(async () => slow(data, { headers: lengthOf(data) }));
  const dest = path.join(dir, 'lib.jar');
  await Promise.all([1, 2].map(() => http.download(URL_, dest, { hash: sha1(data) })));
  assert.deepEqual(fs.readFileSync(dest), data);
  assert.deepEqual(fs.readdirSync(dir), ['lib.jar']);

  // the same through the shared store: not there yet, then there
  const root = tmpdir();
  store.configure({ root: () => root, enabled: () => true, busy: () => false });
  const mods = path.join(root, 'mods');
  for (const round of ['new', 'in the store']) {
    await Promise.all([1, 2, 3].map(() => store.download(URL_, path.join(mods, 'lib.jar'), { sha1: sha1(data), hash: sha1(data), hashAlgo: 'sha1' })));
    assert.deepEqual(fs.readFileSync(path.join(mods, 'lib.jar')), data, round);
    assert.deepEqual(fs.readdirSync(mods), ['lib.jar'], round);
  }
});

test('two links to one file: put in place, and the other name is gone', async () => {
  const dir = tmpdir();
  const [a, b, c] = ['store', 'dest', 'dest.part'].map((n) => path.join(dir, n));
  fs.writeFileSync(a, 'x');
  try {
    fs.linkSync(a, b);
    fs.linkSync(a, c);
  } catch {
    return; // no hard links on this disk
  }
  await http.putInPlace(c, b);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['dest', 'store']);
});

test('a file shared with another profile is replaced, never written through', async () => {
  const dir = tmpdir();
  const mine = path.join(dir, 'mod.jar');
  const other = path.join(dir, 'other.jar');
  fs.writeFileSync(other, 'one');
  try {
    fs.linkSync(other, mine);
  } catch {
    return;
  }
  http.setFetch(async () => new Response('two'));
  await http.download(URL_, mine);
  assert.equal(fs.readFileSync(mine, 'utf8'), 'two');
  assert.equal(fs.readFileSync(other, 'utf8'), 'one');
});

test('cut half way: asked for again, and a disk that is full is not', async () => {
  const dir = tmpdir();
  const data = crypto.randomBytes(8 * 1024);
  let calls = 0;
  http.setFetch(async () => (++calls === 1 ? slow(data, { headers: lengthOf(data), cutAt: 4096 }) : slow(data, { headers: lengthOf(data) })));
  await http.download(URL_, path.join(dir, 'a.jar'), { hash: sha1(data) });
  assert.equal(calls, 2);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'a.jar')), data);

  // with no hash, a short answer is told by its length
  calls = 0;
  http.setFetch(async () => (++calls === 1 ? slow(data.subarray(0, 1024), { headers: lengthOf(data) }) : slow(data, { headers: lengthOf(data) })));
  await http.download(URL_, path.join(dir, 'b.jar'));
  assert.equal(calls, 2);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'b.jar')), data);

  // (a packed answer's length is not the file's)
  http.setFetch(async () => slow(data, { headers: { 'content-length': '10', 'content-encoding': 'gzip' } }));
  await http.download(URL_, path.join(dir, 'c.jar'));

  calls = 0;
  http.setFetch(async () => {
    calls++;
    return slow(data, { headers: lengthOf(data) });
  });
  const create = fs.createWriteStream;
  fs.createWriteStream = (...a) => {
    const s = create(...a);
    s._write = (_c, _e, cb) => cb(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    s._writev = (_c, cb) => cb(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    return s;
  };
  fs.writeFileSync(path.join(dir, 'd.jar'), 'old');
  try {
    await assert.rejects(http.download(URL_, path.join(dir, 'd.jar')), (e) => e.code === 'ENOSPC');
  } finally {
    fs.createWriteStream = create;
  }
  assert.equal(calls, 1);
  assert.equal(fs.readFileSync(path.join(dir, 'd.jar'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.jar', 'b.jar', 'c.jar', 'd.jar']);
});

test('cancelled while the server is asked again: no more requests and no file', async () => {
  const dir = tmpdir();
  const ctrl = new AbortController();
  let calls = 0;
  http.setFetch(async () => {
    calls++;
    setTimeout(() => ctrl.abort(), 20);
    return new Response('busy', { status: 503 });
  });
  await assert.rejects(http.download(URL_, path.join(dir, 'a.jar'), { signal: ctrl.signal }), (e) => e.code === 'CANCELLED');
  await wait(900);
  assert.equal(calls, 1);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('only https, and a file of this computer only for who may ask for one', async () => {
  const dir = tmpdir();
  const src = path.join(dir, 'src.jar');
  const dest = path.join(dir, 'dest.jar');
  fs.writeFileSync(src, 'x');
  http.setFetch(async () => new Response('y'));
  await assert.rejects(http.download(pathToFileURL(src).href, dest));
  await assert.rejects(http.download('http://cdn.example.net/a.jar', dest, { allowFile: true }));
  fs.writeFileSync(dest, 'old');
  await assert.rejects(http.download(pathToFileURL(src).href, dest, { allowFile: true, hash: sha1('other') }), (e) => e.code === 'HASH_MISMATCH');
  assert.equal(fs.readFileSync(dest, 'utf8'), 'old');
  await http.download(pathToFileURL(src).href, dest, { allowFile: true, hash: sha1('x') });
  assert.equal(fs.readFileSync(dest, 'utf8'), 'x');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['dest.jar', 'src.jar']);
});

// paused after some bytes, then gone on with; `answer(n, headers)`: the nth answer
async function pausedOnce(answer, opts = {}) {
  const dir = tmpdir();
  const dest = path.join(dir, 'a.jar');
  const tm = new TaskManager(() => {});
  const asked = [];
  http.setFetch(async (_u, o = {}) => {
    asked.push(o.headers || {});
    return answer(asked.length, o.headers || {}, o.signal);
  });
  let id;
  let seen = 0;
  const job = tm.run('x', {}, async (task) => {
    id = task.id;
    await http.download(URL_, dest, { ...opts, onProgress: (n) => (seen = n) });
  });
  job.catch(() => {});
  // (received, and on the disk: with nothing there yet, the whole file is asked for)
  const onDisk = () => fs.statSync(`${dest}.part`, { throwIfNoEntry: false })?.size || 0;
  for (let i = 0; i < 500 && (seen < 4096 || !onDisk()); i++) await wait(5);
  tm.pause(id);
  await wait(50);
  tm.resume(id);
  await job;
  assert.deepEqual(fs.readdirSync(dir), ['a.jar']);
  return { asked, data: fs.readFileSync(dest) };
}
const rangeAt = (h) => Number(/bytes=(\d+)-/.exec(h.Range || '')?.[1]);

test('gone on with after a pause only when it still is the same file', async () => {
  const one = crypto.randomBytes(64 * 1024);
  const two = crypto.randomBytes(64 * 1024);
  const rest = (data, h, etag) => slow(data.subarray(rangeAt(h)), { status: 206, step: 16384, headers: { etag, 'content-range': `bytes ${rangeAt(h)}-${data.length - 1}/${data.length}` } });
  const all = (data, etag, signal) => slow(data, { every: 5, signal, headers: { ...lengthOf(data), ...(etag ? { etag } : {}) } });

  const same = await pausedOnce((n, h, s) => (n === 1 ? all(one, '"1"', s) : rest(one, h, '"1"')));
  assert.deepEqual(same.data, one);
  assert.equal(same.asked[1]['If-Range'], '"1"');
  assert.equal(same.asked.length, 2);

  // the server has a new file under that address: from the start, never half of each
  const changed = await pausedOnce((n, h, s) => (n === 1 ? all(one, '"1"', s) : h.Range ? rest(two, h, '"2"') : slow(two, { step: 16384, headers: lengthOf(two) })));
  assert.deepEqual(changed.data, two);

  // nothing tells the file by: asked for whole
  const nameless = await pausedOnce((n, _h, s) => (n === 1 ? all(one, '', s) : slow(one, { step: 16384 })));
  assert.equal(nameless.asked[1].Range, undefined);
  assert.deepEqual(nameless.data, one);

  // a part that starts somewhere else is not the rest
  const shifted = await pausedOnce((n, h, s) => (n === 1 ? all(one, '"1"', s) : h.Range ? slow(one, { status: 206, headers: { 'content-range': `bytes 0-${one.length - 1}/${one.length}` } }) : slow(one, { step: 16384 })), {
    hash: sha1(one),
  });
  assert.deepEqual(shifted.data, one);
});

test('a server that says to wait is asked nothing until then, by anybody', async () => {
  const times = [];
  const t0 = Date.now();
  http.setFetch(async () => {
    times.push(Date.now() - t0);
    return times.length === 1 ? new Response('', { status: 429, headers: { 'retry-after': '1' } }) : Response.json({ ok: true });
  });
  const first = http.getJson('https://api.busy.example/1');
  await wait(50);
  const others = [2, 3].map((n) => http.getJson(`https://api.busy.example/${n}`));
  assert.deepEqual(await Promise.all([first, ...others]), [{ ok: true }, { ok: true }, { ok: true }]);
  assert.equal(times.length, 4);
  assert.ok(times[1] >= 950, `asked again after ${times[1]} ms`);
});

test('an answer whose body never ends: a limit of time, of size, and Cancel', async () => {
  const stuck = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"a":')) }));
  http.setFetch(async () => stuck());
  await assert.rejects(http.getJson(URL_, { timeout: 60 }), (e) => e.code === 'NETWORK');
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 30);
  const t0 = Date.now();
  await assert.rejects(http.getJson(URL_, { signal: ctrl.signal }), (e) => e.code === 'CANCELLED');
  assert.ok(Date.now() - t0 < 5000);

  let sent = 0;
  http.setFetch(async () => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(((sent += 1024), 1024))) })));
  await assert.rejects(http.getBuffer(URL_, { max: 10 * 1024 }), /demasiado grande/);
  assert.ok(sent < 64 * 1024, `${sent} bytes taken`);
  // (and a byte order mark before the JSON is no problem)
  http.setFetch(async () => new Response('\uFEFF{"a":1}'));
  assert.deepEqual(await http.getJson(URL_), { a: 1 });
});
