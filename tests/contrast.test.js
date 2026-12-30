// The themes' texts can be read: WCAG asks for 4.5 to 1 between a text and
// what is behind it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PRESETS } = require('../src/shared/themes');

function light(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const COLORED = ['success', 'warning', 'danger', 'logTime', 'logWarn', 'logError'];

test('the two themes made here for CurseForge can be read', () => {
  const low = [];
  const need = (theme, text, behind) => {
    const c = PRESETS[theme].colors;
    const n = contrast(c[text], c[behind]);
    if (n < 4.5) low.push(`${theme}: ${text} on ${behind} ${n.toFixed(2)}`);
  };
  for (const theme of ['forge', 'light']) {
    for (const behind of ['bg', 'surface', 'surface2']) for (const text of ['text', 'text2', 'textMuted']) need(theme, text, behind);
    for (const behind of ['bg', 'surface']) for (const text of COLORED) need(theme, text, behind);
    need(theme, 'info', 'surface');
  }
  assert.deepEqual(low, []);
});

// The rest copy a site's colours or are a matter of taste: these are the ones
// below 4.5 today, and no more
test('no other theme gets harder to read', () => {
  const low = [];
  for (const [theme, { colors: c }] of Object.entries(PRESETS)) {
    if (theme === 'forge' || theme === 'light') continue;
    for (const text of ['text', 'text2', 'textMuted', ...COLORED, 'info']) {
      const n = contrast(c[text], c.surface);
      if (n < 4.5) low.push(`${theme}: ${text}`);
    }
  }
  assert.deepEqual(low.sort(), ['emerald: danger', 'emerald: logError', 'modrinth: danger', 'modrinth: logError', 'modrinthLight: logWarn', 'modrinthLight: success', 'modrinthLight: warning']);
});

// Buttons (large text on the accent) and what the accent writes on the page: 3 to 1
test('buttons and chosen tabs can be read in every theme', () => {
  const low = [];
  for (const [theme, { colors: c }] of Object.entries(PRESETS)) {
    for (const [a, b] of [['accentText', 'accent'], ['accent', 'bg'], ['accent', 'surface']]) {
      const n = contrast(c[a], c[b]);
      if (n < 3) low.push(`${theme}: ${a} on ${b} ${n.toFixed(2)}`);
    }
  }
  assert.deepEqual(low, []);
});
