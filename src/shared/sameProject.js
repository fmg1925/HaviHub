// The same project on CurseForge and on Modrinth: a search of both shows it
// once (platforms/unified.js mergeResults, within one page of results), and
// so does a list that grows a page at a time (appendPage, across pages).

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\((fabric|forge|neoforge|quilt)[^)]*\)|\[(fabric|forge|neoforge|quilt)[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function words(s) {
  return new Set(
    String(s || '')
      .toLowerCase()
      .split(/[^a-z0-9áéíóúñ]+/)
      .filter((w) => w.length > 3),
  );
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

function isSameProject(a, b) {
  if (norm(a.title) !== norm(b.title)) return false;
  if (a.slug && b.slug && norm(a.slug) === norm(b.slug)) return true;
  if (a.author && b.author && norm(a.author) === norm(b.author)) return true;
  return jaccard(words(a.description), words(b.description)) >= 0.25;
}

// The next page of a list that shows both services. A project already in the
// list comes once: the same entry (by service and id), or the same project
// from the other service, which becomes the one in the list's alsoOn. Without
// this a project matched on different pages showed twice, and after
// installing one copy (with "Hide already downloaded" on) the other one kept
// coming back to the top of the list.
function appendPage(prev, hits) {
  const list = prev.slice();
  const seen = new Set();
  for (const p of list) {
    seen.add(`${p.source}:${p.id}`);
    if (p.alsoOn) seen.add(`${p.alsoOn.source}:${p.alsoOn.id}`);
  }
  const key = (x) => `${x.source}:${x.id}`;
  const counterpart = (h) => ({ source: h.source, id: h.id, slug: h.slug, url: h.url, updated: h.updated });
  for (const h of hits) {
    if (seen.has(key(h))) continue;
    // already listed as the other copy of this one: the listed entry learns about it
    if (h.alsoOn && seen.has(key(h.alsoOn))) {
      const i = list.findIndex((p) => key(p) === key(h.alsoOn) && !p.alsoOn);
      if (i !== -1) list[i] = { ...list[i], alsoOn: counterpart(h) };
      seen.add(key(h));
      continue;
    }
    const i = h.alsoOn ? -1 : list.findIndex((p) => !p.alsoOn && p.source !== h.source && isSameProject(p, h));
    if (i !== -1) {
      const p = list[i];
      list[i] = { ...p, env: p.env || h.env || '', downloads: Math.max(p.downloads || 0, h.downloads || 0), alsoOn: counterpart(h) };
    } else list.push(h);
    seen.add(`${h.source}:${h.id}`);
    if (h.alsoOn) seen.add(`${h.alsoOn.source}:${h.alsoOn.id}`);
  }
  return list;
}

module.exports = { norm, words, jaccard, isSameProject, appendPage };
