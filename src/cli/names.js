// Profiles by what the person types. The list may offer what only looks like
// it; a command acts only on a whole name (or a folder's), so a mistake never
// opens or changes another profile.
const { clean } = require('./text');

// (each name is compared with all the others at every key: worked out once)
const known = new Map();
function plain(s) {
  let p = known.get(s);
  if (p === undefined) {
    p = clean(s)
      .normalize('NFD')
      .replace(/\p{Mn}/gu, '')
      .toLowerCase()
      .trim();
    if (known.size > 5000) known.clear();
    known.set(s, p);
  }
  return p;
}

// for the list: the one called so, those that start with it, then those that
// have it; the last played first
function rank(instances, typed) {
  const q = plain(typed);
  const place = (i) => {
    const names = [plain(i.name), plain(i.id)];
    if (q && names[0] === q) return 0;
    return names.some((n) => n.startsWith(q)) ? 1 : names.some((n) => n.includes(q)) ? 2 : 3;
  };
  return instances
    .map((i) => [place(i), i])
    .filter(([at]) => at < 3)
    .sort(([a, x], [b, y]) => a - b || (y.lastPlayed || 0) - (x.lastPlayed || 0) || plain(x.name).localeCompare(plain(y.name)))
    .map(([, i]) => i);
}

// how many letters are wrong, missing, left over or swapped with the next one
function distance(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let n = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, rows[i - 2][j - 2] + 1);
      rows[i].push(n);
    }
  }
  return rows[a.length][b.length];
}

// { found } one profile; { same } several with that name; { near } none, and
// the ones like it. "name/" is a folder: the only way to tell apart two
// profiles with one name when that is also the folder of one of them
function resolve(instances, typed) {
  const text = String(typed || '').trim();
  const q = plain(text);
  const byFolder = text.endsWith('/');
  const folder = byFolder ? text.slice(0, -1) : text;
  const ways = [(i) => clean(i.name) === text, (i) => plain(i.name) === q, (i) => i.id === folder, (i) => plain(i.id) === plain(folder)];
  for (const way of byFolder ? ways.slice(2) : ways) {
    const hits = instances.filter(way);
    if (hits.length === 1) return { found: hits[0] };
    if (hits.length) return { same: hits };
  }
  if (!q || byFolder) return { near: [] };
  const like = rank(instances, text);
  const slips = q.length < 4 ? [] : instances.filter((i) => !like.includes(i) && distance(plain(i.name), q) <= 2);
  return { near: [...like, ...slips].slice(0, 5) };
}

module.exports = { rank, resolve, plain };
