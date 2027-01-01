// The states of the accounts' file: none, encrypted, plain newer, encrypted with another key, an engine open
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vault = require('../src/main/prism/accountvault');
const { EngineManager, startLogin, closeLogins, cleanOldLogins, mergeAccounts, writeIntegrity } = require('../src/main/engine');
const { Accounts, profileFor } = require('../src/main/prism/accounts');
const { Launcher } = require('../src/main/prism/launch');
const http = require('../src/main/util/http');
const { encodePng } = require('../scripts/png.cjs');
const crypt = { encrypt: (t) => Buffer.from(Buffer.from(t, 'utf8').map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8') };
const throws = {
  encrypt: crypt.encrypt,
  decrypt: () => {
    throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
  },
};
// a new key: opens what it wrote, not the old file
const key2 = {
  encrypt: (t) => Buffer.concat([Buffer.from('k2'), crypt.encrypt(t)]),
  decrypt: (b) => {
    if (b.subarray(0, 2).toString() !== 'k2') throw new Error('Error while decrypting');
    return crypt.decrypt(b.subarray(2));
  },
};
const garbage = { encrypt: crypt.encrypt, decrypt: () => '\u0000\ufffdgarbage' };
const on = (c = crypt, should = true) => vault.configure({ crypt: c, shouldSeal: () => should });
const msa = (id, x = {}) => ({
  type: 'MSA',
  msa: { refresh_token: `REFRESH-${id}-${'R'.repeat(20)}` },
  ygg: { token: `T-${id}`, exp: Date.now() / 1000 + 80000 },
  profile: { id, name: `N${id}`, capes: [], skin: { id: '', url: '', variant: '' } },
  ...x,
});
const list = (...a) => ({ formatVersion: 3, accounts: a });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ids = async (f) => (await vault.readJson(f)).accounts.map((a) => a.profile.id);
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-accounts-'));
  t.after(() => {
    vault.configure({});
    http.setFetch(null);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, file: path.join(dir, 'accounts.json'), asides: () => fs.readdirSync(dir).filter((f) => f.includes('.unreadable-')) };
}
const openAside = (dir, n) => JSON.parse(crypt.decrypt(fs.readFileSync(path.join(dir, n)).subarray(vault.forTests.MAGIC.length)));

for (const [n, c] of [
  ['throws', key2],
  ['hands back garbage', garbage],
  ['is not there', null],
])
  test(`a sign-in when the key ${n}: the new account stays, the old file is aside`, async (t) => {
    const { dir, file, asides } = folder(t);
    on();
    await vault.writeJson(file, list(msa('a'), msa('b')));
    on(c);
    await assert.rejects(vault.readText(file), { code: 'SEALED' });
    await assert.rejects(new Accounts({ accountsFile: () => file }).setActive('a'), { code: 'SEALED' });
    assert.equal(asides().length, 0);
    await mergeAccounts(file, [msa('n')]);
    assert.equal(asides().length, 1);
    assert.deepEqual(
      openAside(dir, asides()[0]).accounts.map((a) => a.profile.id),
      ['a', 'b'],
    );
    if (c !== garbage) assert.deepEqual(await ids(file), ['n']);
  });
test('encrypting over a file that can not be opened puts it aside, in every branch', async (t) => {
  for (const [n, c, should] of [
    ['another key', key2, true],
    ['no keyring', null, true],
    ['the setting off', key2, false],
  ]) {
    const { dir, file, asides } = folder(t);
    on();
    await vault.writeJson(file, list(msa('a'), msa('b')));
    fs.writeFileSync(file, JSON.stringify(list(msa('n'))));
    on(c, should);
    await vault.seal(file);
    assert.deepEqual(await ids(file), ['n'], n);
    assert.equal(asides().length, 1, n);
    on();
    assert.deepEqual(
      openAside(dir, asides()[0]).accounts.map((a) => a.profile.id),
      ['a', 'b'],
      n,
    );
  }
});
test('the normal turn leaves nothing aside; the setting off goes back to plain', async (t) => {
  const { dir, file, asides } = folder(t);
  on();
  await vault.writeJson(file, list(msa('a')));
  await vault.unseal(file);
  fs.writeFileSync(file, JSON.stringify(list(msa('a'), msa('b'))));
  assert.equal(await vault.seal(file), true);
  assert.deepEqual(fs.readdirSync(dir), ['accounts.json.sealed']);
  on(crypt, false);
  await vault.seal(file);
  assert.deepEqual(fs.readdirSync(dir), ['accounts.json']);
  assert.deepEqual(await ids(file), ['a', 'b']);
  assert.equal(asides().length, 0);
});
test('no file, an empty list and a damaged file', async (t) => {
  const { dir, file } = folder(t);
  on();
  assert.equal(await vault.seal(file), false);
  assert.equal(await vault.unseal(file), false);
  await assert.rejects(new Accounts({ accountsFile: () => file }).setActive('a'), { code: 'ENOENT' });
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.writeFileSync(file, '{ broken');
  await assert.rejects(mergeAccounts(file, [msa('n')]));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
  fs.writeFileSync(file, '');
  assert.equal(await vault.seal(file), false);
  assert.ok(fs.existsSync(file));
});
test('a game that starts while the accounts wait to be encrypted finds its file', async (t) => {
  const { file } = folder(t);
  on();
  fs.writeFileSync(file, JSON.stringify(list(msa('a'))));
  let open = false;
  let p = vault.seal(file, { when: () => !open });
  open = true;
  const u = vault.unseal(file);
  await p;
  await u;
  assert.ok(fs.existsSync(file));
  open = false;
  let n = 0;
  p = vault.seal(file, { when: () => ++n < 2 });
  assert.equal(await p, false);
  assert.ok(fs.existsSync(file)); // started in the middle
  assert.equal(await vault.seal(file, { when: () => true }), true);
  assert.ok(!fs.existsSync(file));
  assert.deepEqual(await ids(file), ['a']);
});
test('a write that fails leaves the plain file', async (t) => {
  const { dir, file } = folder(t);
  on();
  fs.writeFileSync(file, JSON.stringify(list(msa('a'))));
  const real = fsp.rename;
  fsp.rename = async () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  };
  try {
    await assert.rejects(vault.seal(file));
  } finally {
    fsp.rename = real;
  }
  assert.deepEqual(fs.readdirSync(dir), ['accounts.json']);
  // it can't be put aside: nothing is written over it
  await vault.seal(file);
  on(throws);
  fsp.rename = async () => {
    throw new Error('locked');
  };
  const before = fs.readFileSync(vault.sealedOf(file));
  try {
    await assert.rejects(mergeAccounts(file, [msa('n')]));
  } finally {
    fsp.rename = real;
  }
  assert.deepEqual(fs.readFileSync(vault.sealedOf(file)), before);
});
test('changes at the same time from the sign-in, the interface and a skin are all kept', async (t) => {
  const { file } = folder(t);
  on();
  const acc = new Accounts({ accountsFile: () => file });
  for (let i = 0; i < 60; i++) {
    fs.rmSync(vault.sealedOf(file), { force: true });
    await vault.writeJson(file, list(msa('a')));
    await Promise.all([mergeAccounts(file, [msa('n')]), acc.setActive('a'), acc.addOffline(`Off_${i}`), mergeAccounts(file, [msa('m')])]);
    assert.equal((await ids(file)).length, 4);
  }
  await vault.writeJson(file, list(msa('a', { active: true }), msa('b')));
  const png = encodePng(64, 64, Buffer.alloc(64 * 64 * 4, 9));
  http.setFetch(async (u) => {
    if (/textures/.test(u)) {
      await sleep(200);
      return new Response(png);
    }
    return new Response(JSON.stringify({ id: 'a', name: 'Na', skins: [{ id: 's', state: 'ACTIVE', url: 'http://textures.minecraft.net/texture/x', variant: 'SLIM' }], capes: [{ id: 'c', state: 'ACTIVE', url: 'u', alias: 'Cape' }] }));
  });
  const p = acc.refreshProfile('a');
  await sleep(60);
  await acc.remove('b');
  await mergeAccounts(file, [msa('z')]);
  const out = await p;
  assert.deepEqual(await ids(file), ['a', 'z']);
  const a = out.find((x) => x.id === 'a');
  assert.equal(a.currentCape, 'c');
  assert.equal(a.skin.variant, 'SLIM');
  assert.ok(a.skin.data);
  assert.ok(a.active);
});
test('one account is active after the active one signs out; an unknown id changes nothing', async (t) => {
  const { file } = folder(t);
  on();
  const acc = new Accounts({ accountsFile: () => file });
  await vault.writeJson(file, list(msa('a', { active: true }), { type: 'Offline', profile: { id: 'o', name: 'Off' } }, msa('b')));
  await acc.setActive('nope');
  assert.deepEqual(
    (await acc.list()).filter((a) => a.active).map((a) => a.id),
    ['a'],
  );
  await acc.remove('a');
  assert.deepEqual(
    (await acc.list()).filter((a) => a.active).map((a) => a.id),
    ['b'],
  );
  await acc.remove('b');
  await acc.remove('o');
  assert.deepEqual(await acc.list(), []);
});
test('with a game open: what was signed out of does not come back, what was added stays', async (t) => {
  const { file } = folder(t);
  on();
  let open = true;
  const acc = new Accounts({ accountsFile: () => file }, { engineOpen: () => open });
  await vault.writeJson(file, list(msa('a', { active: true }), msa('b')));
  await vault.unseal(file);
  const memory = fs.readFileSync(file, 'utf8');
  await acc.remove('a');
  await mergeAccounts(file, [msa('n')]);
  await acc.noteAdded(['n']);
  const off = await acc.addOffline('Lan');
  fs.writeFileSync(file, memory);
  /* the engine renewed a session */ open = false;
  await acc.settle();
  await vault.seal(file);
  assert.deepEqual(await ids(file), ['b', 'n', off.id]);
  assert.equal((await acc.list()).filter((a) => a.active).length, 1);
  assert.equal(await acc.settle(), false);
  // signed out and in again while it was open: stays
  open = true;
  await acc.remove('b');
  await mergeAccounts(file, [msa('b')]);
  await acc.noteAdded(['b']);
  open = false;
  await acc.settle();
  assert.ok((await ids(file)).includes('b'));
});
test('the account chosen while an engine is open is still the chosen one when it closes', async (t) => {
  const { file } = folder(t);
  on();
  let open = true;
  const acc = new Accounts({ accountsFile: () => file }, { engineOpen: () => open });
  const active = async () => (await acc.list()).filter((a) => a.active).map((a) => a.id);
  await vault.writeJson(file, list(msa('a', { active: true }), msa('b')));
  await vault.unseal(file);
  const memory = fs.readFileSync(file, 'utf8');
  await acc.setActive('b');
  fs.writeFileSync(file, memory); // the engine renewed a session
  open = false;
  await acc.settle();
  assert.deepEqual(await active(), ['b']);
  // once: a later choice isn't undone
  await acc.setActive('a');
  assert.equal(await acc.settle(), false);
  assert.deepEqual(await active(), ['a']);
  // and one signed out of meanwhile is not chosen
  open = true;
  await acc.setActive('b');
  await acc.remove('b');
  open = false;
  await acc.settle();
  assert.deepEqual(await active(), ['a']);
});
test('a sign-in cancelled while it is prepared opens nothing and leaves nothing; one that can not be kept says so', { skip: process.platform === 'win32' }, async (t) => {
  const { dir, file } = folder(t);
  on();
  const exe = path.join(dir, 'engine.sh');
  fs.writeFileSync(path.join(dir, 'new.json'), JSON.stringify(list(msa('n'))));
  fs.writeFileSync(exe, `#!/bin/sh\necho x >> ${dir}/ran\ncp ${dir}/new.json "$2/accounts.json"\nsleep 20\n`, { mode: 0o755 });
  let tmp = '';
  const run = (prepare, cancelAt) =>
    new Promise((resolve) => {
      const l = startLogin({ exe, dataFile: file, prepare, onDone: resolve });
      if (cancelAt) setTimeout(l.cancel, cancelAt);
    });
  assert.deepEqual(
    await run(async (d) => {
      tmp = d;
      await sleep(300);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'late'), 'x');
    }, 60),
    { cancelled: true },
  );
  await sleep(2300);
  assert.ok(!fs.existsSync(path.join(dir, 'ran')));
  assert.ok(!fs.existsSync(tmp));
  fs.writeFileSync(file, '{ "accounts": 3 }');
  assert.match((await run(async () => {})).error, /No se pudo leer el archivo de cuentas/);
  fs.rmSync(file);
  assert.deepEqual((await run(async () => {})).added, ['Nn']);
  assert.deepEqual(await ids(file), ['n']);
});
test('a sign-in whose engine breaks down says so; one that ends by itself was closed by the person', { skip: process.platform === 'win32' }, async (t) => {
  const { dir, file } = folder(t);
  const exe = path.join(dir, 'engine.sh');
  const run = (script) => {
    fs.writeFileSync(exe, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return new Promise((resolve) => startLogin({ exe, dataFile: file, prepare: async () => {}, onDone: resolve }));
  };
  assert.match((await run('exit 127')).error.text, /El motor se cerró/);
  assert.match((await run('kill -9 $$')).error.text, /El motor se cerró/);
  assert.deepEqual(await run('exit 0'), { cancelled: true });
});
test('a game does not start without its accounts when they are encrypted and can not be opened', async (t) => {
  const { dir, file } = folder(t);
  on();
  await vault.writeJson(file, list(msa('a')));
  on(null);
  const seen = [];
  const l = new Launcher(
    () => ({ dataDir: dir }),
    (e, x) => seen.push(x),
    { engine: { ensure: async () => '/bin/true' }, beforeEngine: async () => vault.unseal(file) },
  );
  await assert.rejects(l.launch('p', {}), { code: 'NO_ACCOUNT' });
  assert.equal(l.anyEngineRunning(), false);
  assert.equal(seen.at(-1).running, false);
});
test('the update snapshot holds no plain session, and going back keeps the newer accounts or restores a damaged list', { skip: process.platform === 'win32' }, async (t) => {
  const { dir } = folder(t);
  const file = path.join(dir, 'data', 'accounts.json');
  fs.mkdirSync(path.dirname(file));
  const mk = () => new EngineManager({ dir: path.join(dir, 'engine'), configFiles: () => [file] });
  const all = (d) =>
    fs
      .readdirSync(d, { recursive: true })
      .map((n) => path.join(d, n))
      .filter((p) => fs.statSync(p).isFile())
      .filter((p) => fs.readFileSync(p).includes('REFRESH-'));
  const put = async (v) => {
    const d = path.join(dir, 'engine', 'versions', v);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'PrismLauncher'), `#!/bin/sh\nexit 0\n#${'x'.repeat(1100)}\n`, { mode: 0o755 });
    await writeIntegrity(d);
  };
  const go = async ({ plainAtSnapshot, plainCopy, now, configured = crypt }) => {
    on();
    fs.rmSync(path.dirname(file), { recursive: true });
    fs.mkdirSync(path.dirname(file));
    await vault.writeJson(file, list(msa('old')));
    if (plainAtSnapshot) await vault.unseal(file);
    await put('9.0');
    const m = await mk().load();
    m.state.version = '9.0';
    await m.snapshot();
    if (!plainCopy) assert.deepEqual(all(path.join(dir, 'engine')), []);
    if (plainCopy) {
      const s = JSON.parse(fs.readFileSync(path.join(m.snapshotDir(), 'snapshot.json')));
      const n = s.files.find((f) => f.from === file).name;
      fs.writeFileSync(path.join(m.snapshotDir(), n), JSON.stringify(list(msa('old'))));
      assert.equal(all(path.join(dir, 'engine')).length, 1);
      await m.sealSnapshot(file);
      assert.deepEqual(all(path.join(dir, 'engine')), []);
    }
    fs.rmSync(file, { force: true });
    await now();
    await put('9.1');
    fs.writeFileSync(path.join(dir, 'engine', 'versions', '9.1', 'PrismLauncher'), '');
    m.state.version = '9.1';
    await m.save();
    vault.configure(configured ? { crypt: configured, shouldSeal: () => true } : {});
    const r = await (await mk().load()).verifyOnStart();
    assert.equal(r.to, '9.0');
    on();
    return ids(file);
  };
  const newer = () => vault.writeJson(file, list(msa('x'), msa('y')));
  for (const plainAtSnapshot of [true, false]) for (const configured of [crypt, null, throws]) assert.deepEqual(await go({ plainAtSnapshot, configured, now: newer }), ['x', 'y']);
  assert.deepEqual(await go({ now: async () => fs.writeFileSync(file, '{ broken') }), ['old']);
  assert.deepEqual(await go({ plainCopy: true, now: async () => fs.writeFileSync(file, '{ broken') }), ['old']);
  assert.deepEqual(
    await go({
      now: async () => {
        fs.rmSync(vault.sealedOf(file));
      },
    }),
    ['old'],
  );
});

