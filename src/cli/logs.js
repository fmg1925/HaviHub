// /logs: the game's console (src/main/prism/gameconsole.js), as it is
// written. Read here from its file: the owner follows it for one reader per
// profile only, and that one is the window's Console tab.
const fsp = require('node:fs/promises');
const { StringDecoder } = require('node:string_decoder');
const { t, clean } = require('./text');

const CONSOLE = 'logs/havihub-console.log';
const LAST = 200; // lines said at first
const PIECE = 1024 * 1024; // read at once
const HEAD = 64; // its first bytes tell a new file from the same one, longer

async function readAt(fh, at, max) {
  const buf = Buffer.alloc(max);
  const { bytesRead } = await fh.read(buf, 0, max, at);
  return buf.subarray(0, bytesRead);
}

// onLines(list): the last lines there are, and then the new ones. rest: also
// a last one without its end (when nothing else will come)
async function follow(file, onLines, { every = 300, rest = false } = {}) {
  let at = -1;
  let head = Buffer.alloc(0);
  let decoder;
  let half = '';
  let over = false;
  const fresh = () => {
    decoder = new StringDecoder('utf8');
    half = '';
  };
  fresh();
  const look = async () => {
    const fh = await fsp.open(file, 'r').catch(() => null);
    if (!fh) return;
    try {
      const { size } = await fh.stat();
      const now = await readAt(fh, 0, HEAD);
      const same = now.subarray(0, head.length).equals(head.subarray(0, now.length));
      // shorter, with the same start: it got to its limit and lost its middle
      // (gameconsole.js). Its last lines are said again, not all of it
      const cut = at >= 0 && size < at && same && now.length === HEAD;
      if (cut) fresh();
      const first = at < 0 || cut;
      const renewed = !first && (size < at || !same);
      head = now;
      let list = [];
      let skip = false; // the line it starts in the middle of
      if (first) {
        at = Math.max(0, size - PIECE);
        skip = at > 0;
      } else if (renewed) {
        at = 0;
        fresh();
      }
      while (at < size && !over) {
        const got = await readAt(fh, at, Math.min(PIECE, size - at));
        if (!got.length) break;
        at += got.length;
        const lines = (half + decoder.write(got)).split('\n');
        half = lines.pop();
        if (skip && lines.length) {
          lines.shift();
          skip = false;
        }
        if (first) list = [...list, ...lines].slice(-LAST);
        else if (lines.length && !over) onLines(lines);
      }
      if (rest && half) list.push(half);
      if (list.length && !over) onLines(list);
    } finally {
      await fh.close();
    }
  };
  await look();
  let timer = null;
  const next = () => {
    if (!over)
      timer = setTimeout(
        () =>
          look()
            .catch(() => {})
            .then(next),
        every,
      );
  };
  next();
  return () => {
    over = true;
    clearTimeout(timer);
  };
}

async function logs(ctx, i, { every } = {}) {
  const { ui, signal } = ctx;
  const name = clean(i.name) || clean(i.id);
  const { path: file, size } = await ctx.session.call('logs.read', i.id, CONSOLE);
  if (!size) {
    ui.error(t('{name} todavía no tiene consola. Sale al abrir el juego.', { name }));
    return 1;
  }
  const say = (lines) => lines.forEach((l) => ui.print(clean(l)));
  if (!ui.interactive) {
    (await follow(file, say, { rest: true }))();
    return 0;
  }
  ui.status(t('Consola de {name} · Ctrl+C para volver', { name }));
  const stop = await follow(file, say, { every });
  if (!signal.aborted) await new Promise((r) => signal.addEventListener('abort', r, { once: true }));
  stop();
  ui.status(null);
  return 0;
}

module.exports = { follow, logs };
