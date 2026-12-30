// A server's address as a person writes or pastes it, when adding one to a
// profile (pages/Servers.jsx)

// without what isn't part of it: "ip: ", a link's https:// and its path
function cleanServerAddress(text) {
  return String(text || '')
    .trim()
    .replace(/^(ip|direcci[oó]n|address|servidor|server)\s*:\s*(?!\d+$)/i, '')
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/:$/, (m, at, all) => (all.indexOf(':') === at ? '' : m))
    .trim();
}

// Whether the game could take it: a name or an address, and a port that
// exists. (An IPv6 with no brackets has several colons and no port.)
function isServerAddress(address) {
  const a = String(address || '');
  if (!a || /\s/.test(a)) return false;
  const m = /^\[[^[\]]+\](?::(.*))?$/.exec(a) || /^[^:[\]]+(?::([^:]*))?$/.exec(a);
  if (!m) return /^[0-9a-f:.]+(%\w+)?$/i.test(a) && (a.includes('::') || a.split(':').length === 8);
  return m[1] === undefined || (/^\d{1,5}$/.test(m[1]) && Number(m[1]) > 0 && Number(m[1]) < 65536);
}

module.exports = { cleanServerAddress, isServerAddress };
