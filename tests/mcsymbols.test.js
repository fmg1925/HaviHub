// The profile icons' symbols (renderer/lib/mc-symbols.js): what the icon
// editor offers, every one of them a texture of the player's own game
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// the page's module, on its own (it imports nothing)
const load = () => import(`data:text/javascript;base64,${fs.readFileSync(path.join(__dirname, '../src/renderer/lib/mc-symbols.js')).toString('base64')}`);

test('symbols: each one once, with both names, and textures the game can be asked for', async () => {
  const { MC_SYMBOLS, LEGACY, symbolTextures } = await load();
  const ids = MC_SYMBOLS.map((s) => s.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'repeated');
  assert.deepEqual(MC_SYMBOLS.filter((s) => !s.es || !s.en).map((s) => s.id), []);
  assert.deepEqual([...new Set(MC_SYMBOLS.map((s) => s.group))].sort(), ['blocks', 'items', 'mobs', 'objects']);
  // icons saved before keep a symbol to be drawn with
  assert.deepEqual(Object.values(LEGACY).filter((id) => !ids.includes(`mc-${id}`)), []);
  const names = symbolTextures();
  assert.deepEqual(names.filter((n) => !/^[a-z0-9_]+(\/[a-z0-9_]+){1,3}$/.test(n)), []);
  assert.ok(names.length <= 1200, `mcassets.js gives 1200 at most in one go: ${names.length}`);
});
