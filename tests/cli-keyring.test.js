// The encrypted accounts from the terminal (src/cli/keyring.js): the same
// program, opened a moment to encrypt or decrypt, played here by a script
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeSafeStorage } = require('../src/cli/keyring');
const vault = require('../src/main/prism/accountvault');

const skip = process.platform !== 'linux' && 'the terminal is only for Linux';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-key-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));
let n = 0;

// a program that writes down how it was called, and answers as the real one:
// "encrypting" here is turning the bytes over
function fake({ backend = 'gnome_libsecret', available = true, body = '' } = {}) {
  const dir = path.join(work, String(++n));
  fs.mkdirSync(dir);
  const exe = path.join(dir, 'havihub');
  const log = path.join(dir, 'log');
  fs.writeFileSync(
    exe,
    `#!${process.execPath}
const fs = require('fs');
const what = process.argv.find((a) => a.startsWith('--havihub-accounts=')).split('=')[1];
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ what, argv: process.argv.slice(2), env: process.env }) + '\\n');
const input = what === 'check' ? Buffer.alloc(0) : fs.readFileSync(0);
const answer = (b) => { const h = Buffer.alloc(8); h.write('HHA1'); h.writeUInt32BE(b.length, 4); return Buffer.concat([h, b]); };
let out = what === 'check' ? Buffer.from(JSON.stringify({ available: ${available}, backend: '${backend}' })) : Buffer.from(input).reverse();
${body}
process.stdout.write(answer(out));
`,
    { mode: 0o755 },
  );
  const calls = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
      : [];
  const make = (more = {}) => makeSafeStorage({ exe, args: ['--x'], cacheFile: () => path.join(dir, 'cache.json'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', XDG_CURRENT_DESKTOP: 'GNOME' }, version: '45', timeout: 3000, ...more });
  return { make, calls, dir };
}

test('there and back, and what is encrypted is told to nobody else', { skip }, () => {
  const f = fake();
  const s = f.make();
  assert.equal(s.isEncryptionAvailable(), true);
  assert.equal(s.getSelectedStorageBackend(), 'gnome_libsecret');
  const text = '{"token":"sécreto\\n"}';
  const box = s.encryptString(text);
  assert.ok(Buffer.isBuffer(box) && !box.equals(Buffer.from(text)));
  assert.equal(s.decryptString(box), text);
  for (const c of f.calls()) {
    assert.ok(!JSON.stringify([c.argv, c.env]).includes('creto'));
    assert.equal(c.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.ok(c.argv.includes('--ozone-platform=headless'));
    assert.equal(c.argv[0], '--x');
    const dir = c.argv.find((a) => a.startsWith('--user-data-dir=')).split('=')[1];
    assert.ok(dir.startsWith(os.tmpdir()) && !fs.existsSync(dir));
  }
  assert.deepEqual(fs.readdirSync(f.dir).sort(), ['cache.json', 'havihub', 'log']);
});

test('opened once for the same accounts, however often they are read', { skip }, () => {
  const f = fake();
  const s = f.make();
  const [a, b] = ['one', 'two'].map((x) => s.encryptString(x));
  for (let i = 0; i < 3; i++) assert.equal(s.decryptString(a), 'one');
  assert.equal(s.decryptString(b), 'two');
  // (the first one after encrypting is a real one: it is what proves the copy good)
  assert.deepEqual(
    f.calls().map((c) => c.what),
    ['encrypt', 'encrypt', 'decrypt', 'decrypt'],
  );
});

test('what the desktop has is asked once, and again on another desktop or version', { skip }, () => {
  const f = fake({ backend: 'basic_text' });
  f.make().isEncryptionAvailable();
  f.make().getSelectedStorageBackend();
  assert.equal(f.calls().length, 1);
  f.make({ version: '46' }).isEncryptionAvailable();
  f.make({ version: '46', env: { ...process.env, XDG_CURRENT_DESKTOP: 'KDE' } }).isEncryptionAvailable();
  assert.equal(f.calls().length, 3);
  // a keyring that is only closed now may be open the next time
  const shut = fake({ available: false });
  assert.equal(shut.make().isEncryptionAvailable(), false);
  assert.equal(shut.make().isEncryptionAvailable(), false);
  assert.equal(shut.calls().length, 2);
});

test('noise around the answer is not the answer', { skip }, () => {
  const s = fake({ body: "process.stdout.write('[warn] HHA1 something\\n'); process.on('exit', () => fs.writeSync(1, 'bye'));" }).make();
  assert.equal(s.decryptString(s.encryptString('abc')), 'abc');
});

test('it fails, hangs, answers half or too much: an error, never a wrong answer', { skip }, () => {
  const bodies = ['process.exit(1);', 'setTimeout(() => {}, 60000); return;', "process.stdout.write('HHA1\\0\\0\\0\\x09abc'); return;", 'out = Buffer.alloc(70e6);', 'process.stdout.write(answer(out)); process.exitCode = 1; return;'];
  for (const body of bodies) {
    const s = fake({ body: body.includes('return') ? `(function () { ${body} })(); if (what) return;` : body }).make({ timeout: 700 });
    assert.throws(() => s.encryptString('abc'), body);
    assert.equal(s.isEncryptionAvailable(), false);
  }
  const none = makeSafeStorage({ exe: path.join(work, 'nowhere'), args: [], cacheFile: () => path.join(work, 'c.json'), version: '1' });
  assert.equal(none.isEncryptionAvailable(), false);
  assert.equal(none.getSelectedStorageBackend(), 'unknown');
});

test('with the vault: a failure leaves the accounts as they were', { skip }, async () => {
  const dir = path.join(work, 'vault');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'accounts.json');
  const text = '{"formatVersion":3,"accounts":[{"a":1}]}';
  const good = fake().make();
  const use = (s) => vault.configure({ crypt: { encrypt: (x) => s.encryptString(x), decrypt: (b) => s.decryptString(b) }, shouldSeal: () => true });
  fs.writeFileSync(file, text);
  use(fake({ body: "if (what === 'decrypt') process.exit(1);" }).make());
  await assert.rejects(vault.seal(file));
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  use(good);
  assert.equal(await vault.seal(file), true);
  const sealed = fs.readFileSync(vault.sealedOf(file));
  use(fake({ body: 'process.exit(1);' }).make());
  await assert.rejects(vault.readText(file), { code: 'SEALED' });
  assert.deepEqual(fs.readFileSync(vault.sealedOf(file)), sealed);
  use(good);
  assert.equal(await vault.readText(file), text);
  vault.configure();
});
