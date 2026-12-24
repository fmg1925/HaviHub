// Minecraft key names (options.txt format, e.g. "key.keyboard.left.shift")
// from browser keyboard / mouse events, and their labels.
import { KEY_NAMES, MOUSE_BUTTON } from './mckeys.js';
import { getLanguage } from './i18n.js';
import { platform } from './api.js';

export const UNBOUND = 'key.keyboard.unknown';

const CODE = {
  Space: 'space',
  Tab: 'tab',
  CapsLock: 'caps.lock',
  Enter: 'enter',
  Escape: 'escape',
  Backspace: 'backspace',
  ShiftLeft: 'left.shift',
  ShiftRight: 'right.shift',
  ControlLeft: 'left.control',
  ControlRight: 'right.control',
  AltLeft: 'left.alt',
  AltRight: 'right.alt',
  MetaLeft: 'left.win',
  MetaRight: 'right.win',
  OSLeft: 'left.win',
  OSRight: 'right.win',
  ContextMenu: 'menu',
  Insert: 'insert',
  Delete: 'delete',
  Home: 'home',
  End: 'end',
  PageUp: 'page.up',
  PageDown: 'page.down',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Backquote: 'grave.accent',
  Minus: 'minus',
  Equal: 'equal',
  BracketLeft: 'left.bracket',
  BracketRight: 'right.bracket',
  Backslash: 'backslash',
  IntlBackslash: 'world.2',
  IntlRo: 'world.1',
  Semicolon: 'semicolon',
  Quote: 'apostrophe',
  Comma: 'comma',
  Period: 'period',
  Slash: 'slash',
  NumLock: 'num.lock',
  ScrollLock: 'scroll.lock',
  PrintScreen: 'print.screen',
  Pause: 'pause',
  NumpadDecimal: 'keypad.decimal',
  NumpadComma: 'keypad.decimal',
  NumpadDivide: 'keypad.divide',
  NumpadMultiply: 'keypad.multiply',
  NumpadSubtract: 'keypad.subtract',
  NumpadAdd: 'keypad.add',
  NumpadEnter: 'keypad.enter',
  NumpadEqual: 'keypad.equal',
};

// The key between the left Shift and Z ("<") is world.1 for the game on Linux
// and world.2 on Windows (GLFW's names), where IntlRo is not a key of its own
const LINUX_CODE = { ...CODE, IntlBackslash: 'world.1', IntlRo: undefined };
const codesOf = (os) => (os === 'linux' ? LINUX_CODE : CODE);

// Physical key (like Minecraft, independent of the keyboard layout)
export function keyFromEvent(e, os = platform) {
  const c = e.code || '';
  let k = codesOf(os)[c];
  if (!k && /^Key[A-Z]$/.test(c)) k = c.slice(3).toLowerCase();
  if (!k && /^Digit\d$/.test(c)) k = c.slice(5);
  if (!k && /^Numpad\d$/.test(c)) k = `keypad.${c.slice(6)}`;
  if (!k && /^F([1-9]|1\d|2[0-5])$/.test(c)) k = c.toLowerCase();
  return k ? `key.keyboard.${k}` : null;
}

export function keyFromMouse(button) {
  return ['key.mouse.left', 'key.mouse.middle', 'key.mouse.right', 'key.mouse.4', 'key.mouse.5'][button] || `key.mouse.${button + 1}`;
}

// What is printed on each key in the person's keyboard layout (event.code ->
// character), as Minecraft shows it: a Latin American keyboard has | where a US
// one has `. Asked again when the window comes back, and when a key is about to
// be chosen: the layout can be changed at any time.
let layout = new Map();
const listeners = new Set();
export async function loadKeyLayout() {
  try {
    const now = new Map(await navigator.keyboard.getLayoutMap());
    if (now.size === layout.size && [...now].every(([c, v]) => layout.get(c) === v)) return;
    layout = now;
    for (const fn of listeners) fn();
  } catch {
    // not known: the names of a US keyboard, as in Minecraft's language files
  }
}
export function onKeyLayout(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const keyLayout = () => layout;

// The accent key (´) comes as an apostrophe, like the real apostrophe key: it
// is the one in these places, or beside Enter when the apostrophe is by the 0
function isAcuteKey(code, map) {
  return ['BracketLeft', 'BracketRight', 'Equal'].includes(code) || (code === 'Quote' && map.get('Minus') === "'");
}

function printedOn(name, map, os) {
  const code = /^[a-z]$/.test(name) ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : Object.entries(codesOf(os)).find(([, k]) => k === name)?.[0];
  const c = code && map.get(code);
  if (!c || !c.trim()) return null;
  if (c === "'" && isAcuteKey(code, map)) return '´';
  const up = c.toUpperCase();
  return up.length === c.length ? up : c; // (ß has no capital of one letter)
}

export function keyLabel(key, map = layout, os = platform) {
  const lang = getLanguage() === 'en' ? 'en' : 'es';
  const names = KEY_NAMES[lang] || KEY_NAMES.en;
  if (!key || key === UNBOUND) return names[UNBOUND] || '—';
  const printed = /^key\.keyboard\./.test(key) && printedOn(key.slice('key.keyboard.'.length), map, os);
  if (printed) return printed;
  // Minecraft's lang files escape % as %% (shown as a single %)
  if (names[key]) return names[key].replace(/%%/g, '%');
  const mouse = /^key\.mouse\.(\d+)$/.exec(key);
  if (mouse) return (MOUSE_BUTTON[lang] || 'Button %1$s').replace('%1$s', mouse[1]);
  const kb = /^key\.keyboard\.(.+)$/.exec(key);
  if (kb) {
    const s = kb[1];
    if (/^f\d+$/.test(s)) return s.toUpperCase();
    if (s.length === 1) return s.toUpperCase();
    return s
      .split('.')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return key;
}
