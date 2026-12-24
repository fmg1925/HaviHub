// Framing a picture as a square (src/renderer/lib/crop.js)
const test = require('node:test');
const assert = require('node:assert/strict');

test('a picture moved to a side covers the square at every zoom', async () => {
  const { baseScale, clampOffset } = await import('../src/renderer/lib/crop.js');
  const view = 320;
  for (const [w, h] of [[640, 640], [1920, 1080], [300, 900]]) {
    for (const zoom of [4, 2.5, 1.2, 1]) {
      const off = clampOffset({ x: 5000, y: -5000 }, { w, h, view, zoom, mode: 'cover' });
      const s = baseScale({ w, h, view, mode: 'cover' }) * zoom;
      assert.ok((w * s) / 2 - Math.abs(off.x) >= view / 2 - 1e-6, `${w}x${h} at ${zoom}: a side is empty`);
      assert.ok((h * s) / 2 - Math.abs(off.y) >= view / 2 - 1e-6, `${w}x${h} at ${zoom}: a side is empty`);
    }
  }
  // back to the start: exactly in the middle, so the file is kept as it is
  assert.deepEqual(clampOffset({ x: 100, y: -100 }, { w: 640, h: 640, view, zoom: 1, mode: 'cover' }), { x: 0, y: 0 });
  // one that only has to fit goes anywhere
  assert.deepEqual(clampOffset({ x: 100, y: -100 }, { w: 640, h: 640, view, zoom: 1, mode: 'contain' }), { x: 100, y: -100 });
});
