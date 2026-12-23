// Pausing a download: it stops where it is, keeps what arrived and asks only
// for the rest when it goes on; a server that can't send the rest sends it all
// again; cancelling a paused download stops it and leaves nothing behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('../src/main/util/http');
const { TaskManager } = require('../src/main/tasks');

http.setHostRules({ headers: () => null, explain: () => null });
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-pause-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const FILE = crypto.randomBytes(64 * 1024);
const SHA1 = crypto.createHash('sha1').update(FILE).digest('hex');

// a slow server: 4 KB every 10 ms; ranges only if asked to
function server({ ranges = true } = {}) {
  const asked = [];
  http.setFetch(async (url, opts = {}) => {
    const h = opts.headers || {};
    const range = h.Range || h.range;
    asked.push(range || 'all');
    let from = 0;
    let status = 200;
    if (range && ranges) {
      from = Number(/bytes=(\d+)-/.exec(range)[1]);
      status = 206;
    }
    const part = FILE.subarray(from);
    let at = 0;
    const body = new ReadableStream({
      async pull(c) {
        await wait(10);
        if (opts.signal && opts.signal.aborted) return c.error(new Error('aborted'));
        if (at >= part.length) return c.close();
        c.enqueue(part.subarray(at, at + 4096));
        at += 4096;
      },
    });
    return new Response(body, { status, headers: { 'content-length': String(part.length) } });
  });
  return asked;
}

function manager() {
  const events = [];
  return { tm: new TaskManager((name, list) => events.push(list)), events };
}

test('a paused download goes on from where it stopped', async () => {
  const asked = server();
  const { tm } = manager();
  const dest = path.join(tmpdir(), 'big.jar');
  let id;
  let seen = 0;
  const job = tm.run('Descargando', {}, async (task) => {
    id = task.id;
    await http.download('https://cdn.example.net/big.jar', dest, { hash: SHA1, onProgress: (n) => (seen = n) });
  });
  await wait(80);
  const t = tm.list()[0];
  assert.equal(t.pausable, true, 'a task that downloads can be paused');
  assert.equal(tm.pause(id), true);
  assert.equal(tm.list()[0].paused, true);
  assert.equal(tm.list()[0].detail, 'En pausa');
  await wait(60);
  const kept = fs.statSync(`${dest}.part`).size;
  assert.ok(kept > 0 && kept < FILE.length, `part kept: ${kept}`);
  await wait(120);
  assert.equal(fs.statSync(`${dest}.part`).size, kept, 'nothing arrives while paused');
  assert.equal(tm.list()[0].status, 'running', 'paused is still unfinished');
  assert.equal(tm.resume(id), true);
  await job;
  assert.deepEqual(fs.readFileSync(dest), FILE);
  assert.equal(fs.existsSync(`${dest}.part`), false);
  assert.equal(asked.length, 2);
  assert.equal(asked[1], `bytes=${kept}-`, 'only the rest was asked for');
  assert.equal(seen, FILE.length);
  assert.equal(tm.list()[0].status, 'done');
  assert.equal(tm.list()[0].paused, false);
});

test('a server that cannot send the rest sends the whole file again', async () => {
  const asked = server({ ranges: false });
  const { tm } = manager();
  const dest = path.join(tmpdir(), 'big.jar');
  let id;
  const job = tm.run('Descargando', {}, async (task) => {
    id = task.id;
    await http.download('https://cdn.example.net/big.jar', dest, { hash: SHA1 });
  });
  await wait(80);
  tm.pause(id);
  await wait(60);
  tm.resume(id);
  await job;
  assert.deepEqual(fs.readFileSync(dest), FILE);
  assert.equal(asked.length, 2);
});

test('files waiting their turn wait while paused', async () => {
  server();
  http.setLimits({ downloads: 1, writes: 6, stallSeconds: 45 });
  const { tm } = manager();
  const dir = tmpdir();
  let id;
  const job = tm.run('Descargando', {}, async (task) => {
    id = task.id;
    await Promise.all([1, 2, 3].map((i) => http.download(`https://cdn.example.net/${i}.jar`, path.join(dir, `${i}.jar`))));
  });
  await wait(50);
  tm.pause(id);
  await wait(250);
  const done = fs.readdirSync(dir).filter((f) => f.endsWith('.jar'));
  assert.equal(done.length, 0, 'nothing finished while paused');
  tm.resume(id);
  await job;
  assert.deepEqual(fs.readdirSync(dir).sort(), ['1.jar', '2.jar', '3.jar']);
  http.setLimits({ downloads: 6, writes: 6, stallSeconds: 45 });
});

test('cancelling a paused download stops it and leaves nothing behind', async () => {
  server();
  const { tm } = manager();
  const dest = path.join(tmpdir(), 'big.jar');
  let id;
  const job = tm.run('Descargando', {}, async (task) => {
    id = task.id;
    await http.download('https://cdn.example.net/big.jar', dest);
  });
  await wait(80);
  tm.pause(id);
  await wait(40);
  assert.equal(await tm.cancel(id), true);
  await assert.rejects(job, (e) => e.code === 'CANCELLED');
  assert.equal(tm.list()[0].status, 'cancelled');
  assert.equal(fs.existsSync(dest), false);
  assert.equal(fs.existsSync(`${dest}.part`), false);
});

test('only tasks that download, and can be stopped, offer a pause', async () => {
  server();
  const { tm } = manager();
  let release;
  const job = tm.run('Moviendo', { cancelable: false }, async () => {
    await http.download('https://cdn.example.net/x.jar', path.join(tmpdir(), 'x.jar'));
    await new Promise((r) => (release = r));
  });
  const other = tm.run('Copiando', {}, () => wait(50));
  await wait(20);
  const [copy, move] = tm.list();
  assert.equal(copy.pausable, false);
  assert.equal(tm.pause(copy.id), false);
  await wait(900);
  assert.equal(move.pausable, false);
  assert.equal(tm.pause(move.id), false);
  release();
  await Promise.all([job, other]);
});

// Paused once its last download had ended: what is left (unpacking, writing the
// profile) can't stop half way, but the task doesn't end behind a "paused" sign
test('a task paused after its downloads waits to be resumed before it ends', async () => {
  const tm = new TaskManager(() => {});
  let go;
  const unpacking = new Promise((r) => (go = r));
  const run = tm.run('Instalando', {}, async (task) => {
    task.markPausable();
    task.progress(0.95);
    await unpacking;
    task.progress(0.98, 'Terminando');
    return 'ready';
  });
  const { id } = tm.list()[0];
  assert.equal(tm.pause(id), true);
  go();
  await new Promise((r) => setTimeout(r, 50));
  let t = tm.list()[0];
  assert.deepEqual([t.status, t.paused, t.progress, t.detail], ['running', true, 0.95, 'En pausa']);
  tm.resume(id);
  assert.equal(await run, 'ready');
  t = tm.list()[0];
  assert.deepEqual([t.status, t.paused, t.progress], ['done', false, 1]);
});
