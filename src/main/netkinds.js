// The networks this computer is on, by kind: the home or LAN party network,
// and the virtual ones people use to play together as if they were in the
// same house (Radmin VPN, Hamachi, ZeroTier, Tailscale). Each is known by
// its adapter's name and, failing that, by the addresses it hands out.
// Used to say where a game opened to LAN can be reached, and to hear and
// repeat Minecraft's own LAN announcements on each of them (lanworlds.js).
const os = require('node:os');

// name: how the adapter is called on Windows, Linux or macOS; net: the
// addresses that network gives its members
const KINDS = [
  { id: 'radmin', label: 'Radmin VPN', name: /radmin/i, net: [[26, 0, 0, 0, 8]] },
  { id: 'hamachi', label: 'Hamachi', name: /hamachi|^ham\d+$/i, net: [[25, 0, 0, 0, 8]] },
  { id: 'zerotier', label: 'ZeroTier', name: /zerotier|^zt[a-z0-9]{6,}$/i, net: [] },
  { id: 'tailscale', label: 'Tailscale', name: /tailscale|^utun.*tailscale/i, net: [[100, 64, 0, 0, 10]] },
];

function toInt(a) {
  return a.reduce((n, b) => (n << 8) + b, 0) >>> 0;
}
function inNet(ip, [a, b, c, d, bits]) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toInt(parts) & mask) === (toInt([a, b, c, d]) & mask);
}

// a private address of a home or LAN network
function isPrivate(ip) {
  return [[10, 0, 0, 0, 8], [172, 16, 0, 0, 12], [192, 168, 0, 0, 16]].some((n) => inNet(ip, n));
}

// adapters of this computer's own virtual machines and containers: no friend is there
const MACHINES = /^(docker|veth|br-|virbr|vboxnet|vmnet|lxc|lxd|cni|flannel|podman)|virtualbox|vmware|hyper-v|\(wsl|default switch/i;

// A VPN to go out to the internet (NordVPN, Proton, WARP…) or of one's own
// (WireGuard, OpenVPN): seldom has a friend on it, so it isn't called the
// home network and goes last. By its adapter's name, or a private address
// with nobody else on its network (/32).
const VPN = { id: 'vpn', label: 'VPN', name: /^(tun|tap|wg)[-_\d]|vpn|proton|nordlynx|mullvad|warp|wireguard|surfshark|windscribe/i };

// which kind an adapter is: radmin, hamachi, zerotier, tailscale, lan, vpn, or '' (not one to play on)
function kindOf(name, address, netmask = '') {
  for (const k of KINDS) if (k.name.test(String(name || ''))) return k.id;
  // Tailscale and Hamachi name their adapters in ways that change; their addresses don't
  for (const k of KINDS) if (k.net.some((n) => inNet(address, n))) return k.id;
  if (MACHINES.test(String(name || ''))) return '';
  if (VPN.name.test(String(name || '')) || (netmask === '255.255.255.255' && isPrivate(address))) return VPN.id;
  // any other: the network this computer is on (a home one, or an address of its own)
  return /^\d+\.\d+\.\d+\.\d+$/.test(String(address)) && !/^(127|169\.254|0)\./.test(String(address)) ? 'lan' : '';
}

const labelOf = (kind) => ([...KINDS, VPN].find((k) => k.id === kind) || {}).label || '';
// one of those people use to play together
const isShared = (kind) => KINDS.some((k) => k.id === kind);

// [{ kind, label, name, address, netmask }]: the IPv4 address of each network to play
// on, the virtual ones first (that's where friends far away are), the other VPNs last
function networks(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      const v4 = a && (a.family === 'IPv4' || a.family === 4);
      if (!v4 || a.internal || /^169\.254\./.test(a.address)) continue;
      const kind = kindOf(name, a.address, a.netmask);
      if (!kind) continue;
      out.push({ kind, label: labelOf(kind), name, address: a.address, netmask: a.netmask || '' });
    }
  }
  const order = (n) => (isShared(n.kind) ? 0 : n.kind === 'lan' ? 1 : 2);
  return out.sort((x, y) => order(x) - order(y));
}

// 255.255.252.0 → 22 (not known: 24, a home network's)
function maskBits(netmask) {
  if (!/^\d+(\.\d+){3}$/.test(String(netmask || ''))) return 24;
  return netmask.split('.').reduce((n, b) => n + (Number(b).toString(2).match(/1/g) || []).length, 0);
}

// which of this computer's networks an address that announced something belongs to
function networkFor(address, nets = networks()) {
  const same = nets.find((n) => n.address === address);
  if (same) return same;
  // the same network by its mask, the whole virtual network for the others
  for (const n of nets) {
    const k = KINDS.find((x) => x.id === n.kind);
    if (k && k.net.some((net) => inNet(address, net) && inNet(n.address, net))) return n;
    if (inNet(address, [...n.address.split('.').map(Number), maskBits(n.netmask)])) return n;
  }
  const kind = kindOf('', address);
  return kind ? { kind, label: labelOf(kind), name: '', address: '' } : null;
}

// the network of a friend's world joined at this address, or null (a server
// of the internet)
function networkOfFriend(host, nets = networks()) {
  const n = /^\d+(\.\d+){3}$/.test(String(host)) ? networkFor(host, nets) : null;
  return n && (isPrivate(host) || (isShared(n.kind) && n.address)) ? { kind: n.kind, label: n.label } : null;
}

module.exports = { networks, networkFor, networkOfFriend, kindOf, labelOf, isShared, inNet, isPrivate, KINDS };
