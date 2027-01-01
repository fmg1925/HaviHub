// The proxy to Mojang and Microsoft for a game without web pages, on Windows
// (src/main/gamesproxy.js): what it lets through and what it asks about
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startProxy, hostOf, allowed } = require('../src/main/gamesproxy');

const DOMAINS = ['mojang.com', 'minecraftservices.com', 'microsoft.com'];

// "the internet": one local server that keeps what it gets, and the names asked for
async function fakeInternet(t) {
  const got = [];
  const asked = [];
  const server = net.createServer((s) => {
    s.on('error', () => {});
    s.once('data', (d) => {
      got.push(d);
      s.end('HTTP/1.0 200 OK\r\n\r\nhola');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const connect = (host, port) => {
    asked.push(`${host}:${port}`);
    return net.connect(server.address().port, '127.0.0.1');
  };
  return { got, asked, connect };
}

// A SOCKS5 connection to host:port through the proxy, as Java makes it
function socks(port, host, toPort) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    s.on('error', reject);
    let stage = 0;
    s.on('data', function step(d) {
      if (stage === 0) {
        if (d[0] !== 5 || d[1] !== 0) return reject(new Error('no method'));
        const name = Buffer.from(host);
        s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([toPort >> 8, toPort & 255])]));
        stage = 1;
      } else {
        s.removeListener('data', step);
        resolve({ s, ok: d[1] === 0 });
      }
    });
    s.write(Buffer.from([5, 1, 0]));
  });
}

const closed = (s) => new Promise((r) => (s.destroyed ? r() : s.once('close', r)));

test('a Mojang name goes through, taken from the TLS hello; another name does not', async (t) => {
  const inet = await fakeInternet(t);
  const proxy = await startProxy({ domains: DOMAINS, connect: inet.connect });
  t.after(() => proxy.close());

  const { s, ok } = await socks(proxy.port, '1.2.3.4', 443);
  assert.ok(ok);
  const hello = tls.connect({ socket: s, servername: 'sessionserver.mojang.com', rejectUnauthorized: false });
  hello.on('error', () => {});
  await closed(s);
  assert.deepEqual(inet.asked, ['sessionserver.mojang.com:443'], 'the proxy connects to the name the game sends');
  assert.equal(inet.got[0][0], 0x16, "and passes on the game's hello");

  const b = await socks(proxy.port, '5.6.7.8', 443);
  const other = tls.connect({ socket: b.s, servername: 'evil.example.com', rejectUnauthorized: false });
  other.on('error', () => {});
  await closed(b.s);
  assert.deepEqual(inet.asked, ['sessionserver.mojang.com:443'], 'nothing else is reached');
});

test('plain HTTP by its Host; only the web ports; a look-alike name is not Mojang', async (t) => {
  const inet = await fakeInternet(t);
  const proxy = await startProxy({ domains: DOMAINS, connect: inet.connect });
  t.after(() => proxy.close());
  const { s } = await socks(proxy.port, 'textures.minecraft.net', 80);
  let body = '';
  s.on('data', (d) => (body += d));
  s.write('GET /x HTTP/1.1\r\nHost: libraries.minecraft.net.mojang.com:80\r\n\r\n');
  await closed(s);
  assert.match(body, /hola/);
  assert.deepEqual(inet.asked, ['libraries.minecraft.net.mojang.com:80']);

  const p = await socks(proxy.port, 'mojang.com', 25565);
  assert.equal(p.ok, false, "a game server port is not the proxy's (servers are reached directly)");
  assert.equal(allowed('evilmojang.com', DOMAINS), false);
  assert.equal(allowed('api.mojang.com', DOMAINS), true);
  assert.equal(hostOf(Buffer.from('GET / HTTP/1.1\r\nHost: [::1]:80\r\n\r\n')), '');
});

test('a site the person allows: for good from the list, once from the question', async (t) => {
  const inet = await fakeInternet(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-gamesproxy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const askDir = path.join(dir, 'ask');
  fs.mkdirSync(askDir);
  const allowFile = path.join(dir, 'Mi perfil.txt');
  fs.writeFileSync(allowFile, 'packs.example.org\n');
  const proxy = await startProxy({ domains: DOMAINS, connect: inet.connect, askDir, allowFile, profile: 'Mi perfil' });
  t.after(() => proxy.close());

  const a = await socks(proxy.port, '1.1.1.1', 80);
  a.s.on('data', () => {});
  a.s.write('GET / HTTP/1.1\r\nHost: packs.example.org\r\n\r\n');
  await closed(a.s);
  assert.deepEqual(inet.asked, ['packs.example.org:80']);

  // Havi Hub answers the question (app/firewall.js does it with the person)
  const watcher = setInterval(() => {
    for (const f of fs.readdirSync(askDir)) {
      if (!f.endsWith('.req')) continue;
      const req = JSON.parse(fs.readFileSync(path.join(askDir, f), 'utf8'));
      assert.equal(req.profile, 'Mi perfil');
      fs.writeFileSync(path.join(askDir, f.replace(/\.req$/, '.ans')), req.host === 'server-pack.example.net' ? 'once' : 'deny');
    }
  }, 50);
  t.after(() => clearInterval(watcher));
  const b = await socks(proxy.port, '1.1.1.1', 80);
  b.s.on('data', () => {});
  b.s.write('GET / HTTP/1.1\r\nHost: server-pack.example.net\r\n\r\n');
  await closed(b.s);
  const c = await socks(proxy.port, '1.1.1.1', 80);
  c.s.write('GET / HTTP/1.1\r\nHost: tracker.example.net\r\n\r\n');
  await closed(c.s);
  assert.deepEqual(inet.asked, ['packs.example.org:80', 'server-pack.example.net:80'], 'the one refused is not reached');
  assert.deepEqual(fs.readdirSync(askDir), [], 'the questions are cleaned up');
});

test('the game waits for as long as the person takes to answer', async (t) => {
  const inet = await fakeInternet(t);
  const askDir = fs.mkdtempSync(path.join(os.tmpdir(), 'havihub-gamesproxy-'));
  t.after(() => fs.rmSync(askDir, { recursive: true, force: true }));
  const proxy = await startProxy({ domains: DOMAINS, connect: inet.connect, askDir, allowFile: path.join(askDir, 'none.txt'), profile: 'p', helloWait: 300 });
  t.after(() => proxy.close());
  const a = await socks(proxy.port, '1.1.1.1', 80);
  let got = '';
  a.s.on('data', (d) => (got += d));
  a.s.write('GET / HTTP/1.1\r\nHost: server-pack.example.net\r\n\r\n');
  await new Promise((r) => setTimeout(r, 1200));
  const req = fs.readdirSync(askDir).find((f) => f.endsWith('.req'));
  fs.writeFileSync(path.join(askDir, req.replace(/\.req$/, '.ans')), 'once');
  await closed(a.s);
  assert.match(got, /hola/);
  // (one that never says where it goes is still let go)
  await closed((await socks(proxy.port, '1.1.1.1', 80)).s);
});
