// Worlds opened to LAN, on every network this computer is on (netkinds.js).
// Minecraft says "a world is open here" with a small UDP message to
// 224.0.2.60:4445, every 1.5 s, but only on the computer's main network: a
// friend on Radmin VPN, Hamachi or ZeroTier doesn't hear it, so the world
// doesn't show up in their game's list. Here:
//   - every network is heard: the list of worlds open nearby, and on which network;
//   - a world opened on this computer is said again on each virtual network,
//     so friends there see it in their game's own list (no Havi Hub needed
//     on their side). Tailscale carries no multicast: its address is shown
//     to give to them instead.
// The message is "[MOTD]<text>[/MOTD][AD]<port>[/AD]".
const dgram = require('node:dgram');
const netkinds = require('./netkinds');

const GROUP = '224.0.2.60';
const PORT = 4445;
const GONE_MS = 6000;
const MAX_FOUND = 48;
// (one computer can't fill the list by itself)
const MAX_PER_ADDRESS = 4;
const MAX_MOTD = 256;

function parse(buf) {
  const s = buf.toString('utf8', 0, Math.min(buf.length, 1024));
  const motd = /\[MOTD\]([\s\S]*?)\[\/MOTD\]/.exec(s);
  const ad = /\[AD\](\d{1,5})\[\/AD\]/.exec(s);
  if (!ad) return null;
  const port = Number(ad[1]);
  if (!(port > 0 && port < 65536)) return null;
  // the game's colors and formatting (§x) are not shown
  const text = (motd ? motd[1] : '').replace(/\u00a7./g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_MOTD);
  return { motd: text, port };
}
const message = (motd, port) => Buffer.from(`[MOTD]${motd}[/MOTD][AD]${port}[/AD]`);

class LanWorlds {
  // isOwn(address, motd): a world of this computer (default: from one of its addresses)
  constructor({ onChange = () => {}, repeat = () => true, networks = netkinds.networks, dgramImpl = dgram, isOwn = null } = {}) {
    this.onChange = onChange;
    this.isOwn = isOwn;
    this.repeat = repeat;
    this.networks = networks;
    this.dgram = dgramImpl;
    this.found = new Map(); // "address:port" → { motd, address, port, network, own, seen }
    this.sock = null;
    this.senders = new Map(); // virtual network address → socket
    this.origins = new Map(); // port of a world of this computer → { from, seen }: the game's own announcements
    this.timer = null;
    this.nets = [];
  }

  start() {
    if (this.sock) return;
    this.nets = this.networks();
    const sock = this.dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.sock = sock;
    sock.on('error', () => this.stop());
    sock.on('message', (buf, rinfo) => this.heard(buf, rinfo));
    sock.bind(PORT, () => {
      for (const n of this.nets) {
        try {
          sock.addMembership(GROUP, n.address);
        } catch {
          /* a network that carries no multicast */
        }
      }
    });
    this.timer = setInterval(() => this.tidy(), 2000);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    for (const s of [this.sock, ...this.senders.values()]) {
      try {
        s && s.close();
      } catch {
        /* closed */
      }
    }
    this.sock = null;
    this.senders.clear();
    this.origins.clear();
    if (this.found.size) {
      this.found.clear();
      this.onChange(this.list());
    }
  }

  // the networks changed (a VPN turned on or off): listen on them all again
  refresh() {
    const next = this.networks();
    if (this.sock && JSON.stringify(next) === JSON.stringify(this.nets)) return;
    this.stop();
    this.start();
  }

  heard(buf, rinfo) {
    const m = parse(buf);
    if (!m || !rinfo || !rinfo.address) return;
    const mine = this.nets.some((n) => n.address === rinfo.address) || rinfo.address.startsWith('127.');
    const own = this.isOwn ? this.isOwn(rinfo.address, m.motd, mine) : mine;
    // what this computer said again on a virtual network comes back here too
    // (from another socket than the game's: the first one heard is the game's,
    // which may well announce on a virtual network's address itself)
    if (own) {
      const from = `${rinfo.address}:${rinfo.port}`;
      const o = this.origins.get(m.port);
      if (o && o.from !== from && Date.now() - o.seen <= GONE_MS) return;
      this.origins.set(m.port, { from, seen: Date.now() });
    }
    const key = `${rinfo.address}:${m.port}`;
    const before = this.found.get(key);
    const isNew = !before || before.motd !== m.motd;
    if (!before && !own && (this.found.size >= MAX_FOUND || [...this.found.values()].filter((w) => w.address === rinfo.address).length >= MAX_PER_ADDRESS)) return;
    const network = netkinds.networkFor(rinfo.address, this.nets);
    this.found.set(key, { motd: m.motd, address: rinfo.address, port: m.port, network: network ? { kind: network.kind, label: network.label } : null, own, seen: Date.now() });
    if (own) this.say(m.motd, m.port, rinfo.address);
    if (isNew) this.onChange(this.list());
  }

  // a world of this computer: said again on each virtual network that carries it
  // (not on the one the game said it on)
  say(motd, port, heardOn = '') {
    if (!this.repeat()) return;
    for (const n of this.nets) {
      if (!netkinds.isShared(n.kind) || n.kind === 'tailscale' || n.address === heardOn) continue;
      let s = this.senders.get(n.address);
      if (!s) {
        s = this.dgram.createSocket({ type: 'udp4', reuseAddr: true });
        s.on('error', () => {
          this.senders.delete(n.address);
          try {
            s.close();
          } catch {
            /* closed */
          }
        });
        this.senders.set(n.address, s);
        s.bind(0, n.address, () => {
          try {
            s.setMulticastInterface(n.address);
            s.setMulticastTTL(4);
          } catch {
            /* the network said no */
          }
        });
      }
      try {
        s.send(message(motd, port), PORT, GROUP);
      } catch {
        /* not ready yet: the game says it again in 1.5 s */
      }
    }
  }

  tidy() {
    const now = Date.now();
    let changed = false;
    for (const [k, w] of this.found) {
      if (now - w.seen > GONE_MS) {
        this.found.delete(k);
        changed = true;
      }
    }
    for (const [port, o] of this.origins) if (now - o.seen > GONE_MS) this.origins.delete(port);
    if (changed) this.onChange(this.list());
  }

  // [{ motd, address, port, network, own }]: the worlds of others first
  list() {
    return [...this.found.values()].map(({ seen, ...w }) => w).sort((a, b) => Number(a.own) - Number(b.own) || a.motd.localeCompare(b.motd));
  }

  // where friends reach a world of this computer, network by network
  reachAt(port) {
    return this.networks().map((n) => ({ kind: n.kind, label: n.label, address: `${n.address}:${port}`, repeated: netkinds.isShared(n.kind) && n.kind !== 'tailscale' && this.repeat() }));
  }
}

module.exports = { LanWorlds, parse, message, GROUP, PORT };
