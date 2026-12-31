// What is drawn. What was said stays in the terminal's own history; below it
// there is a live part (the line to write in, its list, what is going on, or
// a question), erased and drawn again at each change. No line of it reaches
// the last column, so its height is always known.
const { t, graphemes, width, cut, pad, paint } = require('./text');

const LIST = 8; // of the list, at once

// the part of a text around its cursor that fits in `max` columns
function windowOf(text, cursor, max) {
  const before = graphemes(text.slice(0, cursor));
  let shown = '';
  let hidden = before.length;
  while (hidden > 0 && width(before[hidden - 1]) + width(shown) <= max - 2) shown = before[--hidden] + shown;
  const left = (hidden ? '…' : '') + shown;
  return { line: left + cut(text.slice(cursor), Math.max(1, max - width(left))), at: width(left) };
}

function newScreen(out) {
  let drawn = []; // the width of each line of the live part
  let at = { row: 0, col: 0 }; // the cursor in it
  let last = ''; // what was written for it
  let current = null;
  let columns = out.columns;

  // back to the first column of the live part's first line. A terminal made
  // narrower has cut its lines in several since
  const home = () => {
    const cols = Math.max(1, out.columns || 80);
    const tall = (w) => Math.max(1, Math.ceil(w / cols));
    const up = drawn.slice(0, at.row).reduce((n, w) => n + tall(w), 0) + Math.floor(at.col / cols);
    return `${up ? `\x1b[${up}A` : ''}\r`;
  };

  function layout({ prompt, text, cursor, menu, status, question }) {
    const max = Math.max(4, (out.columns || 80) - 1);
    const lines = []; // [plain, style]: painted after measuring
    let row = 0;
    let col = 0;
    if (status) lines.push([cut(status, max), 'dim']);
    const list = (items, mark, room) => {
      const from = Math.max(0, Math.min(items.length - room, mark - room + 1));
      const some = items.slice(from, from + room);
      const wide = Math.min(Math.max(...some.map((i) => width(i.label))), Math.max(8, Math.floor(max * 0.6)));
      some.forEach((i, n) => {
        const marked = from + n === mark;
        const label = i.hint ? pad(cut(i.label, wide), wide) : i.label;
        lines.push([cut(`  ${marked ? '>' : ' '} ${label}${i.hint ? `  ${i.hint}` : ''}`, max).trimEnd(), marked ? 'good' : '']);
      });
    };
    if (question) {
      list(question.options, question.mark, Math.max(1, (out.rows || 24) - lines.length - 2));
      lines.push([cut(t('↑↓ elegir · Enter aceptar · Esc cancelar'), max), 'dim']);
      row = lines.length - 1;
    } else {
      const p = cut(prompt, Math.max(2, Math.floor(max / 2)));
      const w = windowOf(text, cursor, max - width(p));
      row = lines.length;
      col = width(p) + w.at;
      lines.push([p + w.line, '']);
      if (menu) {
        list(menu.items, menu.mark, Math.max(1, Math.min(LIST, (out.rows || 24) - lines.length - 3)));
        lines.push([cut(t('↑↓ elegir · Tab completar · Enter ejecutar · Esc cerrar'), max), 'dim']);
      }
    }
    return { lines, row, col, cursor: !question };
  }

  function draw(first) {
    const { lines, row, col, cursor } = layout(current);
    const up = lines.length - 1 - row;
    const body = `${lines.map(([s, style]) => (style ? paint(style, s) : s)).join('\r\n')}${up ? `\x1b[${up}A` : ''}\r${col ? `\x1b[${col}C` : ''}${cursor ? '\x1b[?25h' : '\x1b[?25l'}`;
    if (!first && body === last && columns === out.columns) return;
    out.write(`${home()}\x1b[J${first}${body}`);
    drawn = lines.map(([s]) => width(s));
    at = { row, col };
    last = body;
    columns = out.columns;
  }

  return {
    live: (view) => {
      current = view;
      draw('');
    },
    // lines, for good, above the live part
    print: (text) => {
      if (current) draw(`${text.replace(/\n/g, '\r\n')}\r\n`);
      else out.write(`${text.replace(/\n/g, '\r\n')}\r\n`);
    },
    // the live part, taken away: what is written next goes in its place
    clear: () => {
      if (current) out.write(`${home()}\x1b[J\x1b[?25h`);
      current = null;
      drawn = [];
      at = { row: 0, col: 0 };
      last = '';
    },
  };
}

module.exports = { newScreen };
