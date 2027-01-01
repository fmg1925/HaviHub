// Pictures from the web that did not load (gone, blocked, not a picture):
// remembered for the session so every place that shows them can use its
// stand-in instead of an empty box or a broken-image mark.
import { useEffect, useState } from 'react';

const bad = new Set();
const good = new Set();
const listeners = new Set();

export function markBad(url) {
  if (!url || bad.has(url)) return;
  bad.add(url);
  for (const l of listeners) l();
}

// without internet every picture fails: they are asked for again once it is back
if (typeof window !== 'undefined')
  window.addEventListener('online', () => {
    if (!bad.size) return;
    bad.clear();
    for (const l of listeners) l();
  });

export function isBad(url) {
  return !!url && bad.has(url);
}

// load it once in the background to learn whether it works (the browser
// keeps it, so showing it afterwards costs nothing more)
export function probe(url) {
  if (!url || bad.has(url) || good.has(url) || typeof Image === 'undefined') return;
  good.add(url);
  const im = new Image();
  im.decoding = 'async';
  im.onerror = () => {
    good.delete(url);
    markBad(url);
  };
  im.src = url;
}

// re-renders the caller when a picture turns out broken
export function useBrokenImages() {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((v) => v + 1);
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  return bad;
}

// <img> that shows `fallback` (or nothing) when the picture is missing or broken
export function SafeImg({ src, fallback = null, ...rest }) {
  useBrokenImages();
  if (!src || bad.has(src)) return fallback;
  return <img src={src} alt="" draggable={false} {...rest} onError={() => markBad(src)} />;
}
