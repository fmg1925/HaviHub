// The least of a terminal that src/cli/screen.js needs: text that wraps, CR,
// LF, the cursor up/down/across, erasing, and what the common ones do when
// they are made narrower or wider (a line cut by the width is put together
// again and cut by the new one, and the cursor stays on its letter).
const { graphemes, width } = require('../../src/cli/text');

function fakeTerminal({ columns = 80, rows = 24 } = {}) {
  let lines = [{ cells: [], wrapped: false }]; // wrapped: goes on from the one above
  let y = 0;
  let x = 0;
  let shown = true;
  const T = {
    columns,
    rows,
    isTTY: true,
    written: '',
    modes: new Set(),
    write(s) {
      T.written += s;
      const re = /\x1b\[(\??)([\d;]*)([A-Za-z])|\r|\n|[^\x1b\r\n]+/gy;
      for (let m; (m = re.exec(s));) {
        if (m[0] === '\r') x = 0;
        else if (m[0] === '\n') {
          y++;
          if (!lines[y]) lines.push({ cells: [], wrapped: false });
        } else if (m[3]) {
          const n = Number(m[2] || (m[3] === 'J' || m[3] === 'K' ? 0 : 1));
          if (m[1] === '?') {
            if (m[2] === '25') shown = m[3] === 'h';
            else if (m[3] === 'h') T.modes.add(m[2]);
            else T.modes.delete(m[2]);
          } else if (m[3] === 'A') y = Math.max(Math.max(0, lines.length - T.rows), y - n);
          else if (m[3] === 'B') y = Math.min(lines.length - 1, y + n);
          else if (m[3] === 'C') x = Math.min(T.columns - 1, x + n);
          else if (m[3] === 'G') x = n - 1;
          else if (m[3] === 'J' || m[3] === 'K') {
            lines[y].cells.length = Math.min(lines[y].cells.length, x);
            if (m[3] === 'J') lines.length = y + 1;
          } else if (m[3] !== 'm') throw new Error(`the test's terminal doesn't know ${JSON.stringify(m[0])}`);
        } else
          for (const g of graphemes(m[0])) {
            const w = width(g);
            if (x + w > T.columns) {
              y++;
              x = 0;
              if (!lines[y]) lines.push({ cells: [], wrapped: true });
              else lines[y].wrapped = true;
            }
            while (lines[y].cells.length < x) lines[y].cells.push(' ');
            lines[y].cells[x] = g;
            for (let i = 1; i < w; i++) lines[y].cells[x + i] = '';
            x += w;
          }
      }
      if (re.lastIndex !== 0 && re.lastIndex < s.length) throw new Error(`not understood: ${JSON.stringify(s.slice(re.lastIndex, re.lastIndex + 20))}`);
      return true;
    },
    resize(c) {
      const whole = [];
      let at = null;
      lines.forEach((l, i) => {
        if (!l.wrapped || !whole.length) whole.push([]);
        const w = whole.at(-1);
        if (i === y) at = [whole.length - 1, w.length + x];
        w.push(...l.cells);
      });
      lines = [];
      whole.forEach((cells, i) => {
        const from = lines.length;
        for (let k = 0; k === 0 || k < cells.length; k += c) lines.push({ cells: cells.slice(k, k + c), wrapped: k > 0 });
        if (i === at[0]) {
          y = Math.min(from + Math.floor(at[1] / c), lines.length - 1);
          x = at[1] % c;
        }
      });
      T.columns = c;
    },
    text: () =>
      lines
        .map((l) => l.cells.join('').trimEnd())
        .join('\n')
        .trimEnd(),
    lines: () => T.text().split('\n'),
    cursor: () => ({ x, y, shown }),
  };
  return T;
}

module.exports = { fakeTerminal };
