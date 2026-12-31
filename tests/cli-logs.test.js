// /logs (src/cli/logs.js): the game's console as it is written
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { follow, logs } = require('../src/cli/logs');
const { fakeSession, fakeUi } = require('./helpers/cli');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-logs-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));
let n = 0;
const file = (text) => {
  const f = path.join(work, `${++n}.log`);
  if (text !== undefined) fs.writeFileSync(f, text);
  return f;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await sleep(5);
  }
  assert.fail(`never: ${fn}`);
}
const some = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);

test('the last 200 lines first, and then what is added', async () => {
  const f = file(`${some(1, 500).join('\n')}\n`);
  const got = [];
  const stop = await follow(f, (l) => got.push(...l), { every: 5 });
  assert.deepEqual(got, some(301, 500));
  fs.appendFileSync(f, 'line 501\nline 502\n');
  await until(() => got.length === 202);
  assert.deepEqual(got.slice(-2), ['line 501', 'line 502']);
  stop();
  fs.appendFileSync(f, 'line 503\n');
  await sleep(30);
  assert.equal(got.length, 202);
});

test('only the end of a huge one is read, and from the start of a line', async () => {
  const f = file(`${'x'.repeat(3000000)}\n${some(1, 3).join('\n')}\n`);
  const got = [];
  (await follow(f, (l) => got.push(...l), { every: 5 }))();
  assert.deepEqual(got, some(1, 3));
});

test('a line, or a letter, that comes in two parts is said whole and once', async () => {
  const f = file('a\n');
  const got = [];
  const stop = await follow(f, (l) => got.push(...l), { every: 5 });
  const ñ = Buffer.from('ñ');
  fs.appendFileSync(f, Buffer.concat([Buffer.from('ma'), ñ.subarray(0, 1)]));
  await sleep(30);
  assert.deepEqual(got, ['a']);
  fs.appendFileSync(f, Buffer.concat([ñ.subarray(1), Buffer.from('ana\n')]));
  await until(() => got.length === 2);
  assert.equal(got[1], 'mañana');
  stop();
});

test('one that got to its limit and lost its middle: its last lines, not all of it again', async () => {
  const start = `${'='.repeat(80)}\n`;
  const f = file(`${start}${some(1, 2000).join('\n')}\n`);
  const got = [];
  const stop = await follow(f, (l) => got.push(...l), { every: 5 });
  got.length = 0;
  fs.writeFileSync(`${f}.tmp`, `${start}${some(1001, 2001).join('\n')}\n`);
  fs.renameSync(`${f}.tmp`, f);
  await until(() => got.length > 0);
  fs.appendFileSync(f, 'line 2002\n');
  await until(() => got.includes('line 2002'));
  assert.deepEqual(got, some(1802, 2002));
  stop();
});

test('made anew for another start of the game: from its beginning, shorter or longer', async () => {
  const f = file('old 1\nold 2\n');
  const got = [];
  const stop = await follow(f, (l) => got.push(...l), { every: 5 });
  fs.writeFileSync(f, 'new\n');
  await until(() => got.includes('new'));
  fs.rmSync(f);
  fs.writeFileSync(f, `${some(1, 20).join('\n')}\n`);
  await until(() => got.includes('line 20'));
  assert.deepEqual(got, ['old 1', 'old 2', 'new', ...some(1, 20)]);
  stop();
});

const inst = { id: 'pvp', name: 'PvP' };
const ctxOf = (f, { interactive = true, signal } = {}) => ({
  session: fakeSession({ 'logs.read': () => ({ text: '', size: fs.existsSync(f) ? fs.statSync(f).size : 0, path: f }) }),
  ui: { ...fakeUi(), interactive },
  signal: signal || new AbortController().signal,
});

test('the command: until the person goes back, and nothing in it reaches the screen as an order', async () => {
  const c = new AbortController();
  const ctx = ctxOf(file('one\x1b[2J\x1b]0;title\x07\n'), { signal: c.signal });
  const p = logs(ctx, inst, { every: 5 });
  await until(() => ctx.ui.out());
  assert.equal(ctx.ui.out(), 'one');
  c.abort();
  assert.equal(await p, 0);
  assert.deepEqual(ctx.session.asked, [['logs.read', 'pvp', 'logs/havihub-console.log']]);
});

test('no console yet, and no screen to follow it on', async () => {
  const none = ctxOf(file());
  assert.equal(await logs(none, inst), 1);
  assert.match(none.ui.errors(), /PvP todavía no tiene consola/);
  const piped = ctxOf(file('one\ntwo'), { interactive: false });
  assert.equal(await logs(piped, inst), 0);
  assert.equal(piped.ui.out(), 'one\ntwo'); // (its last line too, though it has no end yet)
});
