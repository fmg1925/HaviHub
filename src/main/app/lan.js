// A profile passed to another computer on the same network (home, LAN
// party): the sender's Havi Hub makes the profile's Prism .zip (as "Exportar"
// does, without this computer's own settings), says on the network that it
// is sharing it (UDP multicast, every 2 s) and serves it to whoever gives the
// 6-digit code shown on its screen. The receiver lists what is being shared,
// asks for the code, downloads the .zip and imports it as any other.
//
// The same code works for everyone, one after another or several at once, until
// the share ends. It is the only key: a computer that gives 5 wrong ones is not
// heard any more, after 30 in all the share ends, and it ends by itself 30
// minutes after the last one who received it (4 hours at most). What goes over the network is the .zip as it is (no encryption):
// the profile's mods, settings and saved servers, not personal data.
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
const { refuseOpenWorlds } = require('./helpers');
const { isPrivate, kindOf } = require('../netkinds');

const GROUP = '239.255.72.86';
const PORT = 47286;
const ANNOUNCE_MS = 2000;
const SHARE_MS = 30 * 60000; // from its start, and again from each computer that received it
const SHARE_MAX_MS = 4 * 60 * 60000;
const MAX_ACTIVE = 8; // computers receiving it at once: the next ones wait for their turn
const TURN_MS = 3000; // how often they ask again…
const TURN_MAX_MS = 15 * 60000; // …and for how long
const MAX_WRONG_EACH = 5; // from one address
const MAX_WRONG = 30; // from all of them: the chance of guessing is 30 in a million
const MAX_DOWNLOAD = 8 * 1024 ** 3;
const MAGIC = 'havihub-share/1';
// the shares listed at once (what arrives beyond them waits: a network can't
// fill the list, or the memory, with made-up ones)
const MAX_FOUND = 32;
const MAX_PER_ADDRESS = 4; // one computer alone can't fill it

const lanDir = () => path.join(app.getPath('userData'), 'lan');
const need = (name) => {
  const s = state.services && state.services[name];
  if (!s) throw new UserError('Todavía está cargando. Prueba de nuevo en un momento.');
  return s;
};
const safeEq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const clip = (s, n) => String(s == null ? '' : s).replace(/\p{Cc}/gu, ' ').replace(/\p{Cf}/gu, '').slice(0, n);
// two names that look the same (width, invisible characters, spaces, case)
const looks = (s) => String(s).normalize('NFKC').replace(/[\p{Cf}\p{M}]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();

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
  const { id, name, code, size, startedAt, endsAt, downloads, active, wrong, preparing } = share;
  return { id, name, code, size, startedAt, endsAt, downloads, active, wrong, preparing: Boolean(preparing), addresses: localAddresses() };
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
  // (a timer waits longer than it says after the computer slept)
  if (Date.now() >= s.endsAt) return stopShare();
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
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || !a.netmask) continue;
      // not to an address of the internet: this is for the network at home (or
      // a cable between two computers, 169.254) and the virtual ones
      if (!isPrivate(a.address) && !/^169\.254\./.test(a.address) && ['', 'lan', 'vpn'].includes(kindOf(name, a.address))) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((b, i) => (b | (~mask[i] & 255)) & 255).join('.'));
    }
  }
  return [...out];
}

