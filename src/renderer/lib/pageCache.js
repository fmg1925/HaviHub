// What a page last loaded, kept for this session so coming back to it shows
// it at once instead of a spinner. Older than `fresh` it is shown all the
// same and loaded again behind it.
const MAX = 60;
const store = new Map();

export const FRESH_MS = 5 * 60 * 1000;

export function cacheGet(key) {
  const hit = store.get(key);
  if (!hit) return null;
  // most recently used last, so the oldest go first
  store.delete(key);
  store.set(key, hit);
  return { value: hit.value, fresh: Date.now() - hit.at < FRESH_MS };
}

export function cachePut(key, value) {
  store.delete(key);
  store.set(key, { value, at: Date.now() });
  while (store.size > MAX) store.delete(store.keys().next().value);
}

export function cacheClear() {
  store.clear();
}
