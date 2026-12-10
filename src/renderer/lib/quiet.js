// "Quiet" means Havi Hub should stand still: its window is hidden, or it is not
// the window in use (at once while a game runs, after half a minute otherwise).
// Decorations (snow, fireworks, the 3D sky and skin, looping CSS animations)
// stop then, so the game and other programs get that processor and graphics
// time; they carry on the moment you come back.
let quiet = false;

export function isQuiet() {
  return quiet || document.hidden;
}

export function setQuiet(value) {
  quiet = Boolean(value);
  document.documentElement.toggleAttribute('data-quiet', quiet);
  window.dispatchEvent(new Event('havihub:quiet'));
}

// Screens of 120, 144 or 165 Hz would run every loop two or three times as
// often as needed: about 60 a second is all the decorations and the 3D view
// draw (a frame closer than this to the last one waits for the next)
export const MIN_FRAME_MS = 12.5;
const lastRun = new WeakMap();

// requestAnimationFrame that only idles (twice a second) while quiet, and
// never runs `fn` faster than about 60 times a second
export function requestFrame(fn) {
  const handle = { raf: 0, timer: 0 };
  const run = (ts) => {
    const last = lastRun.get(fn);
    if (last !== undefined && ts - last < MIN_FRAME_MS && ts >= last) {
      handle.raf = requestAnimationFrame(run);
      return;
    }
    lastRun.set(fn, ts);
    fn(ts);
  };
  if (isQuiet()) handle.timer = setTimeout(() => (handle.raf = requestAnimationFrame(run)), 500);
  else handle.raf = requestAnimationFrame(run);
  return handle;
}

// the same limit for a 3D view (skinview3d draws on every screen refresh)
export function capFrameRate(viewer) {
  const draw = viewer.draw.bind(viewer);
  let last = -Infinity;
  viewer.draw = function cappedDraw() {
    const now = performance.now();
    if (now - last < MIN_FRAME_MS && now >= last) {
      this.animationID = requestAnimationFrame(() => this.draw());
      return;
    }
    last = now;
    draw();
  };
}

export function cancelFrame(handle) {
  if (!handle) return;
  clearTimeout(handle.timer);
  cancelAnimationFrame(handle.raf);
}
