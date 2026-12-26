// For the end-to-end tests: waits until the page is at rest instead of a fixed
// time. At rest: for `quiet` ms nothing in it changed, no animation with an end
// is running, nothing says it is loading and its pictures are there. `max` is
// the most it waits: a page that never rests goes on after it, as with a fixed
// wait. (What the main process does on its own can't be seen from the page:
// for that, wait for the result itself, `until`.)
export async function settled(page, max = 1500, quiet = 250) {
  const ms = await page.evaluate(
    ([max, quiet]) =>
      new Promise((done) => {
        const start = performance.now();
        let last = start;
        const watch = new MutationObserver(() => (last = performance.now()));
        watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        // (one of several seconds is an ornament, as the Christmas sleigh)
        const ends = (a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime < 2500;
        const busy = () =>
          [...document.querySelectorAll('.spinner, [aria-busy="true"]')].some((e) => e.getClientRects().length) || document.getAnimations().some(ends) || [...document.images].some((i) => !i.complete && i.loading !== 'lazy');
        const look = () => {
          const now = performance.now();
          if (busy()) last = now;
          if (now - last < quiet && now - start < max) return setTimeout(look, 25);
          watch.disconnect();
          done(Math.round(now - start));
        };
        look();
      }),
    [max, quiet],
  );
  if (process.env.HAVIHUB_E2E_WAITS) console.log(`settled ${ms} of ${max}`);
  return ms;
}

// Until `ok` is true (its value), or `max` ms: false
export async function until(ok, max = 5000) {
  for (const end = Date.now() + max; ; ) {
    const v = await ok();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
}
