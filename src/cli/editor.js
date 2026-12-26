// The line to write in: what each key does to it. Nothing is read or drawn
// here (shell.js, screen.js), so all of it can be tried in a test.
//   key: what readline's emitKeypressEvents gives ({ name, ctrl, meta,
//        sequence }), or { paste } with a pasted text
//   suggestions: complete.js's for the text as it is
//   action: { run } a line to run, 'cancel' Ctrl+C on an empty line, 'back'
//        Esc with no list to close, 'exit' Ctrl+D
const { clean, graphemes } = require('./text');

const newEditor = ({ history = [] } = {}) => ({ text: '', cursor: 0, picked: null, menuClosed: false, history, at: history.length, draft: '' });

// which of the list is marked, -1 for none. With no name written there is
// none: Enter then means the profile chosen before, not the first of the list.
// Nor with a name that several have: Enter then says which ones
function marked(state, suggestions) {
  if (!suggestions || state.menuClosed) return -1;
  if (state.picked !== null) return Math.min(state.picked, suggestions.items.length - 1);
  if (suggestions.same) return -1;
  return suggestions.kind === 'profile' && /\s$/.test(state.text) && !/\S\s+\S/.test(state.text) ? -1 : 0;
}

function press(state, key, suggestions) {
  const { text, cursor } = state;
  const before = text.slice(0, cursor);
  const after = text.slice(cursor);
  const same = (more = {}) => ({ state: { ...state, ...more }, action: null });
  const write = (now, at = now.length) => same({ text: now, cursor: at, picked: null, menuClosed: false, at: state.history.length });
  const put = (s) => write(before + s + after, cursor + s.length);

  if (key.paste !== undefined) return put(clean(key.paste).trimEnd());

  const open = Boolean(suggestions) && !state.menuClosed;
  const mark = marked(state, suggestions);
  const whole = (item) => (suggestions.kind === 'profile' ? `${text.match(/^\/\S+/)[0]} ${item.value}` : item.value);
  const last = graphemes(before).at(-1) || '';
  const first = graphemes(after)[0] || '';
  const recall = (at) => {
    if (at < 0 || at > state.history.length) return same();
    const now = at === state.history.length ? state.draft : state.history[at];
    return same({ text: now, cursor: now.length, at, draft: state.at === state.history.length ? text : state.draft, picked: null, menuClosed: true });
  };
  const run = (line) => {
    const said = line.trim();
    if (!said) return write('');
    const history = state.history.at(-1) === said ? state.history : [...state.history, said];
    return { state: newEditor({ history }), action: { run: said } };
  };

  if (key.ctrl) {
    switch (key.name) {
      case 'c':
        return text ? write('') : { state, action: 'cancel' };
      case 'd':
        return text ? write(before + after.slice(first.length), cursor) : { state, action: 'exit' };
      case 'a':
        return same({ cursor: 0 });
      case 'e':
        return same({ cursor: text.length });
      case 'u':
        return write(after, 0);
      case 'k':
        return write(before);
      case 'w': {
        const kept = before.replace(/\S+\s*$|\s+$/, '');
        return write(kept + after, kept.length);
      }
      default:
        return same();
    }
  }
  switch (key.name) {
    case 'return':
    case 'enter': {
      const item = open && suggestions.items[mark];
      if (!item) return run(text);
      if (suggestions.kind === 'profile') return run(whole(item));
      const written = suggestions.items.some((i) => i.value === text.toLowerCase());
      if (state.picked === null && written) return run(text);
      return item.arg ? write(`${item.value} `) : run(item.value);
    }
    case 'tab': {
      if (!open) return same({ menuClosed: false });
      const item = suggestions.items[Math.max(0, mark)];
      return write(item.arg ? `${item.value} ` : whole(item));
    }
    case 'escape':
      return open ? same({ menuClosed: true }) : { state, action: 'back' };
    case 'up':
    case 'down': {
      const step = key.name === 'up' ? -1 : 1;
      if (!open) return recall(state.at + step);
      const n = suggestions.items.length;
      return same({ picked: mark < 0 ? (step > 0 ? 0 : n - 1) : (mark + step + n) % n });
    }
    case 'left':
      return same({ cursor: cursor - last.length });
    case 'right':
      return same({ cursor: cursor + first.length });
    case 'home':
      return same({ cursor: 0 });
    case 'end':
      return same({ cursor: text.length });
    case 'backspace':
      return last ? write(before.slice(0, -last.length) + after, cursor - last.length) : same();
    case 'delete':
      return first ? write(before + after.slice(first.length), cursor) : same();
    default: {
      // (keys with no letter of their own come as an escape sequence: nothing is left of it)
      const s = key.meta || String(key.sequence || '').startsWith('\x1b') ? '' : clean(key.sequence);
      return s ? put(s) : same();
    }
  }
}

module.exports = { newEditor, press, marked };
