// Download settings: how many files download at once, and a stuck download
// that stops receiving data is asked for again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('../src/main/util/http');

const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-limits-'));
http.setHostRules({ headers: () => null, explain: () => null });

test('limits are clamped to sane values', () => {
  http.setLimits({ downloads: 0, writes: 99, stallSeconds: 2 });
  assert.deepEqual(http.getLimits(), { downloads: 1, writes: 32, stallSeconds: 10 });
  http.setLimits({ downloads: 'x', writes: 4, stallSeconds: 45 });
  assert.equal(http.getLimits().downloads, 1);
  http.setLimits({ downloads: 6, writes: 6, stallSeconds: 45 });
  assert.deepEqual(http.getLimits(), { downloads: 6, writes: 6, stallSeconds: 45 });
});

test('no more downloads run at once than the setting allows', async () => {
  http.setLimits({ downloads: 2, writes: 6, stallSeconds: 45 });
  let active = 0;
  let peak = 0;
  http.setFetch(async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 30));
    active--;
    return new Response('x', { status: 200 });
  });
  const dir = tmpdir();
  await Promise.all(Array.from({ length: 7 }, (_, i) => http.download(`https://cdn.example.net/${i}.jar`, path.join(dir, `${i}.jar`))));
  assert.equal(peak, 2);
  assert.equal(fs.readdirSync(dir).length, 7);
  http.setLimits({ downloads: 6, writes: 6, stallSeconds: 45 });
});

test('a download that stops receiving data is retried, and gives up after three tries', async () => {
  http.setLimits({ stallMsForTests: 80 });
  let calls = 0;
  const stuck = () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('par'));
        },
      }),
      { status: 200 },
    );
  http.setFetch(async () => (++calls < 3 ? stuck() : new Response('full', { status: 200 })));
  const dest = path.join(tmpdir(), 'a.jar');
  await http.download('https://cdn.example.net/a.jar', dest);
  assert.equal(calls, 3);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'full');
  assert.equal(fs.existsSync(`${dest}.part`), false);

  calls = 0;
  http.setFetch(async () => (calls++, stuck()));
  await assert.rejects(http.download('https://cdn.example.net/b.jar', path.join(path.dirname(dest), 'b.jar')), (e) => e.code === 'STALLED');
  assert.equal(calls, 3);
  http.setLimits({ downloads: 6, writes: 6, stallSeconds: 45 });
});
