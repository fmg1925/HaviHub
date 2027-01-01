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
// this run's own name: another test run, or a Havi Hub, may be sharing on this network
const MINE = `Mi pack ${require('node:crypto').randomBytes(4).toString('hex')}`;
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
    instances: { get: async () => ({ name: MINE, mcVersion: '1.20.1', loader: { id: 'fabric', name: 'Fabric', uid: 'net.fabricmc.fabric-loader', version: '0.16.9' } }) },
    modpacks: {
      refuseHalf() {},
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
      found = receiver.listShares().find((x) => x.name === MINE);
    }
    if (!found) return t.skip('no announcement arrived (no multicast nor broadcast on this computer)');
    assert.deepEqual([found.name, found.mc, found.loader, found.size], [MINE, '1.20.1', 'Fabric', payload.length]);
    // a Havi Hub doesn't list what it shares itself
    assert.ok(!sender.listShares().some((x) => x.name === MINE));
    const wrong = share.code === '000000' ? '111111' : '000000';
    await assert.rejects(receiver.receive(found.key, wrong), /código no es correcto/);
    assert.equal(sender.shareStatus().wrong, 1);
    const { path: file } = await receiver.receive(found.key, share.code);
    assert.deepEqual(fs.readFileSync(file), payload);
    assert.equal(sender.shareStatus().downloads, 1);
    // imported with its own name, not the file's
    assert.equal(receiver.receivedName(file), MINE);
    await receiver.discard(file);
    assert.equal(receiver.receivedName(file), '');
    assert.equal(fs.existsSync(file), false);
    // a file outside its folder is never deleted
    const other = path.join(userData, 'keep.zip');
    fs.writeFileSync(other, 'x');
    await receiver.discard(other);
    assert.ok(fs.existsSync(other));
    // the fifth wrong code: the right one isn't called wrong from then on
    for (let i = 0; i < 4; i++) await assert.rejects(receiver.receive(found.key, wrong), /código no es correcto/);
    await assert.rejects(receiver.receive(found.key, share.code), /Demasiados códigos incorrectos/);
  } finally {
    await sender.stopShare();
    sender.stopListening();
    receiver.stopListening();
  }
  // the shared .zip doesn't stay behind
  assert.deepEqual(fs.readdirSync(path.join(userData, 'lan')).filter((f) => f.startsWith('out-')), []);
});

test('one code for everyone: several at once, the ones over the limit in their turn, and again later', { timeout: 40000 }, async (t) => {
  const payload = Buffer.alloc(200000, 7);
  state.services.modpacks.exportZip = async (id, dest) => fs.writeFileSync(dest, payload);
  // more Havi Hubs than places, each its own copy of the module
  const many = Array.from({ length: sender.MAX_ACTIVE + 2 }, () => {
    delete require.cache[LAN];
    return require(LAN);
  });
  await Promise.all(many.map((r) => r.listen()));
  const share = await sender.startShare('p');
  const ends = share.endsAt;
  const all = async (ok) => {
    for (let i = 0; i < 60 && !ok(); i++) await new Promise((r) => setTimeout(r, 100));
    return ok();
  };
  const seen = (r) => r.listShares().find((x) => x.name === MINE);
  try {
    if (!(await all(() => many.every(seen)))) return t.skip('no announcement arrived (no multicast nor broadcast on this computer)');
    const files = await Promise.all(many.map((r) => r.receive(seen(r).key, share.code)));
    for (const f of files) assert.deepEqual(fs.readFileSync(f.path), payload);
    // (the count goes up when each connection closes)
    assert.ok(await all(() => sender.shareStatus().downloads === many.length));
    assert.equal(sender.shareStatus().active, 0);
    assert.equal(sender.shareStatus().code, share.code);
    assert.ok(sender.shareStatus().endsAt > ends, 'whoever comes next has half an hour again');
    // found again from the start, and the same code still works
    assert.deepEqual((await many[0].refresh()).filter((x) => x.name === MINE), []);
    assert.ok(await all(() => seen(many[0])));
    const again = await many[0].receive(seen(many[0]).key, share.code);
    assert.deepEqual(fs.readFileSync(again.path), payload);
    for (const f of [...files, again]) await many[0].discard(f.path);
  } finally {
    await sender.stopShare();
    for (const r of many) r.stopListening();
  }
});