test('closed half way through encrypting, or with the encrypted copy older: the plain file is the good one', async (t) => {
  const { dir, file, asides } = folder(t);
  on();
  await vault.writeJson(file, list(msa('a')));
  fs.writeFileSync(file, JSON.stringify(list(msa('a'), msa('b')))); // the engine's, newer
  assert.deepEqual(await ids(file), ['a', 'b']);
  await new Accounts({ accountsFile: () => file }).setActive('b'); // changed where it is read
  assert.equal(await vault.unseal(file), false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).accounts.length, 2);
  assert.equal(await vault.seal(file), true);
  assert.deepEqual(await ids(file), ['a', 'b']);
  assert.deepEqual(fs.readdirSync(dir), ['accounts.json.sealed']);
  assert.equal(asides().length, 0);
});
test('an engine that writes the list while it is encrypted keeps its file', async (t) => {
  const { file } = folder(t);
  on();
  fs.writeFileSync(file, JSON.stringify(list(msa('a'))));
  let n = 0;
  assert.equal(
    await vault.seal(file, {
      when: () => {
        if (++n === 2) fs.writeFileSync(file, JSON.stringify(list(msa('a'), msa('b'))));
        return true;
      },
    }),
    false,
  );
  assert.deepEqual(await ids(file), ['a', 'b']);
});
test('an empty list, and one cut half way, are not taken for the accounts', async (t) => {
  const { file } = folder(t);
  on();
  await vault.writeJson(file, list(msa('a')));
  for (const bad of ['', '{ "accounts": [', '{ "formatVersion": 3 }', '[]']) {
    fs.writeFileSync(file, bad);
    assert.equal(await vault.seal(file), false, bad);
    assert.equal(fs.readFileSync(file, 'utf8'), bad);
    on(crypt, false);
    await vault.seal(file);
    assert.ok(fs.existsSync(vault.sealedOf(file)), 'the older copy stays');
    on();
  }
  fs.rmSync(file);
  assert.deepEqual(await ids(file), ['a']);
});
test('a file that Windows holds a moment is read again, not taken for no accounts', async (t) => {
  const { file } = folder(t);
  on();
  await vault.writeJson(file, list(msa('a')));
  const real = fsp.readFile;
  let held = 2;
  t.mock.method(fsp, 'readFile', async (p, ...o) => {
    if (held-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, open'), { code: 'EPERM' });
    return real(p, ...o);
  });
  assert.equal((await new Accounts({ accountsFile: () => file }).list()).length, 1);
  assert.equal(held, -2);
});
test('reading while the accounts change place always finds them', async (t) => {
  const { file } = folder(t);
  on();
  await vault.writeJson(file, list(msa('a')));
  let stop = false;
  const reads = (async () => {
    let n = 0;
    while (!stop) {
      assert.deepEqual(await ids(file), ['a']);
      n++;
    }
    return n;
  })();
  for (let i = 0; i < 40; i++) {
    on(crypt, i % 2 === 0);
    await vault.seal(file);
  }
  stop = true;
  assert.ok((await reads) > 0);
});
test('Havi Hub closing ends the sign-in and takes its folder away', { skip: process.platform === 'win32' }, async (t) => {
  const { dir, file } = folder(t);
  on();
  const exe = path.join(dir, 'engine.sh');
  fs.writeFileSync(exe, '#!/bin/sh\nsleep 20\n', { mode: 0o755 });
  let tmp = '';
  const done = new Promise((resolve) =>
    startLogin({
      exe,
      dataFile: file,
      prepare: async (d) => {
        tmp = d;
      },
      onDone: resolve,
    }),
  );
  await sleep(300);
  assert.ok(fs.existsSync(tmp));
  closeLogins();
  assert.ok(!fs.existsSync(tmp));
  assert.deepEqual(await done, { cancelled: true });
});
test('what an earlier run left of a sign-in is taken away; anything newer, or that is not one, stays', async (t) => {
  const { dir } = folder(t);
  const tmp = path.join(dir, 'tmp');
  const data = path.join(dir, 'data');
  const old = new Date(Date.now() - 2 * 3600 * 1000);
  for (const d of ['havihub-login-AbC123', 'havihub-login-nEw456', 'havihub-login-other-thing', 'elsewhere']) {
    fs.mkdirSync(path.join(tmp, d), { recursive: true });
    fs.writeFileSync(path.join(tmp, d, 'accounts.json'), '{}');
  }
  fs.mkdirSync(data);
  const half = 'accounts.json.12.0a1b2c3d.tmp';
  for (const f of ['accounts.json', 'accounts.json.sealed', half]) fs.writeFileSync(path.join(data, f), '{}');
  if (process.platform !== 'win32') fs.symlinkSync(path.join(tmp, 'elsewhere'), path.join(tmp, 'havihub-login-LiNk78'));
  for (const f of [path.join(tmp, 'havihub-login-AbC123'), path.join(tmp, 'havihub-login-other-thing'), ...fs.readdirSync(data).map((n) => path.join(data, n))]) fs.utimesSync(f, old, old);
  if (process.platform !== 'win32') fs.lutimesSync(path.join(tmp, 'havihub-login-LiNk78'), old, old);
  await cleanOldLogins({ tmp, dataDir: data });
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['elsewhere', ...(process.platform === 'win32' ? [] : ['havihub-login-LiNk78']), 'havihub-login-nEw456', 'havihub-login-other-thing']);
  assert.ok(fs.existsSync(path.join(tmp, 'elsewhere', 'accounts.json')));
  assert.deepEqual(fs.readdirSync(data).sort(), ['accounts.json', 'accounts.json.sealed']);
});

test('a game starts with the active account, also when another one has its name', () => {
  const ms = { id: 'a', name: 'Havi', type: 'MSA', needsLogin: true };
  const off = { id: 'b', name: 'havi', type: 'Offline', active: true };
  const other = { id: 'c', name: 'Otra', type: 'MSA' };
  assert.deepEqual(profileFor([ms, off, other]), { profile: undefined, using: off }, "the engine's default is the active one");
  assert.deepEqual(profileFor([other, { ...ms, active: true }]), { profile: 'Havi', using: { ...ms, active: true } });
  assert.deepEqual(profileFor([ms, off, other], { profile: 'Otra' }), { profile: 'Otra', using: other });
  assert.deepEqual(profileFor([ms, off, other], { ownAccount: true, ownId: 'c' }), { profile: undefined, using: other });
  assert.deepEqual(profileFor(null), { profile: undefined, using: undefined });
  assert.deepEqual(profileFor([]), { profile: undefined, using: undefined });
});
