// The only way to the web for a game that may not reach web pages, on
// Windows (network "Solo servidores y LAN, sin páginas web"): Linux has the
// same one in Python, run beside the game (sandbox.js PROXY_PY); this one
// runs in Havi Hub. Windows' firewall keeps the game's AppContainer off the
// web's ports (app/winfirewall.js), and Minecraft is told to go through this
// proxy for what it needs from the web (signing in to servers, skins, Realms):
// the sandbox's helper adds --proxyHost/--proxyPort to the engine's launch
// lines (havihub-sandbox.c).
//
// A SOCKS5 proxy on this computer's own address, one port per profile, that
// connects only to Mojang's and Microsoft's servers on the web's ports. The
// game gives an address (Minecraft looks names up itself), so the name is
// taken from what the game sends first, the TLS server name (SNI) or the HTTP
// Host, and the proxy connects to that name itself. A name that isn't theirs
// is asked about the way the Linux proxy asks (app/firewall.js): a request in
// <askDir>, the answer next to it; the names the person allowed for good for
// the profile are in <allowFile>, one per line.
const net = require('node:net');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const PORTS = new Set([80, 443]);
const MAX_CONN = 48;
const IDLE = 300 * 1000;
const ASK_WAIT = 60 * 1000;
const HELLO_WAIT = 30 * 1000;
const MAX_ASKING = 5;
const HELLO_MAX = 65536;

