// What the interface's source has to keep so it can be used with the keyboard
// and a screen reader: read from the JSX, the app isn't opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const espree = require('espree'); // eslint's own parser

const root = path.join(__dirname, '..', 'src', 'renderer');
const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.jsx'));

const tagOf = (n) => n.openingElement.name.name || (n.openingElement.name.property && n.openingElement.name.property.name) || '';

// calls back with every element: its tag, its attributes, where it is and the
// tags it is inside of
function elements(each) {
  for (const f of files) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    const ast = espree.parse(s, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true }, loc: true, range: true });
    (function walk(n, inside) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) {
        n.forEach((x) => walk(x, inside));
        return;
      }
      let deeper = inside;
      if (n.type === 'JSXElement') {
        const tag = tagOf(n);
        const has = {};
        for (const a of n.openingElement.attributes) if (a.type === 'JSXAttribute') has[a.name.name] = a.value ? s.slice(...a.value.range) : 'true';
        each({ n, s, tag, has, inside, spread: n.openingElement.attributes.some((a) => a.type !== 'JSXAttribute'), at: `${f.replace(/\\/g, '/')}:${n.loc.start.line}` });
        deeper = [...inside, tag];
      }
      for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'range') walk(n[k], deeper);
    })(ast, []);
  }
}

// whether anything it draws is a text (a picture or an icon is not)
function drawsText(n, s) {
  if (n.type === 'JSXText') return Boolean(n.value.trim());
  if (n.type === 'JSXExpressionContainer') return drawsText(n.expression, s);
  if (n.type === 'JSXEmptyExpression') return false;
  if (n.type === 'ConditionalExpression') return drawsText(n.consequent, s) || drawsText(n.alternate, s);
  if (n.type === 'LogicalExpression') return drawsText(n.right, s);
  if (n.type === 'Literal') return Boolean(n.value) && n.value !== true;
  if (n.type === 'JSXFragment') return n.children.some((c) => drawsText(c, s));
  if (n.type === 'JSXElement') {
    const tag = tagOf(n);
    if (/Icon|Image|Avatar|Img|Logo|Spinner|^(svg|img)$/.test(tag)) return false;
    return n.children.length ? n.children.some((c) => drawsText(c, s)) : !/^[a-z]/.test(tag);
  }
  return true; // a call or a variable: taken as a text
}

test('every button with only a picture says what it does', () => {
  const nameless = [];
  elements(({ n, s, tag, has, spread, at }) => {
    if (has['aria-label'] || has['aria-labelledby']) return;
    if (tag === 'IconButton' && !has.title) nameless.push(`${at} IconButton`);
    // (a title is a name too; a data-tip is only drawn)
    if ((tag === 'button' || tag === 'Button') && !spread && !has.title && !n.children.some((c) => drawsText(c, s))) nameless.push(`${at} ${tag}`);
  });
  assert.deepEqual(nameless, []);
});

test('every switch and every box has a name: its field, its text or its own', () => {
  const nameless = [];
  elements(({ tag, has, inside, at }) => {
    if (at.startsWith('dialogs/GameOptions.jsx')) return; // its control is a variable, put inside the Field
    if (tag === 'Toggle' && !has.label && !inside.includes('Field')) nameless.push(`${at} Toggle`);
    if (tag === 'Checkbox' && !has.name && (!has.label || has.label === '""') && !inside.includes('Field')) nameless.push(`${at} Checkbox`);
  });
  assert.deepEqual(nameless, []);
});

test('Enter on a button inside a card is not the card', () => {
  const wrong = [];
  elements(({ tag, has, at }) => {
    if (/^(input|Input|textarea|SearchInput)$/.test(tag) || !has.onKeyDown || !/'Enter'/.test(has.onKeyDown)) return;
    if (!/e?v?\.target === e?v?\.currentTarget/.test(has.onKeyDown)) wrong.push(at);
  });
  assert.deepEqual(wrong, []);
});

test('a text field gives its text to what keeps it, not the event', () => {
  const wrong = [];
  elements(({ tag, has, at }) => {
    if (/^(input|Input|textarea|TextArea)$/.test(tag) && /^\{set[A-Z]\w*\}$/.test(has.onChange || '')) wrong.push(at);
  });
  assert.deepEqual(wrong, []);
});
