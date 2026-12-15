// The accounts' sessions encrypted on disk while no game is open
// (src/main/prism/accountvault.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vault = require('../src/main/prism/accountvault');

// a stand-in for the system's protection: reversible, and never the text itself
const crypt = {
  encrypt: (text) => Buffer.from(Buffer.from(text, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (buf) => Buffer.from(buf.map((b) => b ^ 0x5a)).toString('utf8'),
};
const ACCOUNTS = { formatVersion: 3, accounts: [{ type: 'MSA', msa: { refresh_token: 'R'.repeat(40) }, ygg: { token: 'T'.repeat(40) }, profile: { id: 'a', name: 'Havikun' } }] };

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-vault-'));
  t.after(() => {
    vault.configure({});
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, file: path.join(dir, 'accounts.json') };
}

test('with no game open the sessions are only on disk encrypted, and read back the same', async (t) => {
  const { file } = folder(t);
  vault.configure({ crypt, shouldSeal: () => true });
  fs.writeFileSync(file, JSON.stringify(ACCOUNTS));
  assert.equal(await vault.seal(file), true);
  assert.equal(fs.existsSync(file), false);
  const sealed = fs.readFileSync(vault.sealedOf(file));
  assert.ok(!sealed.includes('RRRRRRRR') && !sealed.includes('Havikun'), 'nothing of the accounts is readable on disk');
  if (process.platform !== 'win32') assert.equal(fs.statSync(vault.sealedOf(file)).mode & 0o777, 0o600);
  assert.deepEqual(await vault.readJson(file), ACCOUNTS);
  // a change made meanwhile (the active account, a new one) stays encrypted
  await vault.writeJson(file, { ...ACCOUNTS, accounts: [...ACCOUNTS.accounts, { type: 'Offline', profile: { id: 'b', name: 'Lan' } }] });
  assert.equal(fs.existsSync(file), false);
  assert.equal((await vault.readJson(file)).accounts.length, 2);
});

test('before the engine starts, its plain file; that file is the newer one until it is encrypted again', async (t) => {
  const { file } = folder(t);
  vault.configure({ crypt, shouldSeal: () => true });
  await vault.writeJson(file, ACCOUNTS);
  assert.equal(await vault.unseal(file), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), ACCOUNTS);
  // the engine renews a session in its plain file: read from there, written there
  fs.writeFileSync(file, JSON.stringify({ ...ACCOUNTS, renewed: true }));
  assert.equal((await vault.readJson(file)).renewed, true);
  await vault.writeJson(file, { ...ACCOUNTS, renewed: 2 });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).renewed, 2);
  // the engine closed: encrypted with what it left
  await vault.seal(file);
  assert.equal(fs.existsSync(file), false);
  assert.equal((await vault.readJson(file)).renewed, 2);
});

test("without the system protection, or outside Havi Hub's folder, nothing is encrypted; turned off, it goes back to plain", async (t) => {
  const { file } = folder(t);
  vault.configure({ crypt: null, shouldSeal: () => true });
  await vault.writeJson(file, ACCOUNTS);
  assert.equal(await vault.seal(file), false);
  assert.ok(fs.existsSync(file));
  vault.configure({ crypt, shouldSeal: () => false });
  assert.equal(await vault.seal(file), false);
  assert.ok(fs.existsSync(file));
  // encrypted, then the setting turned off: plain again
  vault.configure({ crypt, shouldSeal: () => true });
  await vault.seal(file);
  vault.configure({ crypt, shouldSeal: () => false });
  await vault.seal(file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), ACCOUNTS);
  assert.equal(fs.existsSync(vault.sealedOf(file)), false);
});

test("encrypted with a protection this computer no longer has: never written over, and a new sign-in starts a new list", async (t) => {
  const { file } = folder(t);
  vault.configure({ crypt, shouldSeal: () => true });
  await vault.writeJson(file, ACCOUNTS);
  // the keyring was reset
  vault.configure({ crypt: { encrypt: crypt.encrypt, decrypt: () => '\u0000garbage' }, shouldSeal: () => true });
  assert.deepEqual(await vault.readJson(file, { accounts: [] }), { accounts: [] });
  vault.configure({ crypt: null, shouldSeal: () => true });
  await assert.rejects(vault.readText(file), (e) => e.code === 'SEALED');
  // signing in again (engine.js mergeAccounts): the unreadable one is kept aside
  const { mergeAccounts } = require('../src/main/engine');
  vault.configure({ crypt: null, shouldSeal: () => true });
  await mergeAccounts(file, [{ type: 'MSA', profile: { id: 'c', name: 'Nuevo' }, ygg: { token: 'x' } }]);
  assert.deepEqual((await vault.readJson(file)).accounts.map((a) => a.profile.name), ['Nuevo']);
  assert.ok(fs.readdirSync(path.dirname(file)).some((f) => f.startsWith('accounts.json.sealed.unreadable-')));
});
