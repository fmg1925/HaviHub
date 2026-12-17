// What each content list showed last, so going back to a subsection (or to the
// profile) shows it at once and only refreshes quietly, without a spinner or
// texts that blink. Kept in memory for this session only.
const memo = new Map();
const MAX = 60;

// one profile's lists: a new game version or loader means other updates, so it is part of the key
export function memoKey(instance, ...rest) {
  return [instance.id, instance.mcVersion || '', (instance.loader && instance.loader.id) || '', ...rest].join('|');
}

export function recall(key) {
  return memo.get(key) || null;
}

export function remember(key, patch) {
  const prev = memo.get(key);
  memo.delete(key); // newest last, so the oldest go first
  memo.set(key, { ...(prev || {}), ...patch });
  while (memo.size > MAX) memo.delete(memo.keys().next().value);
}
