// How long a notice stays: errors longer, and one with a button long enough
// to read it and reach it.
export const ACTION_MS = 10000;
export function toastMs({ duration, type, action } = {}) {
  const ms = duration || (type === 'error' ? 8000 : 4500);
  return action ? Math.max(ms, ACTION_MS) : ms;
}

// The clocks of the notices on screen; `hold` stops one while it is being
// read (the mouse or the keyboard is on it) and `release` gives it back at
// least two seconds.
export function toastClocks(dismiss, { set = setTimeout, clear = clearTimeout, now = Date.now } = {}) {
  const all = new Map(); // id -> { timer, end, left }
  const run = (id, ms) => all.set(id, { timer: set(() => (all.delete(id), dismiss(id)), ms), end: now() + ms, left: ms });
  return {
    start: run,
    hold(id) {
      const c = all.get(id);
      if (!c || !c.timer) return;
      clear(c.timer);
      all.set(id, { timer: null, end: 0, left: Math.max(2000, c.end - now()) });
    },
    release(id) {
      const c = all.get(id);
      if (c && !c.timer) run(id, c.left);
    },
    drop(id) {
      const c = all.get(id);
      if (c && c.timer) clear(c.timer);
      all.delete(id);
    },
  };
}
