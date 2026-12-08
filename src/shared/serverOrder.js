// The Servers page's list: the directory's servers (in the order the
// directory sorted them) and the well-known servers, which are not in it.
// With "Relevancia" the well-known ones go first; sorted by players, each
// goes where its players (measured from this computer) put it, and one not
// measured yet waits at the end.
const PLAYER_SORTS = ['plays', 'online'];

const playersOf = (s, pings) => {
  const p = pings && pings[s.address];
  if (p && !p.error && typeof p.online === 'number') return p.online;
  return typeof s.online === 'number' ? s.online : null;
};

function orderServers(list, known, sort, pings) {
  if (!list) return null;
  if (!PLAYER_SORTS.includes(sort)) return [...known, ...list];
  const out = [...list];
  const waiting = [];
  const measured = known.map((k) => ({ k, n: playersOf(k, pings) })).filter((x) => (x.n === null ? (waiting.push(x.k), false) : true));
  measured.sort((a, b) => b.n - a.n);
  for (const { k, n } of measured) {
    const at = out.findIndex((s) => !s.known && (playersOf(s, pings) ?? -1) < n);
    // past the last one with more players (a known one with as many stays after it)
    if (at < 0) out.push(k);
    else out.splice(at, 0, k);
  }
  return [...out, ...waiting];
}

module.exports = { orderServers, PLAYER_SORTS };