test('wrong codes: five close one computer out, thirty end the share', { timeout: 40000 }, async () => {
  const http = require('node:http');
  state.services.modpacks.exportZip = async (id, dest) => fs.writeFileSync(dest, 'zip');
  const s = await sender.startShare('p');
  // the share's address, as its announcement gives it
  const port = await new Promise((resolve) => {
    const dgram = require('node:dgram');
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (m) => {
      const j = JSON.parse(m);
      if (j.name !== MINE) return;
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
  const ask = (code, from = '127.0.0.1', key = port.key) =>
    new Promise((resolve) => {
      http.get({ host: '127.0.0.1', localAddress: from, port: port.port, path: `/${key}`, headers: { 'x-havihub-code': code } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', () => resolve(0));
    });
  // the code alone is not enough: the address has this share's own key
  for (const key of ['', port.key.replace(/^./, (c) => (c === '0' ? '1' : '0'))]) assert.equal(await ask(s.code, '127.0.0.1', key), 404);
  const wrong = s.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal(await ask(wrong), 403);
  // that computer isn't heard any more, not even with the right code (and is
  // told so, not that the code is wrong); another one is
  assert.equal(await ask(s.code), 429);
  // (from here on, other computers: other addresses of this one, as below)
  if (process.platform === 'win32') return sender.stopShare();
  assert.equal(await ask(s.code, '127.0.0.2'), 200);
  assert.ok(sender.shareStatus());
  for (let k = 3; k < 8; k++) await Promise.all(Array.from({ length: 5 }, () => ask(wrong, `127.0.0.${k}`)));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sender.shareStatus(), null);
  // not even the right code works now
  assert.notEqual(await ask(s.code), 200);
});

// Anyone on the network can announce: what arrives is limited, a share stays
// where it was first heard from, and two computers announcing the same
// profile are both marked, so the person compares their addresses
test('made-up announcements: limited, not moved to another computer, twins marked', { timeout: 30000, skip: process.platform === 'win32' }, async () => {
  const dgram = require('node:dgram');
  await receiver.listen();
  const send = (from, msg) =>
    new Promise((resolve, reject) => {
      const s = dgram.createSocket('udp4');
      s.on('error', reject);
      s.bind(0, from, () => s.send(Buffer.from(JSON.stringify({ t: 'havihub-share/1', port: 4000, size: 1, mc: '1.20.1', loader: 'fabric', ...msg })), receiver.PORT, '127.0.0.1', () => (s.close(), resolve())));
    });
  // (another share on this network may be listed too)
  const ours = () => receiver.listShares().filter((x) => x.address.startsWith('127.'));
  const until = async (ok) => {
    for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 50));
  };
  try {
    await send('127.0.0.1', { key: 'a'.repeat(16), name: 'Pack', from: 'pc' });
    await send('127.0.0.2', { key: 'b'.repeat(16), name: 'Pack', from: 'pc' });
    await until(() => ours().length === 2);
    const l = ours();
    assert.equal(l.length, 2);
    assert.ok(l.every((x) => x.twin));
    // the same share said by another computer, even first: both are there, both marked
    receiver.stopListening();
    await receiver.listen();
    await send('127.0.0.2', { key: 'a'.repeat(16), name: 'Uno', from: 'pc' });
    await send('127.0.0.1', { key: 'a'.repeat(16), name: 'Dos', from: 'pc' });
    await until(() => ours().length === 2);
    assert.deepEqual(ours().map((x) => [x.address, x.twin]).sort(), [['127.0.0.1', true], ['127.0.0.2', true]]);
    // names that only look the same
    await send('127.0.0.3', { key: 'd'.repeat(16), name: 'Mi\u200b pack', from: 'pc' });
    await send('127.0.0.4', { key: 'e'.repeat(16), name: 'MI  PACK', from: 'otro' });
    await until(() => ours().length === 4);
    assert.ok(ours().every((x) => x.twin));
    // a flood: one computer takes 4 places, all of them 32
    for (let i = 0; i < 20; i++) await send('127.0.0.5', { key: i.toString(16).padStart(16, 'c'), name: `P${i}`, from: 'x' });
    await until(() => ours().length === 8);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(ours().length, 8);
    for (let k = 10; k < 30; k++) for (let i = 0; i < 3; i++) await send(`127.0.0.${k}`, { key: `${k}${i}`.padStart(16, 'b'), name: `Q${k}-${i}`, from: 'x' });
    await new Promise((r) => setTimeout(r, 300));
    // (what else is shared on this network takes a place too)
    assert.equal(receiver.listShares().length, 32);
  } finally {
    receiver.stopListening();
  }
});

test('a share stopped while it is being prepared is never announced, and leaves nothing behind', { timeout: 30000 }, async () => {
  let release;
  state.services = {
    instances: { get: async () => ({ name: 'Mi pack', mcVersion: '1.20.1', loader: { id: 'fabric', name: 'Fabric', uid: 'net.fabricmc.fabric-loader', version: '0.16.9' } }) },
    modpacks: {
      refuseHalf() {},
      exportZip: async (id, dest) => {
        fs.writeFileSync(dest, 'zip');
        await new Promise((r) => (release = r));
      },
    },
  };
  const started = sender.startShare('p');
  while (!release) await new Promise((r) => setTimeout(r, 10));
  await sender.stopShare();
  release();
  await assert.rejects(started, (e) => e.code === 'CANCELLED');
  assert.equal(sender.shareStatus(), null);
  assert.deepEqual(fs.readdirSync(path.join(userData, 'lan')).filter((f) => f.startsWith('out-')), []);
});

test('"Cancelar" while a profile arrives: nothing is received nor left', { timeout: 30000, skip: process.platform === 'win32' }, async () => {
  const http = require('node:http');
  const dgram = require('node:dgram');
  const slowOne = () => receiver.listShares().find((x) => x.key.startsWith(`${'f'.repeat(16)}@`));
  // a sender that never gets to the end
  const slow = http.createServer((req, res) => {
    res.writeHead(200, { 'content-length': '1000000' });
    res.write(Buffer.alloc(1000));
  });
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  await receiver.listen();
  try {
    const s = dgram.createSocket('udp4');
    await new Promise((r) => s.bind(0, '127.0.0.1', r));
    await new Promise((r) => s.send(JSON.stringify({ t: 'havihub-share/1', key: 'f'.repeat(16), name: 'Lento', port: slow.address().port, size: 1000000 }), receiver.PORT, '127.0.0.1', r));
    s.close();
    for (let i = 0; i < 50 && !slowOne(); i++) await new Promise((r) => setTimeout(r, 50));
    const job = receiver.receive(slowOne().key, '123456');
    setTimeout(() => receiver.cancelReceive(), 300);
    await assert.rejects(job, (e) => e.code === 'CANCELLED');
    assert.deepEqual(fs.readdirSync(path.join(userData, 'lan')).filter((f) => f.startsWith('in-')), []);
  } finally {
    receiver.stopListening();
    slow.close();
    slow.closeAllConnections();
  }
});

test('announced to the networks at home and the virtual ones, not to an address of the internet', () => {
  const real = os.networkInterfaces;
  const v4 = (address, netmask) => [{ address, netmask, family: 'IPv4', internal: false }];
  os.networkInterfaces = () => ({ eth0: v4('203.0.113.9', '255.255.255.0'), eth1: v4('192.168.4.20', '255.255.252.0'), cable: v4('169.254.3.4', '255.255.0.0'), 'Radmin VPN': v4('26.1.2.3', '255.0.0.0') });
  try {
    assert.deepEqual(sender.broadcastTargets(), [sender.GROUP, '192.168.7.255', '169.254.255.255', '26.255.255.255']);
  } finally {
    os.networkInterfaces = real;
  }
});

test('a profile stops being shared at its time, also when the timer comes late', { timeout: 30000 }, async () => {
  state.services = { instances: { get: async () => ({ name: 'P' }) }, modpacks: { refuseHalf() {}, exportZip: async (id, dest) => fs.writeFileSync(dest, 'zip') } };
  await sender.startShare('p');
  const real = Date.now;
  Date.now = () => real() + 31 * 60000; // (the computer slept)
  try {
    for (let i = 0; i < 60 && sender.shareStatus(); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(sender.shareStatus(), null);
  } finally {
    Date.now = real;
    await sender.stopShare();
  }
});
