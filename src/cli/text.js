// What the terminal shows: its language, its colors, and texts from outside
// (names of profiles and mods, lines of a game) made safe to print.
const { fill, isText } = require('../shared/usertext');

let dict = null; // Spanish needs none

function setLanguage(lang) {
  dict = lang === 'en' ? require('../renderer/lib/i18n-en.js').default : lang === 'pt' ? require('../renderer/lib/i18n-pt.js').default : null;
}

// the same as the interface's (src/renderer/lib/i18n.js), without its page
const t = (text, vars) => fill((dict && dict[text]) || text, vars);

// a text of the main process: its template and values, or the Spanish text
function tm(value, i18n) {
  const x = isText(i18n) ? i18n : isText(value) ? value : null;
  if (x) return t(x.text, x.vars);
  return value === undefined || value === null ? '' : t(String(value));
}

// Escape sequences (7 and 8 bits: colors, cursor, the window's title, links),
// control characters, and the marks that turn the direction of the text: a
// mod's name must not be able to clear the screen or to write as if it were
// Havi Hub. Line breaks and tabs are a space.
const OSC = /(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c|$)/g;
const STRING = /(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[^\x1b\x9c]*(?:\x1b\\|\x9c|$)/g;
const CSI = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?/g;
const ESC = /\x1b[ -/]*[0-~]?/g;
function clean(s) {
  if (s === undefined || s === null) return '';
  return String(s)
    .replace(OSC, '')
    .replace(STRING, '')
    .replace(CSI, '')
    .replace(ESC, '')
    .replace(/\r\n|[\n\r\t\u2028\u2029]/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '');
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const graphemes = (s) => Array.from(segmenter.segment(s), (x) => x.segment);
const WIDE = /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f|[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1b000}-\u{1b2ff}\u{20000}-\u{3fffd}])/u;
const NOTHING = /^[\p{Mn}\p{Me}\p{Cf}]+$/u;
const columns = (g) => (NOTHING.test(g) ? 0 : WIDE.test(g) || g.includes('\u200d') ? 2 : 1);

// the columns a text takes (a clean one: colors are put on after measuring)
const width = (s) => graphemes(s).reduce((n, g) => n + columns(g), 0);

function cut(s, max) {
  if (width(s) <= max) return s;
  if (max < 1) return '';
  let out = '';
  let n = 0;
  for (const g of graphemes(s)) {
    if (n + columns(g) > max - 1) break;
    out += g;
    n += columns(g);
  }
  return `${out}…`;
}
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - width(s)));

// how long something took, or has been going on
const seconds = (ms, digits = 1) => t('{n} s', { n: (ms / 1000).toFixed(digits).replace('.', dict ? '.' : ',') });

const STYLES = { dim: [2, 22], bold: [1, 22], good: [32, 39], bad: [31, 39], accent: [36, 39] };
let colors = false;
function setColors(on) {
  colors = on;
}
const wantsColors = (env, out) => Boolean(out.isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';
const paint = (style, s) => (colors ? `\x1b[${STYLES[style][0]}m${s}\x1b[${STYLES[style][1]}m` : s);

// why a terminal is not gone yet (session.js close)
const leavingText = (why) => {
  if (why === 'game') return t('Guardando los puntos de los mundos… Ctrl+C para no esperar.');
  if (why === 'closing') return t('Esperando a que el juego termine de cerrarse… Ctrl+C para no esperar.');
  return t('Otra terminal está usando esta: se cierra en cuanto acabe. Ctrl+C para no esperar.');
};

// a notice of the core (the 'toast' the window shows)
const noticeText = (x) => clean(t(x.message, x.vars && Object.fromEntries(Object.entries(x.vars).map(([k, v]) => [k, typeof v === 'string' ? t(v) : v]))));

module.exports = { leavingText, noticeText, seconds, setLanguage, t, tm, clean, graphemes, width, cut, pad, setColors, wantsColors, paint };
