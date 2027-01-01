// Asking a server how it is: whatever it answers, the question ends.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const dgram = require('node:dgram');
const dns = require('node:dns/promises');
const { ping, chatText } = require('../src/main/serverping');

const varint = (n) => {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
};
function status(json) {
  const text = Buffer.from(typeof json === 'string' ? json : JSON.stringify(json));
  const body = Buffer.concat([varint(0), varint(text.length), text]);
  return Buffer.concat([varint(body.length), body]);
}
const pong = Buffer.concat([varint(9), varint(1), Buffer.alloc(8)]);

// a server that sends these pieces, one after another; more: called on each later message
async function serve(pieces, fn, { onPing } = {}) {
  const sockets = new Set();
  const server = net.createServer((c) => {
    sockets.add(c);
    c.on('error', () => {});
    let first = true;
    c.on('data', async () => {
      if (!first) return onPing && onPing(c);
      first = false;
      for (const p of typeof pieces === 'function' ? pieces() : pieces) {
        if (c.destroyed) return undefined;
        if (!c.write(p)) await new Promise((r) => (c.once('drain', r), c.once('close', r)));
      }
      return undefined;
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`127.0.0.1:${server.address().port}`);
  } finally {
    for (const c of sockets) c.destroy();
    await new Promise((r) => server.close(r));
  }
}

const GOOD = { version: { name: '1.21.1', protocol: 767 }, players: { online: 3, max: 20 }, description: { text: '', extra: [{ text: 'Hola ' }, '§amundo'] }, favicon: 'data:image/png;base64,AA' };

test('a server’s answer, in one piece or byte by byte', async () => {
  const answer = status(GOOD);
  for (const pieces of [[answer], [...answer].map((b) => Buffer.from([b]))]) {
    const r = await serve(pieces, (a) => ping(a), { onPing: (c) => c.write(pong) });
    assert.deepEqual([r.version, r.protocol, r.online, r.max, r.motd, r.favicon], ['1.21.1', 767, 3, 20, 'Hola mundo', GOOD.favicon]);
  }
});

test('answers that make no sense end the question, and the next ones still work', async () => {
  const deep = `${'{"extra":['.repeat(5000)}"x"${']}'.repeat(5000)}`;
  const odd = [
    status('null'),
    status('[]'),
    status('7'),
    status('{no'),
    Buffer.from([0]), // an empty packet
    Buffer.from([1, 0x80]), // a packet number cut half way
    Buffer.concat([varint(300 * 1024 * 1024), Buffer.alloc(10)]), // one that says it is huge
    Buffer.alloc(20, 0xff),
    status({ forgeData: { mods: 5, d: { a: 1 } }, modinfo: { modList: [null] } }),
    status({ version: 'x', players: 'x', description: { extra: 5, text: { text: 1 } } }),
    status(`{"description":${deep}}`),
  ];
  for (const [i, answer] of odd.entries()) {
    const t0 = Date.now();
    await serve([answer], (a) => ping(a, { timeout: 1500 })).catch((e) => assert.ok(e instanceof Error, `answer ${i}`));
    assert.ok(Date.now() - t0 < 3000, `answer ${i} took ${Date.now() - t0} ms`);
  }
  const r = await serve([status(GOOD)], (a) => ping(a), { onPing: (c) => c.write(pong) });
  assert.equal(r.online, 3);
});

test('a server that never stops sending is cut off', async () => {
  let sent = 0;
  const flood = function* () {
    yield Buffer.concat([varint(100 * 1024 * 1024), varint(0)]);
    for (;;) yield Buffer.alloc(((sent += 65536), 65536));
  };
  await assert.rejects(serve(flood, (a) => ping(a, { timeout: 2000 })));
  assert.ok(sent < 32 * 1024 * 1024, `${sent} bytes`);
});

test('what goes wrong is said in words, not with the system’s error', async () => {
  const says = async (address, text) => assert.rejects(ping(address), (e) => (assert.ok(e.i18n, e.message), assert.match(e.message, text), true));
  await says('127.0.0.1:1', /El servidor no responde/);
  await says('127.0.0.1:99999', /Esa dirección no sirve/);
  await says('no-such-host.invalid:25565', /No se encontró esa dirección/);
});

test('its text: every shape the game uses, cut to a sane length', () => {
  assert.equal(chatText('§lhola'), 'hola');
  assert.equal(chatText(['a', { text: 'b', extra: ['c', 1] }]), 'abc1');
  assert.equal(chatText(null), '');
  assert.equal(chatText({ text: 'x'.repeat(1e6) }).length, 2048);
});

test('a network that drops DNS questions: the plain address, in a few seconds', async () => {
  const silent = dgram.createSocket('udp4');
  await new Promise((r) => silent.bind(0, '127.0.0.1', r));
  const Real = dns.Resolver;
  dns.Resolver = class extends Real {
    constructor(o) {
      super(o);
      this.setServers([`127.0.0.1:${silent.address().port}`]);
    }
  };
  const t0 = Date.now();
  try {
    await assert.rejects(ping('localhost', { timeout: 300 }));
    assert.ok(Date.now() - t0 < 8000, `${Date.now() - t0} ms`);
  } finally {
    dns.Resolver = Real;
    silent.close();
  }
});