async function startShare(id, { includeWorlds = false } = {}) {
  need('modpacks').refuseHalf(id);
  if (includeWorlds === true) await refuseOpenWorlds(id);
  await stopShare();
  const inst = await need('instances').get(id);
  const key = crypto.randomBytes(8).toString('hex');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const s = { key, id, name: inst.name, code, startedAt: Date.now(), endsAt: Date.now() + SHARE_MS, wrong: 0, wrongFrom: new Map(), downloads: 0, active: 0, preparing: true, info: { mcVersion: inst.mcVersion || '', loader: (inst.loader && inst.loader.name) || '' } };
  share = s;
  emit('lan:share', shareStatus());
  try {
    await fsp.mkdir(lanDir(), { recursive: true, mode: 0o700 });
    s.file = path.join(lanDir(), `out-${key}.zip`);
    await need('modpacks').exportZip(id, s.file, { includeWorlds: includeWorlds === true, personalSettings: 'drop' });
    // (stopped meanwhile: what was opened closes, nothing is announced)
    const stillOn = () => {
      if (share !== s) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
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
    await new Promise((resolve, reject) => {
      s.socket.once('error', reject);
      s.socket.bind(0, resolve);
    });
    s.socket.on('error', (e) => console.error('lan share', e.message));
    stillOn();
    s.socket.setBroadcast(true);
    s.socket.setMulticastTTL(1);
    s.preparing = false;
    announce(s);
    s.timer = setInterval(() => announce(s), ANNOUNCE_MS);
    endAt(s, s.endsAt);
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

// when the share ends by itself
function endAt(s, at) {
  s.endsAt = Math.min(at, s.startedAt + SHARE_MAX_MS);
  clearTimeout(s.end);
  s.end = setTimeout(() => share === s && stopShare(), Math.max(0, s.endsAt - Date.now()));
}

function serve(s, req, res) {
  const fail = (code) => {
    res.writeHead(code, { 'content-type': 'text/plain' });
    res.end(String(code));
  };
  if (share !== s || req.method !== 'GET' || req.url !== `/${s.key}`) return fail(404);
  // (ending: the right code doesn't work any more either)
  const from = String(req.socket.remoteAddress || '');
  const tries = s.wrongFrom.get(from) || 0;
  if (s.wrong >= MAX_WRONG || tries >= MAX_WRONG_EACH) return fail(429); // (said apart: no code works from there any more)
  const given = String(req.headers['x-havihub-code'] || '');
  if (!/^\d{6}$/.test(given) || !safeEq(given, s.code)) {
    s.wrong++;
    s.wrongFrom.set(from, tries + 1);
    emit('lan:share', shareStatus());
    // each wrong code waits, and too many end the share
    return setTimeout(() => {
      fail(403);
      if (s.wrong < MAX_WRONG) return;
      const end = () => share === s && stopShare();
      if (res.destroyed) end(); // (it didn't wait for the answer)
      else res.once('close', end);
    }, 800);
  }
  if (s.active >= MAX_ACTIVE) return fail(503);
  s.active++;
  emit('lan:share', shareStatus());
  res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(s.size), 'x-havihub-name': encodeURIComponent(s.name) });
  const stream = fs.createReadStream(s.file);
  stream.on('error', () => res.destroy());
  // (a receiver that stops reading doesn't keep its place)
  res.setTimeout(60000, () => res.destroy());
  stream.pipe(res);
  res.on('close', () => {
    s.active--;
    stream.destroy();
    if (share !== s) return;
    if (res.writableFinished) {
      s.downloads++;
      endAt(s, Date.now() + SHARE_MS); // (there may be others still to come)
    }
    emit('lan:share', shareStatus());
  });
}

// ------------------------------------------------------------ receiving
let listener = null;
const found = new Map(); // key@address → { …, address, seen }

function listShares() {
  const now = Date.now();
  for (const [k, v] of found) if (now - v.seen > 8000) found.delete(k);
  const list = [...found.values()];
  // twin: another address announces the same one, or one that looks the same.
  // (One of them may not be what it says; or it is one computer on two networks.)
  const twin = (x) => list.some((y) => y !== x && y.address !== x.address && (y.share === x.share || looks(y.name) === looks(x.name)));
  return list.map((x) => ({ key: x.key, name: x.name, from: x.from, mc: x.mc, loader: x.loader, size: x.size, address: x.address, twin: twin(x) }));
}

let opening = null;
let wanted = false; // the dialog is open
function listen() {
  wanted = true;
  clearTimeout(listen.idle);
  listen.idle = setTimeout(stopListening, 10 * 60000);
  if (listener) {
    joinGroup(listener);
    return Promise.resolve(listShares());
  }
  if (!opening) opening = openListener().finally(() => (opening = null));
  return opening;
}

// The group is joined on each network of the computer: with none said, the
// system chooses one, which can be a virtual one. A network that comes back
// (the Wi-Fi, a cable, after sleeping) has to be joined again.
function joinGroup(sock) {
  const now = localAddresses().sort().join();
  if (sock.joined === now) return;
  sock.joined = now;
  for (const address of [undefined, ...localAddresses()]) {
    for (const go of ['dropMembership', 'addMembership']) {
      try {
        sock[go](GROUP, address);
      } catch {
        /* not in it, or that network has no multicast: broadcast still arrives */
      }
    }
  }
}

// "Actualizar": from the start, with a new socket and an empty list
async function refresh() {
  if (opening) await opening.catch(() => {});
  stopListening();
  return listen();
}

async function openListener() {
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
    // (what another address says of the same share doesn't take its place: both
    // are listed, and marked)
    const key = `${m.key}@${rinfo.address}`;
    const isNew = !found.has(key);
    if (isNew && found.size >= MAX_FOUND) {
      listShares(); // (the ones no longer announced go)
      if (found.size >= MAX_FOUND) return;
    }
    if (isNew && [...found.values()].filter((x) => x.address === rinfo.address).length >= MAX_PER_ADDRESS) return;
    found.set(key, { key, share: m.key, name: clip(m.name, 64), from: clip(m.from, 64), mc: clip(m.mc, 32), loader: clip(m.loader, 16), size: Number(m.size) || 0, port: m.port, address: rinfo.address, seen: Date.now() });
    if (isNew) emit('lan:found', listShares());
  });
  await new Promise((resolve, reject) => {
    sock.once('error', reject);
    sock.bind(PORT, () => {
      sock.removeListener('error', reject);
      resolve();
    });
  });
  joinGroup(sock);
  // (closed while it opened)
  if (!wanted) {
    sock.close();
    return [];
  }
  listener = sock;
  return listShares();
}

