// The owner of the data (owner.js) answers the others here: a terminal while
// the window is open, a second terminal, or the window that opens while a
// terminal is working. <settings>/owner.sock, only for this user, in a folder
// no game can reach. One JSON per line:
//   → { id, method, args }        ← { id, ok, value } or { id, ok, error }
//                                 ← { event, payload }
//   → { yield: true }             the window wants the place; the connection
//                                 ends when it is free
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { UserError } = require('../../shared/usertext');
const { own, goOn } = require('./owner');

// what src/cli uses, and nothing else of the API
const METHODS = new Set([
  'terminal.info',
  'instances.list',
  'instances.get',
  'instances.running',
  'instances.launch',
  'instances.stop',
  'content.list',
  'content.cachedUpdates',
  'content.checkUpdates',
  'content.update',
  'history.beforeUpdate',
  'security.check',
  'security.accept',
  'sandbox.checkMods',
  'sandbox.setPerm',
  'sandbox.ackMods',
  'crash.diagnose',
  'logs.read',
  'firewall.answer',
  'tasks.list',
  'tasks.cancel',
]);
// (not the settings': they hold the person's keys)
const CHANNELS = new Set(['tasks:update', 'instance:running', 'instance:step', 'instances:changed', 'content:changed', 'toast', 'sandbox:netAsk']);

// (it answers with all the settings, the keys too: only that it was done)
const DONE_ONLY = new Set(['sandbox.setPerm']);

const MAX_ASK = 1024 * 1024; // a request
const MAX_WAITING = 64 * 1024 * 1024; // said to someone who doesn't read it
const socketFile = (dir) => path.join(dir, 'owner.sock');

const refused = (method) => Object.assign(new Error(`Not allowed from the terminal: ${String(method).slice(0, 80)}`), { code: 'NOT_ALLOWED' });
const gone = () => new UserError('La ventana o la terminal que lo hacía se cerró antes de terminar.', null, { code: 'OWNER_GONE' });
// not started: to be asked of whoever comes next (src/cli/session.js)
const leaving = () => Object.assign(new Error('Leaving'), { code: 'LEAVING' });

// calls fn with each line's JSON; false when it is not one, or too long
function eachMessage(socket, max, fn, bad) {
  const decoder = new StringDecoder('utf8');
  let parts = [];
  let size = 0;
  socket.on('data', (d) => {
    const chunks = decoder.write(d).split('\n');
    for (let i = 0; i < chunks.length; i++) {
      parts.push(chunks[i]);
      size += chunks[i].length;
      if (size > max) return bad();
      if (i === chunks.length - 1) break;
      const line = parts.join('');
      parts = [];
      size = 0;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return bad();
      }
      if (!m || typeof m !== 'object') return bad();
      fn(m);
    }
    return undefined;
  });
}
const say = (socket, m) => {
  if (socket.destroyed) return;
  socket.write(`${JSON.stringify(m)}\n`);
  if (socket.writableLength > MAX_WAITING) socket.destroy();
};

// ready: until when requests wait (the services are being made). busy and
// onYield: a terminal's, which gives its place to the window (the window
// has neither, and keeps it)
async function serve({ dir, call, subscribe, ready = null, busy = null, onYield = null }) {
  const file = socketFile(dir);
  const sockets = new Set();
  let yielding = false;
  let resting = false; // nothing new is started
  let answering = 0;
  const giveWay = async () => {
    if (yielding || !onYield) return;
    yielding = true;
    while (busy() || answering) await new Promise((r) => setTimeout(r, 100));
    resting = true;
    await onYield();
  };
  const answer = async (socket, m) => {
    if (m.yield === true) return giveWay();
    answering++;
    try {
      if (typeof m.method !== 'string' || !METHODS.has(m.method)) throw refused(m.method);
      if (resting) throw leaving();
      await ready;
      const value = await call(m.method, ...(Array.isArray(m.args) ? m.args : []));
      say(socket, { id: m.id, ok: true, value: DONE_ONLY.has(m.method) ? true : value });
    } catch (e) {
      say(socket, { id: m.id, ok: false, error: { message: String((e && e.message) || e), code: (e && e.code) || 'ERROR', data: e && e.data, i18n: e && e.i18n } });
    } finally {
      answering--;
    }
    return undefined;
  };
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    eachMessage(
      socket,
      MAX_ASK,
      (m) => answer(socket, m).catch((e) => console.error('desk', e.message)),
      () => socket.destroy(),
    );
  });
  await fsp.rm(file, { force: true }); // (one left by a crash: the lock is ours)
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(file, resolve);
    // (not with umask: it is the whole process's, and Chromium may be making
    // its folders in this moment. The socket is there as soon as listen returns)
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* it could not be made: 'error' says so */
    }
  });
  server.on('error', (e) => console.error('desk', e.message));
  const off = subscribe((event, payload) => {
    if (CHANNELS.has(event)) for (const s of sockets) say(s, { event, payload });
  });
  return {
    // before leaving: what is being answered is ended, and nothing else started
    rest: () => (resting = true),
    answering: () => answering > 0,
    // (nothing here waits: also called as the process ends)
    close: () => {
      off();
      for (const s of sockets) s.destroy();
      if (server.listening) {
        server.close();
        fs.rmSync(file, { force: true });
      }
    },
  };
}

async function connect(dir, { onEvent = () => {}, onGone = () => {} } = {}) {
  const socket = net.connect(socketFile(dir));
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.once('connect', resolve);
  });
  const asked = new Map();
  let last = 0;
  let open = true;
  let closing = false;
  socket.on('error', () => {});
  socket.on('close', () => {
    open = false;
    for (const { reject } of asked.values()) reject(gone());
    asked.clear();
    if (!closing) onGone();
  });
  eachMessage(
    socket,
    Infinity,
    (m) => {
      if (m.event) return onEvent(m.event, m.payload);
      const p = asked.get(m.id);
      asked.delete(m.id);
      if (!p) return undefined;
      if (m.ok) return p.resolve(m.value);
      return p.reject(Object.assign(new Error(m.error.message), { code: m.error.code, data: m.error.data, i18n: m.error.i18n }));
    },
    () => socket.destroy(),
  );
  return {
    call: (method, ...args) =>
      new Promise((resolve, reject) => {
        if (!open) return reject(gone());
        asked.set(++last, { resolve, reject });
        return say(socket, { id: last, method, args });
      }),
    askToYield: () => say(socket, { yield: true }),
    close: () => {
      closing = true;
      socket.destroy();
    },
  };
}

// For the window, which opens whatever a terminal is doing: the lock, once the
// terminal has ended it. onWait: called once if that takes longer than `after`
async function takeOver(dir, { onWait = () => {}, after = 1000 } = {}) {
  let timer = null;
  let wakes = null;
  try {
    for (;;) {
      const r = await own(dir, 'window');
      if (r.owned) return r;
      if (!timer) {
        timer = setTimeout(onWait, after);
        // (stopped with Ctrl+Z it would never answer)
        goOn(r.owner.pid);
        wakes = setInterval(() => goOn(r.owner.pid), 500);
      }
      await new Promise((resolve) => {
        connect(dir, { onGone: resolve }).then(
          (c) => c.askToYield(),
          () => setTimeout(resolve, 200), // (just starting, or just gone)
        );
      });
    }
  } finally {
    clearTimeout(timer);
    clearInterval(wakes);
  }
}

module.exports = { serve, connect, takeOver, METHODS, CHANNELS };
