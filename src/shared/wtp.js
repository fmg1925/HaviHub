// "¿Qué quiero jugar?": three plain questions (what you like to do, how
// strong your computer is, alone or with friends) turned into modpack
// searches on Modrinth and CurseForge, and the results put in order for
// those answers. Pure: dialogs/WhatToPlayDialog.jsx asks and shows.
//   INTERESTS: [{ id, cat, hints }]  cat: Modrinth's category (CurseForge's is
//              found from it by the search, platforms/unified.js); hints: how
//              either site names it in a result's categories
//   pcFromMemory(mb) -> 'low' | 'mid' | 'high'
//   searchesFor(answers) -> [{ type: 'modpack', categories, sort, limit }]
//   rank(hits, answers) -> hits in order, each with .why: [interest ids and 'light' / 'friends']

const INTERESTS = [
  { id: 'adventure', cat: 'adventure', hints: ['adventure', 'exploration', 'rpg'] },
  { id: 'tech', cat: 'technology', hints: ['tech'] },
  { id: 'magic', cat: 'magic', hints: ['magic'] },
  { id: 'hard', cat: 'challenging', hints: ['challenging', 'hardcore'] },
  { id: 'quests', cat: 'quests', hints: ['quest'] },
  { id: 'everything', cat: 'kitchen-sink', hints: ['kitchen sink', 'kitchen-sink'] },
  { id: 'vanilla', cat: 'optimization', hints: ['optimization', 'performance', 'vanilla', 'lightweight', 'small / light'] },
];
const LIGHT = ['lightweight', 'small / light', 'optimization', 'performance', 'vanilla'];
const HEAVY = ['kitchen sink', 'kitchen-sink', 'extra large'];
const FRIENDS = ['multiplayer'];

const byId = (id) => INTERESTS.find((i) => i.id === id);
const catsOf = (h) => (h.categories || []).map((c) => String(c).toLowerCase());
const has = (cats, hints) => cats.some((c) => hints.some((x) => c.includes(x)));

function pcFromMemory(mb) {
  const n = Number(mb) || 0;
  if (n && n < 8 * 1024) return 'low';
  if (n && n < 15 * 1024) return 'mid';
  return 'high';
}

// one search per interest (at most three), the most used first
function searchesFor(answers = {}) {
  const ids = (answers.interests || []).filter(byId).slice(0, 3);
  const list = ids.length ? ids : ['vanilla'];
  const out = list.map((id) => ({ type: 'modpack', categories: [byId(id).cat], sort: 'downloads', limit: 12 }));
  // a modest computer: light packs too, whatever was chosen
  if (answers.pc === 'low' && !list.includes('vanilla')) out.push({ type: 'modpack', categories: ['lightweight'], sort: 'downloads', limit: 8 });
  return out;
}

function rank(hits, answers = {}) {
  const ids = (answers.interests || []).filter(byId);
  const seen = new Set();
  const scored = [];
  for (const h of hits || []) {
    if (!h || !h.id) continue;
    const key = `${h.source}:${h.id}`;
    const other = h.alsoOn ? `${h.alsoOn.source}:${h.alsoOn.id}` : '';
    const title = String(h.title || '').toLowerCase();
    if (seen.has(key) || (other && seen.has(other)) || seen.has(`t:${title}`)) continue;
    seen.add(key);
    if (other) seen.add(other);
    seen.add(`t:${title}`);
    const cats = catsOf(h);
    const why = ids.filter((id) => has(cats, byId(id).hints));
    let score = why.length * 30 + Math.log10((Number(h.downloads) || 0) + 1) * 4;
    const light = has(cats, LIGHT);
    const heavy = has(cats, HEAVY);
    if (answers.pc === 'low') score += light ? 25 : heavy ? -45 : 0;
    if (answers.pc === 'mid') score += heavy ? -10 : 0;
    if (answers.pc === 'high') score += heavy ? 6 : 0;
    const friends = answers.friends && has(cats, FRIENDS);
    if (friends) score += 15;
    if (light && answers.pc === 'low') why.push('light');
    if (friends) why.push('friends');
    // nothing it was asked for: only as a last resort
    if (!why.length && ids.length) score -= 40;
    scored.push({ ...h, why, score });
  }
  return scored.sort((a, b) => b.score - a.score);
}

module.exports = { INTERESTS, pcFromMemory, searchesFor, rank };
