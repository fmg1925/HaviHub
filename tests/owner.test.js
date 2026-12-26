// One process works on Havi Hub's data at a time (src/main/app/owner.js):
// real processes that ask for it at once, that die, and an older window that
// knows nothing of this
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { own, ownerOf, oldWindowOpen } = require('../src/main/app/owner');

const skip = process.platform !== 'linux' && 'the terminal is only for Linux';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-own-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));
let n = 0;
const folder = () => {
  const d = path.join(work, String(++n));
  fs.mkdirSync(d);
  return d;
};
const lockOf = (d) => path.join(d, 'owner.lock');
const leftovers = (d) => fs.readdirSync(d).filter((f) => f !== 'owner.lock');

// processes that are ready first and then ask all at once; each stays until told
async function ask(dir, count) {
  const code = `const {own}=require(${JSON.stringify(path.join(__dirname, '../src/main/app/owner'))});
    process.stdout.write('ready\\n');process.stdin.once('data',async()=>{const r=await own(${JSON.stringify(dir)},'terminal');process.stdout.write(JSON.stringify({pid:process.pid,owned:r.owned,by:r.owner&&r.owner.pid})+'\\n')});`;
  const kids = Array.from({ length: count }, () => spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'inherit'] }));
  for (const k of kids) k.lines = lines(k.stdout);
  for (const k of kids) assert.equal(await k.lines(), 'ready');
  for (const k of kids) k.stdin.write('go\n');
  const said = [];
  for (const k of kids) said.push(JSON.parse(await k.lines()));
  return { kids, said, owners: said.filter((s) => s.owned) };
}
function lines(stream) {
  let buf = '';
  const waiting = [];
  const have = [];
  stream.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) (waiting.shift() || ((l) => have.push(l)))(buf.slice(0, i));
  });
  return () => (have.length ? Promise.resolve(have.shift()) : new Promise((r) => waiting.push(r)));
}
async function kill(kids) {
  for (const k of kids) {
    const gone = once(k, 'exit');
    k.kill('SIGKILL');
    await gone;
  }
}

test('many at once: one has it, and the others are told who', { skip }, async () => {
  const dir = folder();
  const { kids, said, owners } = await ask(dir, 12);
  try {
    assert.equal(owners.length, 1);
    for (const s of said) if (!s.owned) assert.equal(s.by, owners[0].pid);
    assert.equal((await ownerOf(dir)).pid, owners[0].pid);
    assert.deepEqual(leftovers(dir), []);
    assert.equal(fs.statSync(lockOf(dir)).mode & 0o777, 0o600);
  } finally {
    await kill(kids);
  }
});

test('the owner dies without a word: one of many takes its place', { skip }, async () => {
  const dir = folder();
  const first = await ask(dir, 1);
  assert.equal(first.owners.length, 1);
  await kill(first.kids);
  assert.equal(await ownerOf(dir), null);
  const { kids, owners } = await ask(dir, 12);
  try {
    assert.equal(owners.length, 1);
    assert.deepEqual(leftovers(dir), []);
  } finally {
    await kill(kids);
  }
});

test('the same pid, given to another program since: an old lock', { skip }, async () => {
  const dir = folder();
  fs.writeFileSync(lockOf(dir), JSON.stringify({ pid: process.pid, started: '1', kind: 'window', version: '1' }));
  assert.equal(await ownerOf(dir), null);
  const r = await own(dir, 'terminal');
  assert.equal(r.owned, true);
  r.release();
});

test('a lock that says nothing (the disk was full, a power cut) is an old one', { skip }, async () => {
  const dir = folder();
  fs.writeFileSync(lockOf(dir), '');
  const r = await own(dir, 'window');
  assert.equal(r.owned, true);
  assert.equal((await ownerOf(dir)).kind, 'window');
  r.release();
  assert.ok(!fs.existsSync(lockOf(dir)));
});

test("giving it back never takes away another one's", { skip }, async () => {
  const dir = folder();
  const mine = await own(dir, 'terminal');
  fs.rmSync(lockOf(dir));
  const { kids, owners } = await ask(dir, 1);
  try {
    assert.equal(owners.length, 1);
    mine.release();
    assert.equal((await ownerOf(dir)).pid, owners[0].pid);
  } finally {
    await kill(kids);
  }
});

test('a folder where it cannot be written is an error, not a yes', { skip: skip || (process.getuid && process.getuid() === 0 && 'root writes anywhere') }, async () => {
  const dir = folder();
  fs.chmodSync(dir, 0o500);
  await assert.rejects(own(dir, 'terminal'), { code: 'EACCES' });
  fs.chmodSync(dir, 0o700);
});

test("an older Havi Hub's window: told by Chromium's own socket", { skip }, async () => {
  const dir = folder();
  assert.equal(await oldWindowOpen(dir), false);
  const at = path.join(dir, 's');
  const server = net.createServer((s) => s.on('error', () => {})).listen(at);
  await once(server, 'listening');
  fs.symlinkSync(at, path.join(dir, 'SingletonSocket'));
  assert.equal(await oldWindowOpen(dir), true);
  server.close();
  await once(server, 'close');
  assert.equal(await oldWindowOpen(dir), false); // (left behind by a crash)
});
