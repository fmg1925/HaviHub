// Framing a picture in a square (dialogs/ImageDialog.jsx)

// The scale at which a picture covers the square ("cover") or fits in it ("contain")
export function baseScale({ w, h, view, mode }) {
  return mode === 'cover' ? Math.max(view / w, view / h) : Math.min(view / w, view / h);
}

// Keeps the picture covering the square: how far from the middle it can be
// moved ({ x, y }, in the square's pixels) with this zoom. One that only has
// to fit in it goes anywhere.
export function clampOffset(off, { w, h, view, zoom, mode }) {
  if (mode !== 'cover') return off;
  const s = baseScale({ w, h, view, mode }) * zoom;
  // (|| 0: never -0, the middle is exactly 0)
  const keep = (v, size) => {
    const max = Math.max(0, (size * s - view) / 2);
    return Math.max(-max, Math.min(max, v)) || 0;
  };
  return { x: keep(off.x, w), y: keep(off.y, h) };
}
