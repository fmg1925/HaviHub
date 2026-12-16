// A profile passed to another computer on the same network (home, LAN
// party): the sender's Havi Hub makes the profile's Prism .zip (as "Exportar"
// does, without this computer's own settings), says on the network that it
// is sharing it (UDP multicast, every 2 s) and serves it to whoever gives the
// 6-digit code shown on its screen. The receiver lists what is being shared,
// asks for the code, downloads the .zip and imports it as any other.
//
// The code is the only key: after 10 wrong ones the share ends, and it ends by
// itself after 30 minutes. What goes over the network is the .zip as it is
// (no encryption): the profile's mods and settings, not personal data.
const { app } = require('electron');
const dgram = require('node:dgram');
const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { UserError } = require('../../shared/usertext');
const state = require('./state');
const { emit } = require('./events');

const GROUP = '239.255.72.86';
const PORT = 47286;
const ANNOUNCE_MS = 2000;
const SHARE_MS = 30 * 60000;
const MAX_WRONG = 10;
const MAX_DOWNLOAD = 8 * 1024 ** 3;
const MAGIC = 'havihub-share/1';
// the shares listed at once (what arrives beyond them waits: a network can't
// fill the list, or the memory, with made-up ones)
const MAX_FOUND = 32;

const lanDir = () => path.join(app.getPath('userData'), 'lan');
const need = (name) => {
  const s = state.services && state.services[name];
  if (!s) throw new UserError('Havi Hub todavía está cargando. Prueba de nuevo en un momento.');
  return s;
};
const safeEq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

// ------------------------------------------------------------ sending
let share = null; // { key, id, name, code, file, size, server, socket, timer, wrong, downloads, info }

// this computer's addresses on its networks: shown next to the code, so the
// person receiving can tell this share from one another computer announces
// with the same name (anyone on the network can announce)
function localAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  return [...new Set(out)];
}

function shareStatus() {
  if (!share) return null;
  const { id, name, code, size, startedAt, endsAt, downloads, wrong, preparing } = share;
  return { id, name, code, size, startedAt, endsAt, downloads, wrong, preparing: Boolean(preparing), addresses: localAddresses() };
}

async function stopShare() {
  const s = share;
  share = null;
  if (!s) return null;
  clearInterval(s.timer);
  clearTimeout(s.end);
  try {
    s.socket && s.socket.close();
  } catch {
    /* closed */
  }
  if (s.server) {
    s.server.close();
    // (and the connections still open: a download in progress ends too)
    s.server.closeAllConnections();
  }
  if (s.file) await fsp.rm(s.file, { force: true }).catch(() => {});
  emit('lan:share', null);
  return null;
}

function announce(s) {
  const msg = Buffer.from(
    JSON.stringify({
      t: MAGIC,
      key: s.key,
      name: clip(s.name, 64),
      from: clip(os.hostname(), 64),
      mc: clip(s.info.mcVersion, 32),
      loader: clip(s.info.loader, 16),
      size: s.size,
      port: s.port,
    }),
  );
  for (const addr of broadcastTargets()) s.socket.send(msg, PORT, addr, () => {});
}

// the multicast group, and each network's broadcast address (some routers
// and Wi-Fi drop multicast)
function broadcastTargets() {
  const out = new Set([GROUP]);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || !a.netmask) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((b, i) => (b | (~mask[i] & 255)) & 255).join('.'));
    }
  }
  return [...out];
}