function stopListening() {
  wanted = false;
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

const names = new Map(); // a received file → its profile's name
let receiving = null; // the profile that is arriving: { req, cancelled }
const cancelled = () => Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
// "Cancelar": what arrives is dropped
function cancelReceive() {
  if (!receiving) return;
  receiving.cancelled = true;
  if (receiving.req) receiving.req.destroy(cancelled());
}

// The share's .zip, with its code: the file's path (to import), or a UserError
async function receive(key, code) {
  const s = found.get(String(key || ''));
  if (!s) throw new UserError('Ese perfil ya no se está compartiendo.');
  if (!/^\d{6}$/.test(String(code || ''))) throw new UserError('El código tiene 6 cifras.');
  const job = { req: null, cancelled: false };
  receiving = job;
  await fsp.mkdir(lanDir(), { recursive: true, mode: 0o700 });
  const file = path.join(lanDir(), `in-${crypto.randomBytes(6).toString('hex')}.zip`);
  const until = Date.now() + TURN_MAX_MS;
  try {
    // false: others are receiving it, and this one waits for its turn
    while (!(await fetchInto(file))) {
      if (Date.now() > until) throw new UserError('Ese PC está enviando el perfil a otros. Prueba en un momento.');
      emit('lan:progress', { key: s.key, waiting: true });
      for (const next = Date.now() + TURN_MS; Date.now() < next && !job.cancelled; ) await new Promise((r) => setTimeout(r, 100));
    }
  } catch (e) {
    await fsp.rm(file, { force: true }).catch(() => {});
    emit('lan:progress', null);
    if (job.cancelled) throw cancelled();
    throw e instanceof UserError ? e : new UserError('No se pudo recibir el perfil: {why}', { why: e.message });
  } finally {
    if (receiving === job) receiving = null;
  }
  emit('lan:progress', null);
  names.set(file, s.name);
  return { path: file };

  async function fetchInto(dest) {
    if (job.cancelled) throw cancelled();
    return new Promise((resolve, reject) => {
      const req = http.get({ host: s.address, port: s.port, path: `/${s.share}`, headers: { 'x-havihub-code': String(code) }, timeout: 15000 }, (res) => {
        if (res.statusCode === 403) {
          res.resume();
          return reject(new UserError('El código no es correcto.'));
        }
        if (res.statusCode === 429) {
          res.resume();
          return reject(new UserError('Demasiados códigos incorrectos desde este PC. Pide que lo compartan de nuevo.'));
        }
        if (res.statusCode === 503) {
          res.resume();
          return resolve(false);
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
        const out = fs.createWriteStream(dest, { mode: 0o600 });
        res.on('data', (c) => {
          got += c.length;
          if (got > MAX_DOWNLOAD || (total && got > total)) res.destroy(new Error('too big'));
          if (Date.now() - last > 250) {
            last = Date.now();
            emit('lan:progress', { key: s.key, got, total });
          }
        });
        res.on('error', (e) => {
          out.destroy();
          reject(e);
        });
        out.on('error', reject);
        out.on('finish', () => (total && got !== total ? reject(new UserError('La descarga se cortó. Prueba de nuevo.')) : resolve(true)));
        res.pipe(out);
      });
      job.req = req;
      req.on('timeout', () => req.destroy(new UserError('El otro PC no responde. ¿Están en la misma red?')));
      req.on('error', reject);
    });
  }
}

// what an earlier run left in the folder
async function cleanup() {
  for (const f of await fsp.readdir(lanDir()).catch(() => [])) if (/^(in|out)-[0-9a-f]+\.zip$/.test(f)) await fsp.rm(path.join(lanDir(), f), { force: true }).catch(() => {});
}

// a received .zip, once imported (or not wanted)
async function discard(file) {
  const f = path.resolve(String(file || ''));
  names.delete(f);
  if (path.dirname(f) === lanDir() && /^in-[0-9a-f]+\.zip$/.test(path.basename(f))) await fsp.rm(f, { force: true }).catch(() => {});
}

// the profile's name of a received file ('': another file)
const receivedName = (file) => names.get(path.resolve(String(file || ''))) || '';

module.exports = { localAddresses, startShare, stopShare, shareStatus, listen, refresh, stopListening, listShares, receive, cancelReceive, discard, cleanup, receivedName, broadcastTargets, PORT, GROUP, MAX_ACTIVE };
