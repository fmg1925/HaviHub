// Pings a Minecraft server from this computer (Server List Ping, the same as
// the game's multiplayer screen): latency, players and version. Looks up the
// _minecraft._tcp SRV record when the address has no port.
const net = require('node:net');
const dns = require('node:dns').promises;
const { UserError } = require('../shared/usertext');

function varint(n) {
  const out = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

function readVarint(buf, offset) {
  let n = 0;
  let shift = 0;
  let i = offset;
  for (;;) {
    if (i >= buf.length) return null;
    const b = buf[i++];
    n |= (b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7;
    if (shift > 35) throw new Error('bad varint');
  }
  return { value: n, size: i - offset };
}

const packet = (id, ...parts) => {
  const body = Buffer.concat([varint(id), ...parts]);
  return Buffer.concat([varint(body.length), body]);
};
const str = (s) => {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([varint(b.length), b]);
};

function parseAddress(address) {
  const a = String(address || '').trim();
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(a) || /^([^:]+)(?::(\d+))?$/.exec(a);
  if (!m || Number(m[2]) > 65535) return null;
  return { host: m[1], port: m[2] ? Number(m[2]) : null };
}

async function resolve(address) {
  const p = parseAddress(address);
  if (!p) throw new UserError('Esa dirección no sirve. Revisa que esté bien escrita.');
  if (p.port || net.isIP(p.host)) return { host: p.host, port: p.port || 25565 };
  try {
    // (a network that drops these questions: not half a minute for each server)
    const r = new dns.Resolver({ timeout: 1200, tries: 2 });
    const srv = await r.resolveSrv(`_minecraft._tcp.${p.host}`);
    // an answer with no name ("."): the service isn't there
    if (srv && srv.length && srv[0].name && srv[0].name !== '.') return { host: srv[0].name, port: srv[0].port };
  } catch {
    // no SRV record
  }
  return { host: p.host, port: 25565 };
}

// motd as plain text (the status JSON uses chat components: a text, a list of
// them or an object with more inside). It comes from any server: only so deep
// and so long
const MAX_MOTD = 2048;
function chatText(c) {
  let out = '';
  const walk = (x, depth) => {
    if (depth > 16 || out.length >= MAX_MOTD || x === null || x === undefined) return;
    if (typeof x === 'string' || typeof x === 'number') out += x;
    else if (Array.isArray(x)) for (const y of x) walk(y, depth + 1);
    else if (typeof x === 'object') {
      walk(typeof x.text === 'object' ? '' : x.text, depth + 1);
      if (Array.isArray(x.extra)) walk(x.extra, depth);
    }
  };
  walk(c, 0);
  return out.slice(0, MAX_MOTD).replace(/§./g, '');
}

// ------------------------------------------------------------ modded servers
// What a Forge server says of its mods in its status: the mods it has (id
// and version) and whether the list was cut. Three formats over the years:
//   "modinfo": { modList: [{ modid, version }] }                (1.7–1.12)
//   "forgeData": { mods: [{ modId, modmarker }] }                (1.13–1.18.0)
//   "forgeData": { d: "<15 bits per UTF-16 char>" }              (1.18.1 and newer)
// The last one, as Forge's ServerStatusPing writes it: a size in two chars,
// then a buffer of: truncated (bool), mods (unsigned short), and for each a
// VarInt (channels << 1 | 1 when the server doesn't need the client to have
// it), its id and (without that bit) its version, then its channels (name,
// version, required). NeoForge from 20.4 only says it is modded (no list).
function decodeOptimized(str) {
  const s = String(str || '');
  if (s.length < 2) return null;
  const size = s.charCodeAt(0) | (s.charCodeAt(1) << 15);
  if (size > 4 * 1024 * 1024) return null;
  const out = Buffer.alloc(size);
  let n = 0;
  let value = 0;
  let bits = 0;
  let i = 2;
  while (n < size) {
    while (bits < 8 && i < s.length) {
      value |= (s.charCodeAt(i++) & 0x7fff) << bits;
      bits += 15;
    }
    if (bits < 8) break;
    out[n++] = value & 0xff;
    value >>>= 8;
    bits -= 8;
  }
  return out.subarray(0, n);
}

function bufReader(buf) {
  let p = 0;
  const need = (k) => {
    if (p + k > buf.length) throw new RangeError('short');
  };
  const r = {
    bool: () => (need(1), buf[p++] !== 0),
    ushort: () => (need(2), (p += 2), buf.readUInt16BE(p - 2)),
    varint: () => {
      const v = readVarint(buf, p);
      if (!v) throw new RangeError('short');
      p += v.size;
      return v.value;
    },
    utf: () => {
      const len = r.varint();
      if (len > 32767 * 3) throw new RangeError('long');
      need(len);
      p += len;
      return buf.toString('utf8', p - len, p);
    },
  };
  return r;
}

function forgeMods(status) {
  const st = status && typeof status === 'object' ? status : {};
  const out = { mods: [], truncated: false, loader: null };
  const legacy = st.modinfo && Array.isArray(st.modinfo.modList) ? st.modinfo.modList : null;
  const fd = st.forgeData && typeof st.forgeData === 'object' ? st.forgeData : null;
  if (legacy) {
    out.loader = 'forge';
    for (const m of legacy) if (m && typeof m.modid === 'string') out.mods.push({ id: m.modid, version: String(m.version || '') });
  } else if (fd && typeof fd.d === 'string') {
    out.loader = 'forge';
    const buf = decodeOptimized(fd.d);
    if (buf) {
      const r = bufReader(buf);
      try {
        out.truncated = r.bool();
        const count = r.ushort();
        for (let i = 0; i < count; i++) {
          const flags = r.varint();
          const id = r.utf();
          const serverOnly = (flags & 1) !== 0;
          const version = serverOnly ? '' : r.utf();
          for (let c = 0; c < flags >>> 1; c++) {
            r.utf();
            r.utf();
            r.bool();
          }
          out.mods.push({ id, version, serverOnly });
        }
      } catch {
        // a cut list: what was read stays
        out.truncated = true;
      }
    }
  } else if (fd) {
    out.loader = 'forge';
    const list = Array.isArray(fd.mods) ? fd.mods : Array.isArray(fd.modList) ? fd.modList : [];
    for (const m of list) {
      const id = m && (m.modId || m.modid);
      if (typeof id === 'string') out.mods.push({ id, version: String(m.modmarker || m.version || '') });
    }
  } else if (st.isModded === true || st.neoforge || st.neoForge) out.loader = 'neoforge';
  // the loader itself is in the list (forge, neoforge): its version too
  const own = out.mods.find((m) => m.id === 'neoforge');
  if (own) out.loader = 'neoforge';
  out.loaderVersion = ((out.mods.find((m) => m.id === out.loader) || {}).version || '').trim();
  return out;
}

// the longest answer taken (the game's own limit is 32767 characters; Forge's lists of mods are longer)
const MAX_PACKET = 2 * 1024 * 1024;
const MAX_ICON = 128 * 1024;
const bad = () => new UserError('El servidor no respondió bien');

// (no such name, or nobody to ask: with no internet it is one or the other)
const NO_NAME = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL']);

async function ping(address, { timeout = 3500 } = {}) {
  const { host, port } = await resolve(address);
  return new Promise((resolveP, reject) => {
    const sock = net.createConnection({ host, port });
    let chunks = [];
    let have = 0;
    let want = 1; // bytes needed to go on
    let status = null;
    let sentAt = 0;
    let askedAt = 0;
    let statusRtt = 0;
    let finished = false;
    const result = (latency) => {
      const players = status.players || {};
      const version = status.version || {};
      return {
        latency: Math.max(1, latency),
        online: Number(players.online) || 0,
        max: Number(players.max) || 0,
        version: typeof version.name === 'string' ? version.name.slice(0, 64) : '',
        protocol: Number(version.protocol) || 0,
        motd: chatText(status.description),
        favicon: typeof status.favicon === 'string' && status.favicon.startsWith('data:image/') && status.favicon.length <= MAX_ICON ? status.favicon : null,
        // a modded server's mods, when it says them
        modded: forgeMods(status),
      };
    };
    const done = (err, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolveP(value);
    };
    // what a server says can be anything: an answer that can't be read ends the ping
    const answer = (latency) => {
      let value;
      try {
        value = result(latency);
      } catch {
        return done(bad());
      }
      return done(null, value);
    };
    // some servers answer the status but never the ping: their status time counts
    const timer = setTimeout(() => (status ? answer(statusRtt) : done(new UserError('Sin respuesta'))), timeout);
    const failed = (e) => (NO_NAME.has(e.code) ? new UserError('No se encontró esa dirección. Revisa que esté bien escrita y tu internet.', undefined, { code: e.code }) : new UserError('El servidor no responde.', undefined, { code: e.code }));
    sock.on('error', (e) => (status ? answer(statusRtt) : done(failed(e))));
    sock.on('close', () => (status ? answer(statusRtt) : done(new UserError('Se cortó la conexión'))));
    sock.on('connect', () => {
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(port);
      askedAt = Date.now();
      sock.write(packet(0x00, varint(767), str(host), portBuf, varint(1)));
      sock.write(packet(0x00));
    });
    const read = (chunk) => {
      chunks.push(chunk);
      have += chunk.length;
      if (have < want) return undefined;
      let buf = chunks.length === 1 ? chunk : Buffer.concat(chunks);
      for (;;) {
        const len = readVarint(buf, 0);
        if (len && (len.value < 1 || len.value > MAX_PACKET)) throw bad();
        if (!len || buf.length < len.size + len.value) {
          chunks = [buf];
          have = buf.length;
          want = len ? len.size + len.value : have + 1;
          return undefined;
        }
        const body = buf.subarray(len.size, len.size + len.value);
        buf = buf.subarray(len.size + len.value);
        const id = readVarint(body, 0);
        if (!id) throw bad();
        if (!status && id.value === 0x00) {
          const slen = readVarint(body, id.size);
          if (!slen) throw bad();
          const json = JSON.parse(body.subarray(id.size + slen.size, id.size + slen.size + slen.value).toString('utf8'));
          if (!json || typeof json !== 'object' || Array.isArray(json)) throw bad();
          status = json;
          statusRtt = Date.now() - askedAt;
          const payload = Buffer.alloc(8);
          payload.writeBigInt64BE(BigInt(Date.now()));
          sentAt = Date.now();
          sock.write(packet(0x01, payload));
        } else if (status && id.value === 0x01) return answer(Date.now() - sentAt);
      }
    };
    sock.on('data', (chunk) => {
      if (finished) return;
      try {
        read(chunk);
      } catch {
        if (status) answer(statusRtt);
        else done(bad());
      }
    });
  });
}

module.exports = { ping, parseAddress, resolve, chatText, forgeMods, decodeOptimized };