function plainHost(host) {
  const h = String(host || '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (!h || h.length > 253 || !h.includes('.') || !/^[a-z0-9.-]+$/.test(h)) return '';
  return h;
}

const allowed = (host, domains) => {
  const h = plainHost(host);
  return Boolean(h) && domains.some((d) => h === d || h.endsWith(`.${d}`));
};

// A TLS ClientHello's server name: null when more bytes are needed, '' when there is none
function sniOf(data) {
  let hs = Buffer.alloc(0);
  let i = 0;
  for (;;) {
    if (data.length < i + 5) return null;
    if (data[i] !== 0x16) return '';
    const n = data.readUInt16BE(i + 3);
    if (data.length < i + 5 + n) return null;
    hs = Buffer.concat([hs, data.subarray(i + 5, i + 5 + n)]);
    i += 5 + n;
    if (hs.length >= 4) {
      if (hs[0] !== 1) return '';
      const need = hs.readUIntBE(1, 3) + 4;
      if (hs.length >= need) break;
    }
  }
  try {
    let p = 4 + 2 + 32;
    p += 1 + hs[p];
    p += 2 + hs.readUInt16BE(p);
    p += 1 + hs[p];
    const end = p + 2 + hs.readUInt16BE(p);
    p += 2;
    while (p + 4 <= end) {
      const t = hs.readUInt16BE(p);
      const n = hs.readUInt16BE(p + 2);
      p += 4;
      if (t === 0) {
        let q = p + 2;
        while (q + 3 <= p + n) {
          const kind = hs[q];
          const m = hs.readUInt16BE(q + 1);
          if (kind === 0) return hs.subarray(q + 3, q + 3 + m).toString('latin1');
          q += 3 + m;
        }
        return '';
      }
      p += n;
    }
  } catch {
    return '';
  }
  return '';
}

// An HTTP request's Host: null when more bytes are needed
function hostOf(data) {
  const end = data.indexOf('\r\n\r\n');
  if (end < 0) return data.length < 16384 ? null : '';
  for (const line of data.subarray(0, end).toString('latin1').split('\r\n').slice(1)) {
    const at = line.indexOf(':');
    if (at < 0 || line.slice(0, at).trim().toLowerCase() !== 'host') continue;
    const v = line.slice(at + 1).trim();
    return v.startsWith('[') ? '' : v.replace(/:\d+$/, '');
  }
  return '';
}

// The person's answers: for good (the profile's list), or for this game
class Asker {
  constructor({ askDir, allowFile, profile }) {
    this.askDir = askDir || '';
    this.allowFile = allowFile || '';
    this.profile = profile || '';
    this.answers = new Map(); // host -> 'allow' | 'deny' | Promise
    this.cache = { m: null, hosts: new Set() };
  }

  listed(host) {
    if (!this.allowFile) return false;
    let m;
    try {
      m = fs.statSync(this.allowFile).mtimeMs;
    } catch {
      return false;
    }
    if (this.cache.m !== m) {
      try {
        this.cache.hosts = new Set(
          fs
            .readFileSync(this.allowFile, 'utf8')
            .split(/\r?\n/)
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean),
        );
      } catch {
        this.cache.hosts = new Set();
      }
      this.cache.m = m;
    }
    return this.cache.hosts.has(host);
  }

  async may(host, port) {
    const h = plainHost(host);
    if (!h) return false;
    if (this.listed(h)) return true;
    if (!this.askDir || !fs.existsSync(this.askDir)) return false;
    let a = this.answers.get(h);
    if (a === 'allow' || a === 'deny') return a === 'allow';
    if (!a) {
      if ([...this.answers.values()].filter((v) => typeof v === 'object').length >= MAX_ASKING) return false;
      a = this.ask(h, port).then((r) => {
        this.answers.set(h, r);
        return r;
      });
      this.answers.set(h, a);
    }
    return (await a) === 'allow' || this.listed(h);
  }

  async ask(host, port) {
    const name = crypto.randomBytes(8).toString('hex');
    const req = path.join(this.askDir, `${name}.req`);
    const ans = path.join(this.askDir, `${name}.ans`);
    try {
      await fsp.writeFile(`${req}.tmp`, JSON.stringify({ profile: this.profile, host, port, at: Date.now() }));
      await fsp.rename(`${req}.tmp`, req);
    } catch {
      return 'deny';
    }
    let result = 'deny';
    const until = Date.now() + ASK_WAIT;
    while (Date.now() < until) {
      const text = await fsp.readFile(ans, 'utf8').catch(() => null);
      if (text !== null) {
        result = ['once', 'always'].includes(text.trim()) ? 'allow' : 'deny';
        break;
      }
      if (this.listed(host)) {
        result = 'allow';
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    for (const p of [req, ans]) await fsp.rm(p, { force: true }).catch(() => {});
    return result;
  }
}

// opts: { domains, askDir, allowFile, profile, connect(host, port) → socket (tests), log,
// helloWait (tests): ms for the game to say where it goes }
function startProxy(opts = {}) {
  const domains = (opts.domains || []).map((d) => String(d).toLowerCase());
  const asker = opts.allowFile ? new Asker(opts) : null;
  const connect = opts.connect || ((host, port) => net.connect({ host, port, timeout: 20000 }));
  const log = opts.log || (() => {});
  let open = 0;

  const server = net.createServer((c) => {
    if (open >= MAX_CONN) {
      c.destroy();
      return;
    }
    open++;
    let up = null;
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      open--;
      c.destroy();
      if (up) up.destroy();
    };
    c.on('error', end);
    c.on('close', end);
    c.setTimeout(opts.helloWait || HELLO_WAIT, end);

    let buf = Buffer.alloc(0);
    let stage = 'hello';
    let port = 0;
    const need = (n) => (buf.length >= n ? buf : null);
    const take = (n) => {
      const out = buf.subarray(0, n);
      buf = buf.subarray(n);
      return out;
    };

    const onData = async (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length > HELLO_MAX) return end();
      if (stage === 'hello') {
        if (!need(2)) return;
        if (buf[0] !== 5) return end();
        const n = buf[1];
        if (!need(2 + n)) return;
        const methods = take(2 + n).subarray(2);
        if (!methods.includes(0)) {
          c.write(Buffer.from([5, 0xff]));
          return end();
        }
        c.write(Buffer.from([5, 0]));
        stage = 'request';
      }
      if (stage === 'request') {
        if (!need(4)) return;
        const atyp = buf[3];
        const len = atyp === 1 ? 4 : atyp === 4 ? 16 : atyp === 3 ? (need(5) ? 1 + buf[4] : null) : -1;
        if (len === -1) return end();
        if (len === null || !need(4 + len + 2)) return;
        const cmd = buf[1];
        port = buf.readUInt16BE(4 + len);
        take(4 + len + 2);
        if (cmd !== 1 || !PORTS.has(port)) {
          c.write(Buffer.from([5, 2, 0, 1, 0, 0, 0, 0, 0, 0]));
          return end();
        }
        // "connected": then the game's first bytes say where it really goes
        c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        stage = 'first';
        if (!buf.length) return;
      }
      if (stage === 'first') {
        const host = port === 443 ? sniOf(buf) : hostOf(buf);
        if (host === null) return;
        stage = 'deciding';
        c.pause();
        c.removeListener('data', listener);
        // (the person has a minute to answer, and the game says nothing meanwhile)
        c.setTimeout(0);
        const ok = allowed(host, domains) || (asker && (await asker.may(host, port).catch(() => false)));
        if (!ok) {
          log(`refused a connection from the game to ${host || '?'}:${port} (only Mojang, Microsoft and what you allowed)`);
          return end();
        }
        if (done) return;
        up = connect(plainHost(host), port);
        up.on('error', end);
        up.on('close', end);
        up.setTimeout(IDLE, end);
        c.setTimeout(IDLE);
        up.write(buf);
        buf = Buffer.alloc(0);
        up.pipe(c);
        c.pipe(up);
        c.resume();
      }
    };
    const listener = (d) => {
      onData(d).catch(end);
    };
    c.on('data', listener);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      server.on('error', () => {});
      resolve({ port: server.address().port, close: () => new Promise((r) => server.close(() => r())), server });
    });
  });
}

module.exports = { startProxy, sniOf, hostOf, allowed, plainHost, Asker, PORTS };
