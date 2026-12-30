// The pages of a search as they come (pages/browseShared.jsx useProjectSearch)
import { appendPage } from '../../shared/sameProject.js';

// A missing or wrong CurseForge key is not a service that fails: it has its own notice
export const KEY_CODES = ['CF_NO_KEY', 'CF_BAD_KEY'];

export const NO_SEARCH = { results: null, total: 0, offset: { modrinth: 0, curseforge: 0 }, hasMore: false, errors: {}, failed: false };

// What is on screen after an answer (r, or null when there was none) to the
// first page or to one `more`. A later page that didn't come takes nothing
// away: what was found stays, and `failed` offers to try that page again. It
// isn't hasMore: the lists ask for more by themselves while their end is in
// sight, and a service that is down would be asked without pause.
export function nextSearch(state, r, more) {
  if (!r) return more ? { ...state, hasMore: false, failed: true } : { ...NO_SEARCH, results: [], failed: true };
  const errors = r.errors || {};
  const page = { offset: r.nextOffset, hasMore: r.hasMore, errors, failed: false };
  if (!more) return { ...page, results: r.hits, total: r.total || 0 };
  return {
    ...page,
    // a project already shown comes once, also when it comes from the other service
    results: state.results ? appendPage(state.results, r.hits) : r.hits,
    // (a service that failed counts 0)
    total: Math.max(state.total, r.total || 0),
    // while the other one has more, the one that failed is asked again with the next page
    failed: !r.hasMore && Object.values(errors).some((e) => e && !KEY_CODES.includes(e.code)),
  };
}

// Nothing on screen because nobody answered (source: who was asked, 'both' or
// one of them), which is not a search that finds nothing. One with a missing
// key doesn't answer either, but on its own it has its notice.
export function searchDown({ results, errors, failed }, source) {
  if (!results || results.length) return false;
  const asked = (source === 'both' ? ['modrinth', 'curseforge'] : [source]).map((s) => errors[s]);
  return failed || (asked.every(Boolean) && asked.some((e) => !KEY_CODES.includes(e.code)));
}
