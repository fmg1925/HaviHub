// Discord Rich Presence over Discord's local IPC socket (the official way an
// app tells the Discord client what the person is doing). No library: a frame
// is op (int32 LE), length (int32 LE) and JSON. Works with the Discord app on
// Windows (named pipe) and Linux/macOS (Unix socket), also its Flatpak and
// Snap builds. Nothing is sent anywhere else.
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

function encode(op, data) {
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}

// where the Discord client listens, in the order Discord's own SDK looks
function socketPaths(platform = process.platform, env = process.env) {
  const out = [];
  if (platform === 'win32') {
    for (let i = 0; i < 10; i++) out.push(`\\\\?\\pipe\\discord-ipc-${i}`);
    return out;
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const bases = [env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, uid != null ? `/run/user/${uid}` : null, '/tmp'].filter(Boolean);
  // the Flatpak and Snap builds of Discord (and Vesktop) keep theirs one folder deeper
  const subs = ['', 'app/com.discordapp.Discord', 'app/com.discordapp.DiscordCanary', 'app/dev.vencord.Vesktop', '.flatpak/dev.vencord.Vesktop/xdg-run', 'snap.discord', 'snap.discord-canary'];
  for (const b of [...new Set(bases)]) for (const s of subs) for (let i = 0; i < 10; i++) out.push(path.posix.join(b, s, `discord-ipc-${i}`));
  return out;
}

function tryConnect(p, timeoutMs) {
  return new Promise((resolve) => {
    const sock = net.createConnection(p);
    const done = (ok) => {
      clearTimeout(timer);
      sock.removeAllListeners('connect');
      sock.removeAllListeners('error');
      if (!ok) sock.destroy();
      resolve(ok ? sock : null);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

class DiscordIpc {
  constructor(clientId, { paths } = {}) {
    this.clientId = String(clientId);
    this.paths = paths || socketPaths();
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.pending = new Map();
    this.onClose = null;
    // onEvent(evt, data): what was subscribed to (ACTIVITY_JOIN…)
    this.onEvent = null;
  }

  get connected() {
    return Boolean(this.sock && !this.sock.destroyed && this.ready);
  }

  // true once the Discord client answered the handshake; false when it isn't running
  async connect() {
    if (this.connected) return true;
    for (const p of this.paths) {
      const sock = await tryConnect(p, 600);
      if (!sock) continue;
      this.sock = sock;
      this.ready = false;
      this.buf = Buffer.alloc(0);
      sock.on('data', (d) => this.onData(d));
      // (only this socket's end counts: an earlier one's can come late)
      const over = () => this.sock === sock && this.dropped();
      sock.on('close', over);
      sock.on('error', over);
      const ok = await new Promise((resolve) => {
        this.readyWaiter = resolve;
        setTimeout(() => resolve(false), 4000);
        sock.write(encode(OP.HANDSHAKE, { v: 1, client_id: this.clientId }));
      });
      this.readyWaiter = null;
      if (ok) {
        this.ready = true;
        return true;
      }
      sock.destroy();
      this.sock = null;
    }
    return false;
  }

  dropped() {
    const was = Boolean(this.sock);
    this.sock = null;
    this.ready = false;
    for (const [, p] of this.pending) p.reject(new Error('Discord closed the connection'));
    this.pending.clear();
    if (this.readyWaiter) this.readyWaiter(false);
    if (was && this.onClose) this.onClose();
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0);
      const len = this.buf.readInt32LE(4);
      if (len < 0 || len > 1024 * 1024) return this.close();
      if (this.buf.length < 8 + len) return;
      let msg = null;
      try {
        msg = JSON.parse(this.buf.subarray(8, 8 + len).toString('utf8'));
      } catch {
        msg = null;
      }
      this.buf = this.buf.subarray(8 + len);
      if (op === OP.PING && this.sock) this.sock.write(encode(OP.PONG, msg || {}));
      else if (op === OP.CLOSE) this.close();
      else if (op === OP.FRAME && msg) {
        if (msg.evt === 'READY' && this.readyWaiter) this.readyWaiter(true);
        else if (msg.nonce && this.pending.has(msg.nonce)) {
          const p = this.pending.get(msg.nonce);
          this.pending.delete(msg.nonce);
          if (msg.evt === 'ERROR') p.reject(new Error((msg.data && msg.data.message) || 'Discord error'));
          else p.resolve(msg.data);
        } else if (msg.cmd === 'DISPATCH' && typeof msg.evt === 'string' && this.onEvent) {
          try {
            this.onEvent(msg.evt, msg.data && typeof msg.data === 'object' ? msg.data : {});
          } catch {
            /* only a listener */
          }
        }
      }
    }
  }

  request(cmd, args, evt) {
    if (!this.connected) return Promise.reject(new Error('Not connected to Discord'));
    const nonce = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      this.pending.set(nonce, { resolve, reject });
      setTimeout(() => {
        if (this.pending.delete(nonce)) reject(new Error('Discord did not answer'));
      }, 5000);
      this.sock.write(encode(OP.FRAME, evt ? { cmd, args, evt, nonce } : { cmd, args, nonce }));
    });
  }

  // Discord's events for this app: ACTIVITY_JOIN (a friend's "Unirse" was
  // clicked here), ACTIVITY_JOIN_REQUEST (a friend asks to join)
  subscribe(evt) {
    return this.request('SUBSCRIBE', {}, evt);
  }

  // activity: null clears it
  setActivity(activity) {
    return this.request('SET_ACTIVITY', { pid: process.pid, activity: activity || undefined });
  }

  close() {
    if (!this.sock) return;
    try {
      this.sock.write(encode(OP.CLOSE, {}));
    } catch {
      /* already gone */
    }
    const { sock } = this;
    this.dropped();
    sock.destroy();
  }
}

// Discord wants 2 to 128 characters in its text fields
function fitText(s, fallback = '') {
  let v = String(s == null ? '' : s)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim();
  if (!v) v = fallback;
  if (v.length < 2) v = `${v}  `.slice(0, 2);
  return v.length > 128 ? `${v.slice(0, 127)}…` : v;
}

module.exports = { DiscordIpc, socketPaths, encode, fitText, OP };
