// A profile passed over the local network (src/main/app/lan.js): announced,
// found by another Havi Hub, refused with a wrong code, received whole with
// the right one
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-'));
// Electron, as far as lan.js and what it loads need it
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === 'getPath' ? () => userData : k === 'getVersion' ? () => '0.0.0' : k === 'isPackaged' ? false : stub),
  apply: () => stub,
  construct: () => stub,
});
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? stub : load.call(this, req, ...rest);
};
const state = require('../src/main/app/state');
const LAN = require.resolve('../src/main/app/lan');
const sender = require(LAN);
// another Havi Hub: its own copy of the module
delete require.cache[LAN];
const receiver = require(LAN);

test.after(() => {
  Module._load = load;
  fs.rmSync(userData, { recursive: true, force: true });
});

test('a shared profile is found by another Havi Hub, refuses a wrong code, arrives whole with the right one', { timeout: 30000 }, async (t) => {
  const payload = Buffer.from(Array.from({ length: 300000 }, (_, i) => (i * 7) & 255));
  state.services = {
    instances: { get: async () => ({ name: 'Mi pack', mcVersion: '1.20.1', loader: 'fabric' }) },
    modpacks: {
      exportZip: async (id, dest, opts) => {
        assert.equal(opts.personalSettings, 'drop');
        fs.writeFileSync(dest, payload);
      },
    },
  };
  await sender.listen();
  await receiver.listen();
  const share = await sender.startShare('p');
  try {
    assert.match(share.code, /^\d{6}$/);
    let found = null;
    for (let i = 0; i < 40 && !found; i++) {
      await new Promise((r) => setTimeout(r, 200));
      found = receiver.listShares()[0];
    }
    if (!found) return t.skip('no announcement arrived (no multicast nor broadcast on this computer)');
    assert.deepEqual([found.name, found.mc, found.loader, found.size], ['Mi pack', '1.20.1', 'fabric', payload.length]);
    // a Havi Hub doesn't list what it shares itself
    assert.deepEqual(sender.listShares(), []);
    const wrong = share.code === '000000' ? '111111' : '000000';
    await assert.rejects(receiver.receive(found.key, wrong), /código no es correcto/);
    assert.equal(sender.shareStatus().wrong, 1);
    const { path: file } = await receiver.receive(found.key, share.code);
    assert.deepEqual(fs.readFileSync(file), payload);
    assert.equal(sender.shareStatus().downloads, 1);
    await receiver.discard(file);
    assert.equal(fs.existsSync(file), false);
    // a file outside its folder is never deleted
    const other = path.join(userData, 'keep.zip');
    fs.writeFileSync(other, 'x');
    await receiver.discard(other);
    assert.ok(fs.existsSync(other));
  } finally {
    await sender.stopShare();
    sender.stopListening();
    receiver.stopListening();
  }
  // the shared .zip doesn't stay behind
  assert.deepEqual(fs.readdirSync(path.join(userData, 'lan')).filter((f) => f.startsWith('out-')), []);
});

test('ten wrong codes end the share', { timeout: 30000 }, async () => {
  const http = require('node:http');
  state.services.modpacks.exportZip = async (id, dest) => fs.writeFileSync(dest, 'zip');
  const s = await sender.startShare('p');
  // the share's address, as its announcement gives it
  const port = await new Promise((resolve) => {
    const dgram = require('node:dgram');
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (m) => {
      const j = JSON.parse(m);
      sock.close();
      resolve({ key: j.key, port: j.port });
    });
    sock.bind(sender.PORT, () => {
      try {
        sock.addMembership(sender.GROUP);
      } catch {
        /* broadcast */
      }
    });
  });
  const ask = (code) =>
    new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: port.port, path: `/${port.key}`, headers: { 'x-havihub-code': code } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', () => resolve(0));
    });
  const wrong = s.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 10; i++) assert.equal(await ask(wrong), 403);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sender.shareStatus(), null);
  // not even the right code works now
  assert.notEqual(await ask(s.code), 200);
});
