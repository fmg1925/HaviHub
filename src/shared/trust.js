// How much a project can be trusted, from what Modrinth and CurseForge say of
// it: how many people use it, whether it is kept up to date, how long it has
// been around and (on its page) whether its code is open. Both sites review
// every project before listing it; this only says how proven it is, never
// that it is unsafe. A small mark beside the project shows it (TrustMark.jsx).
//   trustOf(p, now) -> { level: 1..3, score: 0..100, reasons: [{ id, good }] }
// (the page words each reason: components/TrustMark.jsx)

const DAY = 24 * 3600 * 1000;

function clamp01(x) {
  return Math.max(0, Math.min(1, x));
}

function timeOf(v) {
  if (!v) return 0;
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

function trustOf(p, now = Date.now()) {
  if (!p) return null;
  const downloads = Math.max(0, Number(p.downloads) || 0);
  const follows = Math.max(0, Number(p.follows) || 0);
  const updated = timeOf(p.updated);
  const created = timeOf(p.created);
  const reasons = [];
  let score = 0;

  // people who use it: 100 downloads count for nothing, 10 million for all
  score += clamp01((Math.log10(downloads + 1) - 2) / 5) * 45;
  if (downloads >= 1e6) reasons.push({ id: 'millions', good: true });
  else if (downloads >= 1e4) reasons.push({ id: 'many', good: true });
  else reasons.push({ id: 'few', good: false });

  // people who follow (or liked) it
  score += clamp01(Math.log10(follows + 1) / 4) * 15;

  // kept up to date
  if (updated) {
    const age = now - updated;
    score += age < 90 * DAY ? 20 : age < 365 * DAY ? 14 : age < 730 * DAY ? 8 : 2;
    if (age < 365 * DAY) reasons.push({ id: 'updated', good: true });
    else reasons.push({ id: 'stale', good: false });
  }

  // around long enough to be known
  if (created) {
    const age = now - created;
    score += age > 365 * DAY ? 10 : age > 90 * DAY ? 6 : 2;
    if (age < 30 * DAY) reasons.push({ id: 'new', good: false });
  } else score += 5;

  // open code (known only on its page: a reason, not points, so the mark is
  // the same in the list and on the page)
  if (p.links && p.links.source) reasons.push({ id: 'open', good: true });

  score = Math.round(Math.min(100, score));
  const level = score >= 65 ? 3 : score >= 40 ? 2 : 1;
  return { level, score, reasons };
}

module.exports = { trustOf };