async function startShare(id, { includeWorlds = false } = {}) {
  await stopShare();
  const inst = await need('instances').get(id);
  const key = crypto.randomBytes(8).toString('hex');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const s = { key, id, name: inst.name, code, startedAt: Date.now(), endsAt: Date.now() + SHARE_MS, wrong: 0, downloads: 0, active: 0, preparing: true, info: { mcVersion: inst.mcVersion || '', loader: inst.loader || '' } };
  share = s;
  emit('lan:share', shareStatus());
  try {
    await fsp.mkdir(lanDir(), { recursive: true, mode: 0o700 });
    s.file = path.join(lanDir(), `out-${key}.zip`);
    await need('modpacks').exportZip(id, s.file, { includeWorlds: includeWorlds === true, includeScreenshots: false, personalSettings: 'drop' });
    // (stopped meanwhile: what was opened closes, nothing is announced)
    const stillOn = () => {
      if (share !== s) throw new Error('cancelled');
    };
    stillOn();
    s.size = (await fsp.stat(s.file)).size;
    s.server = http.createServer((req, res) => serve(s, req, res));
    s.server.headersTimeout = 10000;
    s.server.requestTimeout = 0;
    await new Promise((resolve, reject) => {
      s.server.once('error', reject);
      s.server.listen(0, '0.0.0.0', resolve);
    });
    stillOn();
    s.port = s.server.address().port;
    s.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    await new Promise((resolve) => s.socket.bind(0, resolve));
    stillOn();
    s.socket.setBroadcast(true);
    s.socket.setMulticastTTL(1);
    s.preparing = false;
    announce(s);
    s.timer = setInterval(() => announce(s), ANNOUNCE_MS);
    s.end = setTimeout(() => stopShare(), SHARE_MS);
    emit('lan:share', shareStatus());
    return shareStatus();
  } catch (e) {
    if (share === s) await stopShare();
    else {
      try {
        if (s.socket) s.socket.close();
      } catch {
        /* closed */
      }
      if (s.server) {
        s.server.close();
        s.server.closeAllConnections();
      }
      if (s.file) await fsp.rm(s.file, { force: true }).catch(() => {});
    }
    throw e;
  }
}

function serve(s, req, res) {
  const fail = (code) => {
    res.writeHead(code, { 'content-type': 'text/plain' });
    res.end(String(code));
  };
  if (share !== s || req.method !== 'GET' || req.url !== `/${s.key}`) return fail(404);
  // (ending: the right code doesn't work any more either)
  if (s.wrong >= MAX_WRONG) return fail(403);
  const given = String(req.headers['x-havihub-code'] || '');
  if (!/^\d{6}$/.test(given) || !safeEq(given, s.code)) {
    s.wrong++;
    emit('lan:share', shareStatus());
    // each wrong code waits, and too many end the share
    return setTimeout(() => {
      fail(403);
      if (s.wrong >= MAX_WRONG && share === s) res.on('finish', () => stopShare());
    }, 800);
  }
  if (s.active >= 3) return fail(503);
  s.active++;
  res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(s.size), 'x-havihub-name': encodeURIComponent(s.name) });
  const stream = fs.createReadStream(s.file);
  stream.pipe(res);
  res.on('close', () => {
    s.active--;
    stream.destroy();
    if (res.writableFinished) {
      s.downloads++;
      emit('lan:share', shareStatus());
    }
  });
}

// ------------------------------------------------------------ receiving
let listener = null;
const found = new Map(); // key → { …, address, seen }

function listShares() {
  const now = Date.now();
  for (const [k, v] of found) if (now - v.seen > 8000) found.delete(k);
  const list = [...found.values()];
  // twin: another computer announces one with the same name, from the same
  // computer name (one of them isn't what it says it is)
  const twin = (x) => list.some((y) => y !== x && y.address !== x.address && y.name === x.name && y.from === x.from);
  return list.map((x) => ({ key: x.key, name: x.name, from: x.from, mc: x.mc, loader: x.loader, size: x.size, address: x.address, twin: twin(x) }));
}

async function listen() {
  if (listener) return listShares();
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('error', () => {
    try {
      sock.close();
    } catch {
      /* closed */
    }
    if (listener === sock) listener = null;
  });
  sock.on('message', (buf, rinfo) => {
    if (buf.length > 2048) return;
    let m = null;
    try {
      m = JSON.parse(buf.toString('utf8'));
    } catch {
      return;
    }
    if (!m || m.t !== MAGIC || !/^[0-9a-f]{16}$/.test(m.key) || !Number.isInteger(m.port) || m.port < 1 || m.port > 65535) return;
    // our own share isn't something to receive
    if (share && share.key === m.key) return;
    const isNew = !found.has(m.key);
    if (isNew && found.size >= MAX_FOUND) {
      listShares(); // (the ones no longer announced go)
      if (found.size >= MAX_FOUND) return;
    }
    // a share stays where it was first heard from
    if (!isNew && found.get(m.key).address !== rinfo.address) return;
    found.set(m.key, { key: m.key, name: clip(m.name, 64), from: clip(m.from, 64), mc: clip(m.mc, 32), loader: clip(m.loader, 16), size: Number(m.size) || 0, port: m.port, address: rinfo.address, seen: Date.now() });
    if (isNew) emit('lan:found', listShares());
  });
  await new Promise((resolve, reject) => {
    sock.once('error', reject);
    sock.bind(PORT, () => {
      sock.removeListener('error', reject);
      resolve();
    });
  });
  try {
    sock.addMembership(GROUP);
  } catch {
    /* broadcast still arrives */
  }
  listener = sock;
  // stops listening by itself after a while unasked
  clearTimeout(listen.idle);
  listen.idle = setTimeout(stopListening, 10 * 60000);
  return listShares();
}

