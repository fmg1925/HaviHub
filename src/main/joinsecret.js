// What Discord carries to a friend who clicks "Unirse" (its "join secret",
// 128 characters at most): the game's version and loader, and where the
// game is, a world opened to LAN (its port and this computer's addresses,
// the virtual networks first) or a server.
//   hh1|1.21.1|fabric|51234|26.12.34.56,25.1.2.3,192.168.1.20
//   hh1|1.21.1|vanilla|s|play.example.net:25565
const MAX = 128;
const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)*$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const VERSION = /^[A-Za-z0-9._+-]{1,32}$/;
const LOADER = /^[a-z-]{1,20}$/;

// a server on this same computer: no friend reaches it by that name
const isHere = (host) => /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/i.test(String(host || ''));

const portOk = (p) => Number.isInteger(p) && p > 0 && p < 65536;

function encode({ mc, loader, port, addresses, server }) {
  const head = ['hh1', VERSION.test(String(mc)) ? mc : '', LOADER.test(String(loader)) ? loader : 'vanilla'];
  if (server) {
    const s = `hh1|${head[1]}|${head[2]}|s|${server.host}:${server.port}`;
    return HOST.test(server.host) && portOk(server.port) && s.length <= MAX ? s : '';
  }
  if (!portOk(port)) return '';
  const out = [...head, String(port)].join('|') + '|';
  const kept = [];
  for (const a of addresses || []) {
    if (!IPV4.test(a)) continue;
    if (out.length + kept.join(',').length + a.length + 1 > MAX) break;
    kept.push(a);
  }
  return kept.length ? out + kept.join(',') : '';
}

// null when it isn't one of these
function decode(secret) {
  const parts = String(secret || '').slice(0, MAX).split('|');
  if (parts.length !== 5 || parts[0] !== 'hh1') return null;
  const [, mc, loader, kind, rest] = parts;
  if ((mc && !VERSION.test(mc)) || !LOADER.test(loader)) return null;
  if (kind === 's') {
    const m = /^(.+):(\d{1,5})$/.exec(rest);
    if (!m || !HOST.test(m[1]) || !portOk(Number(m[2]))) return null;
    return { mc, loader, server: { host: m[1], port: Number(m[2]) } };
  }
  const port = Number(kind);
  const addresses = rest.split(',').filter((a) => IPV4.test(a));
  if (!portOk(port) || !addresses.length) return null;
  return { mc, loader, port, addresses };
}

module.exports = { encode, decode, isHere };