function stopListening() {
  clearTimeout(listen.idle);
  if (listener) {
    try {
      listener.close();
    } catch {
      /* closed */
    }
  }
  listener = null;
  found.clear();
}

// The share's .zip, with its code: the file's path (to import), or a UserError
async function receive(key, code) {
  const s = found.get(String(key || ''));
  if (!s) throw new UserError('Ese perfil ya no se está compartiendo.');
  if (!/^\d{6}$/.test(String(code || ''))) throw new UserError('El código tiene 6 cifras.');
  await fsp.mkdir(lanDir(), { recursive: true, mode: 0o700 });
  const file = path.join(lanDir(), `in-${crypto.randomBytes(6).toString('hex')}.zip`);
  try {
    await new Promise((resolve, reject) => {
      const req = http.get({ host: s.address, port: s.port, path: `/${s.key}`, headers: { 'x-havihub-code': String(code) }, timeout: 15000 }, (res) => {
        if (res.statusCode === 403) {
          res.resume();
          return reject(new UserError('El código no es correcto.'));
        }
        if (res.statusCode === 503) {
          res.resume();
          return reject(new UserError('Ese equipo está enviando el perfil a otros. Prueba de nuevo en un momento.'));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new UserError('Ese perfil ya no se está compartiendo.'));
        }
        const total = Number(res.headers['content-length']) || 0;
        if (total > MAX_DOWNLOAD) {
          res.destroy();
          return reject(new UserError('El perfil es demasiado grande.'));
        }
        let got = 0;
        let last = 0;
        const out = fs.createWriteStream(file, { mode: 0o600 });
        res.on('data', (c) => {
          got += c.length;
          if (got > MAX_DOWNLOAD || (total && got > total)) res.destroy(new Error('too big'));
          if (Date.now() - last > 250) {
            last = Date.now();
            emit('lan:progress', { key: s.key, got, total });
          }
        });
        res.on('error', reject);
        out.on('error', reject);
        out.on('finish', () => (total && got !== total ? reject(new UserError('La descarga se cortó. Prueba de nuevo.')) : resolve()));
        res.pipe(out);
      });
      req.on('timeout', () => req.destroy(new UserError('El otro equipo no responde. Comprueba que estáis en la misma red.')));
      req.on('error', reject);
    });
  } catch (e) {
    await fsp.rm(file, { force: true }).catch(() => {});
    throw e instanceof UserError ? e : new UserError('No se pudo recibir el perfil: {why}', { why: e.message });
  }
  emit('lan:progress', null);
  return { path: file };
}

// what an earlier run left in the folder
async function cleanup() {
  for (const f of await fsp.readdir(lanDir()).catch(() => [])) if (/^(in|out)-[0-9a-f]+\.zip$/.test(f)) await fsp.rm(path.join(lanDir(), f), { force: true }).catch(() => {});
}

// a received .zip, once imported (or not wanted)
async function discard(file) {
  const f = path.resolve(String(file || ''));
  if (path.dirname(f) === lanDir() && /^in-[0-9a-f]+\.zip$/.test(path.basename(f))) await fsp.rm(f, { force: true }).catch(() => {});
}

const isReceived = (file) => {
  const f = path.resolve(String(file || ''));
  return path.dirname(f) === lanDir() && /^in-[0-9a-f]+\.zip$/.test(path.basename(f));
};

module.exports = { localAddresses, startShare, stopShare, shareStatus, listen, stopListening, listShares, receive, discard, cleanup, isReceived, broadcastTargets, PORT, GROUP };
